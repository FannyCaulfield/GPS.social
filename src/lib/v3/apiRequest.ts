import { isApiErrorCode, type ErrorCode } from '@/lib/client-errors';
import { rememberFailedRoute } from '@/lib/v3/umami';

/**
 * Résultat d'un appel à une route de l'app, côté client : la réponse, ou le `code` d'erreur à
 * afficher (convention `{ error, code }` des routes). Jamais d'exception : l'écran décide.
 */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: ErrorCode };

/**
 * fetch + JSON, en `ApiResult`. Réseau coupé → ERR_NET_OFFLINE ; réponse en erreur sans code connu
 * → ERR_SRV_INTERNAL ; corps de succès illisible → `data` vide (certaines routes ne renvoient rien
 * d'utile).
 */
export async function apiRequest<T = unknown>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json', ...init?.headers } : init?.headers,
    });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', url);
    return { ok: false, code: 'ERR_NET_OFFLINE' };
  }

  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const raw = (body as { code?: unknown } | null)?.code;
    const code = isApiErrorCode(raw) ? raw : 'ERR_SRV_INTERNAL';
    // Umami : la route en échec, que `error_shown` emportera si l'erreur s'affiche.
    rememberFailedRoute(code, url);
    return { ok: false, code };
  }
  return { ok: true, data: (body ?? {}) as T };
}
