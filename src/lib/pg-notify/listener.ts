import { Client } from 'pg';
import logger from '../log_utils';
import { PG_NOTIFY_CHANNELS } from './channels';
import { dispatchPgNotification } from './dispatcher';

// Singleton state
declare global {
  // eslint-disable-next-line no-var
  var __pgNotifyClient: Client | undefined;
  // eslint-disable-next-line no-var
  var __pgNotifyListenerStarted: boolean | undefined;
  // eslint-disable-next-line no-var
  var __pgNotifyDispatchChain: Promise<void> | undefined;
  // eslint-disable-next-line no-var
  var __pgNotifyReconnectTimer: ReturnType<typeof setTimeout> | undefined;
  // eslint-disable-next-line no-var
  var __pgNotifyReconnectAttempt: number | undefined;
  // eslint-disable-next-line no-var
  var __pgNotifyStopped: boolean | undefined;
}

/**
 * Get direct PostgreSQL connection config (bypassing PgBouncer)
 * LISTEN/NOTIFY requires a persistent connection, not pooled
 */
function getDirectPgConfig() {
  const host = process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost';
  const port = parseInt(process.env.POSTGRES_DIRECT_PORT || '5432');

  return {
    host,
    port,
    database: process.env.POSTGRES_DB || 'nexus',
    user: process.env.POSTGRES_USER || 'postgres',
    password: process.env.POSTGRES_PASSWORD || 'mysecretpassword',
    // Keep connection alive
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  };
}

const RECONNECT_BASE_DELAY_MS = 5_000
const RECONNECT_MAX_DELAY_MS = 60_000

/** Attente avant le n-ième nouvel essai : 5 s, 10 s, 20 s, 40 s, puis 60 s. */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(RECONNECT_BASE_DELAY_MS * 2 ** Math.max(0, attempt), RECONNECT_MAX_DELAY_MS)
}

/**
 * Reprogramme une connexion tant que l'écouteur n'a pas été arrêté volontairement (29/10/2026).
 * Avant, un seul nouvel essai partait 5 s après une erreur ; s'il échouait (base encore redémarrée),
 * plus rien n'écoutait jusqu'au redémarrage de l'app : plus aucun retrait du consentement feed ne
 * partait vers le service, ni aucun autre canal. Un seul minuteur à la fois.
 */
function scheduleReconnect(reason: string): void {
  if (globalThis.__pgNotifyStopped || globalThis.__pgNotifyReconnectTimer) return
  const attempt = globalThis.__pgNotifyReconnectAttempt ?? 0
  const delay = reconnectDelayMs(attempt)
  globalThis.__pgNotifyReconnectAttempt = attempt + 1
  logger.logWarning('PgNotify', 'scheduleReconnect', `Reconnecting in ${delay} ms (attempt ${attempt + 1}, ${reason})`, 'system')
  globalThis.__pgNotifyReconnectTimer = setTimeout(() => {
    globalThis.__pgNotifyReconnectTimer = undefined
    void startPgNotifyListener()
  }, delay)
}

function dropClient(client: Client): void {
  if (globalThis.__pgNotifyClient === client) globalThis.__pgNotifyClient = undefined
  client.end().catch(() => undefined)
}

/**
 * Start the PostgreSQL NOTIFY listener
 * Creates a dedicated connection to PostgreSQL (not through PgBouncer)
 * and subscribes to notification channels
 */
export async function startPgNotifyListener(): Promise<boolean> {
  globalThis.__pgNotifyStopped = false
  if (globalThis.__pgNotifyReconnectTimer) {
    clearTimeout(globalThis.__pgNotifyReconnectTimer)
    globalThis.__pgNotifyReconnectTimer = undefined
  }
  if (globalThis.__pgNotifyListenerStarted) {
    logger.logInfo('PgNotify', 'Listener already started', 'Skipping duplicate start', 'system');
    return true;
  }

  let client: Client | undefined
  try {
    const config = getDirectPgConfig();
    logger.logInfo('PgNotify', 'Starting listener', `Connecting to ${config.host}:${config.port}/${config.database}`, 'system');

    const current = new Client(config);
    client = current
    globalThis.__pgNotifyClient = current;

    current.on('error', (err: Error) => {
      logger.logError('PgNotify', 'Connection error', err.message, 'system');
      globalThis.__pgNotifyListenerStarted = false;
      dropClient(current)
      scheduleReconnect('connection error')
    });

    // Connexion fermée sans erreur (base arrêtée proprement) : même reprise.
    current.on('end', () => {
      if (globalThis.__pgNotifyClient !== current) return
      globalThis.__pgNotifyListenerStarted = false;
      globalThis.__pgNotifyClient = undefined
      scheduleReconnect('connection ended')
    });

    current.on('notification', (msg: { channel: string; payload?: string }) => {
      if (msg.channel && msg.payload) {
        const chain = globalThis.__pgNotifyDispatchChain ?? Promise.resolve()
        globalThis.__pgNotifyDispatchChain = chain
          .then(() => dispatchPgNotification(msg.channel, msg.payload!))
          .catch((error) => {
            logger.logError('PgNotify', 'Failed to process queued notification', error instanceof Error ? error.message : String(error), 'system')
          })
      }
    });

    await current.connect();
    logger.logInfo('PgNotify', 'Connected to PostgreSQL', 'Direct connection established', 'system');

    for (const channel of Object.values(PG_NOTIFY_CHANNELS)) {
      await current.query(`LISTEN ${channel}`);
      logger.logInfo('PgNotify', 'Subscribed to channel', channel, 'system');
    }

    globalThis.__pgNotifyListenerStarted = true;
    globalThis.__pgNotifyReconnectAttempt = 0
    logger.logInfo('PgNotify', 'Listener started successfully', `Listening on ${Object.values(PG_NOTIFY_CHANNELS).length} channels`, 'system');

    return true;
  } catch (error) {
    logger.logError('PgNotify', 'Failed to start listener', error instanceof Error ? error.message : String(error), 'system');
    globalThis.__pgNotifyListenerStarted = false;
    if (client) dropClient(client)
    scheduleReconnect('start failed')
    return false;
  }
}

/**
 * Stop the PostgreSQL NOTIFY listener
 */
export async function stopPgNotifyListener(): Promise<void> {
  globalThis.__pgNotifyStopped = true
  if (globalThis.__pgNotifyReconnectTimer) {
    clearTimeout(globalThis.__pgNotifyReconnectTimer)
    globalThis.__pgNotifyReconnectTimer = undefined
  }
  globalThis.__pgNotifyReconnectAttempt = 0
  if (globalThis.__pgNotifyClient) {
    try {
      for (const channel of Object.values(PG_NOTIFY_CHANNELS)) {
        await globalThis.__pgNotifyClient.query(`UNLISTEN ${channel}`);
      }
      await globalThis.__pgNotifyClient.end();
      logger.logInfo('PgNotify', 'Listener stopped', 'Connection closed', 'system');
    } catch (error) {
      logger.logError('PgNotify', 'Error stopping listener', error instanceof Error ? error.message : String(error), 'system');
    } finally {
      globalThis.__pgNotifyClient = undefined;
      globalThis.__pgNotifyListenerStarted = false;
      globalThis.__pgNotifyDispatchChain = undefined;
    }
  }
}

/**
 * Check if the listener is running
 */
export function isPgNotifyListenerRunning(): boolean {
  return globalThis.__pgNotifyListenerStarted === true;
}
