import { isApiErrorCode, type ErrorCode } from '@/lib/client-errors';
import type { PreparedArchive } from './prepareArchive';
import { rememberFailedRoute } from '@/lib/v3/umami';

export type SendArchiveResult = { status: 'queued'; jobId: string } | { status: 'error'; code: ErrorCode };

/**
 * Code d'une réponse en échec. Nos routes répondent `{ error, code }` ; ce qui n'en a pas vient
 * d'avant elles (proxy, plafond de taille du serveur web, page HTML d'erreur).
 */
export function responseErrorCode(status: number, body: unknown): ErrorCode {
  const code = (body as { code?: unknown } | null)?.code;
  if (isApiErrorCode(code)) return code;
  if (status === 413) return 'ERR_UPLOAD_TOO_LARGE';
  if (status === 429) return 'ERR_SRV_RATE_LIMITED';
  if (status === 401) return 'ERR_AUTH_REQUIRED';
  if (status === 502 || status === 503 || status === 504) return 'ERR_SRV_UNAVAILABLE';
  return 'ERR_SRV_INTERNAL';
}

/**
 * Envoie l'archive préparée. XMLHttpRequest et non fetch : fetch n'expose pas la progression
 * d'un envoi, et une archive X pèse jusqu'à plusieurs centaines de Mo.
 * `onProgress` reçoit un pourcentage (0–100), ou `undefined` si la taille est inconnue.
 * Ne lève jamais : toute issue est dans le résultat.
 */
export function sendArchive(
  archive: PreparedArchive,
  onProgress: (percent: number | undefined) => void,
): Promise<SendArchiveResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.resolve({ status: 'error', code: 'ERR_NET_OFFLINE' });
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', archive.endpoint);
    xhr.responseType = 'json';
    // FormData : le navigateur pose lui-même le Content-Type multipart et sa frontière.
    if (archive.network === 'linkedin') xhr.setRequestHeader('Content-Type', 'application/json');

    xhr.upload.onprogress = (event) => {
      onProgress(event.lengthComputable ? Math.round((event.loaded / event.total) * 100) : undefined);
    };

    xhr.onload = () => {
      const body: unknown = xhr.response;
      const jobId = (body as { jobId?: unknown } | null)?.jobId;
      if (xhr.status >= 200 && xhr.status < 300 && typeof jobId === 'string') {
        resolve({ status: 'queued', jobId });
        return;
      }
      const code = responseErrorCode(xhr.status, body);
      rememberFailedRoute(code, archive.endpoint);
      resolve({ status: 'error', code });
    };
    // La requête n'a pas abouti du tout : réseau coupé, DNS, connexion refusée.
    const offline = () => {
      rememberFailedRoute('ERR_NET_OFFLINE', archive.endpoint);
      resolve({ status: 'error', code: 'ERR_NET_OFFLINE' });
    };
    xhr.onerror = offline;
    xhr.onabort = offline;

    xhr.send(archive.body);
  });
}
