/**
 * Journal des appels API, une ligne par appel, dans `<LOG_DIR>/app_request_<yyyy-MM-dd>.log`.
 *
 * `next start` n'écrit rien par requête (seul `next dev` affiche `GET /api/… 200 in 12ms`).
 * Ce module se branche sur le serveur HTTP de Node au démarrage (instrumentation.ts) et note,
 * à la fin de chaque réponse sous `/api/` : heure, méthode, chemin avec la query, statut, durée.
 *
 * Inactif sauf si `API_REQUEST_LOG=true`. Dossier : `LOG_DIR`, sinon `./logs`.
 * Les fichiers de plus de `API_REQUEST_LOG_RETENTION_DAYS` jours (7 par défaut) sont effacés.
 */

import fs from 'fs';
import http from 'http';
import path from 'path';
import { format as formatDate } from 'date-fns';

const FILE_PREFIX = 'app_request_';
const FILE_PATTERN = /^app_request_(\d{4}-\d{2}-\d{2})\.log$/;
const INSTALLED = Symbol.for('openportability.apiRequestLog.installed');

let currentDay = '';
let currentStream: fs.WriteStream | null = null;

function logDir(): string {
  return process.env.LOG_DIR || path.join(process.cwd(), 'logs');
}

function retentionDays(): number {
  const n = Number(process.env.API_REQUEST_LOG_RETENTION_DAYS);
  return Number.isFinite(n) && n > 0 ? n : 7;
}

function purgeOldFiles(dir: string, today: string) {
  const limit = new Date(`${today}T00:00:00`);
  limit.setDate(limit.getDate() - retentionDays());
  const limitDay = formatDate(limit, 'yyyy-MM-dd');
  for (const name of fs.readdirSync(dir)) {
    const match = FILE_PATTERN.exec(name);
    if (match && match[1] < limitDay) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
}

function streamFor(now: Date): fs.WriteStream | null {
  const day = formatDate(now, 'yyyy-MM-dd');
  if (currentStream && day === currentDay) return currentStream;

  try {
    const dir = logDir();
    fs.mkdirSync(dir, { recursive: true });
    currentStream?.end();
    currentStream = fs.createWriteStream(path.join(dir, `${FILE_PREFIX}${day}.log`), { flags: 'a' });
    currentStream.on('error', (error) => {
      console.error(`[api-request-log] écriture impossible : ${error.message}`);
      currentStream = null;
      currentDay = '';
    });
    currentDay = day;
    purgeOldFiles(dir, day);
    return currentStream;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[api-request-log] ouverture du journal impossible : ${msg}`);
    return null;
  }
}

export function formatRequestLine(
  at: Date,
  method: string,
  url: string,
  status: number | 'aborted',
  durationMs: number
): string {
  return `${at.toISOString()} ${method} ${url} ${status} ${durationMs}ms`;
}

function track(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = req.url || '';
  if (!url.startsWith('/api/')) return;

  const start = process.hrtime.bigint();
  let done = false;
  const finish = (aborted: boolean) => {
    if (done) return;
    done = true;
    const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    const now = new Date();
    const line = formatRequestLine(now, req.method || '-', url, aborted ? 'aborted' : res.statusCode, durationMs);
    streamFor(now)?.write(line + '\n');
  };
  res.once('finish', () => finish(false));
  res.once('close', () => finish(!res.writableFinished));
}

/** Branche le journal sur tous les serveurs HTTP du processus. Sans effet si déjà fait. */
export function installApiRequestLog(): boolean {
  if (process.env.API_REQUEST_LOG !== 'true') return false;

  const proto = http.Server.prototype as http.Server & { [INSTALLED]?: boolean };
  if (proto[INSTALLED]) return true;
  proto[INSTALLED] = true;

  const originalEmit = proto.emit;
  proto.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]) {
    if (event === 'request') {
      try {
        track(args[0] as http.IncomingMessage, args[1] as http.ServerResponse);
      } catch {
        // le journal ne doit jamais casser une requête
      }
    }
    return originalEmit.call(this, event, ...args);
  } as typeof proto.emit;

  return true;
}
