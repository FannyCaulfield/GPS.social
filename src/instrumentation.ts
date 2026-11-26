/**
 * Next.js Instrumentation
 * 
 * This file is executed once when the Next.js server starts.
 * Used to initialize background services like the PostgreSQL NOTIFY listener.
 * 
 * @see https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 */

export async function register() {
  // Only run on the server (Node.js runtime)
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startPgNotifyListener, isPgNotifyListenerRunning } = await import('@/lib/pg-notify-listener');
    const { startLabelsFlushScheduler } = await import('@/lib/sse-publisher');
    const logger = (await import('@/lib/log_utils')).default;
    const { installApiRequestLog } = await import('@/lib/api-request-log');

    if (installApiRequestLog()) {
      logger.logInfo('Instrumentation', 'API request log enabled', '', 'system');
    }

    // Check if listener is already running (handles HMR in development)
    if (!isPgNotifyListenerRunning()) {
      logger.logInfo('Instrumentation', 'Starting PgNotify listener on server startup', '', 'system');
      
      const started = await startPgNotifyListener();
      
      if (started) {
        logger.logInfo('Instrumentation', 'PgNotify listener started successfully', '', 'system');
      } else {
        logger.logError('Instrumentation', 'Failed to start PgNotify listener', 'Retrying in the background (5 s, then up to 60 s)', 'system');
      }
    } else {
      logger.logInfo('Instrumentation', 'PgNotify listener already running', '', 'system');
    }

    // Start periodic labels flush scheduler (HMR-safe guard inside implementation)
    startLabelsFlushScheduler();

    // Le relevé de la machine pour /admin › Serveur, chaque minute, dans la base (migrations 168, 169).
    // Son code vit avec l'admin (src/lib/admin, dépôt privé) : le nom du module est construit, pour que
    // le build ne le cherche qu'au démarrage ; dans la version publique (sans l'admin), il manque et rien
    // ne démarre. Linux seulement ; MACHINE_RECORDER=off le coupe ; ne lève jamais.
    // Le nom vient de l'environnement d'exécution : le bundler ne peut pas le connaître, il prend tout
    // src/lib/admin (sans l'admin : la seule porte d'accès) et le module manquant ne se voit qu'au
    // démarrage, rattrapé.
    const recorderName = process.env.MACHINE_RECORDER_MODULE || 'machineRecorder';
    const recorder = /^[A-Za-z]+$/.test(recorderName)
      ? await import(`@/lib/admin/${recorderName}`).catch(() => null)
      : null;
    if (!recorder || typeof recorder.startMachineRecorder !== 'function') {
      logger.logInfo('Instrumentation', 'Machine recorder absent', 'no admin code in this build', 'system');
    } else if (await recorder.startMachineRecorder()) {
      logger.logInfo('Instrumentation', 'Machine recorder started', 'every 60 s, kept 90 days (migrations 168, 169)', 'system');
    } else {
      logger.logInfo('Instrumentation', 'Machine recorder not started', 'not Linux, or MACHINE_RECORDER=off', 'system');
    }
  }
}
