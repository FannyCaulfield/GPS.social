import {
  FetchError,
  FetchRequestError,
  OAuthCallbackError,
  OAuthResolverError,
  OAuthResponseError,
} from '@atproto/oauth-client-node';
import { ApiError } from '@/lib/api-errors';
import { unexpectedApiError } from '@/lib/auth/onboarding-error-redirect';

/**
 * Classement des échecs des deux routes OAuth Bluesky (`oauth` = départ, `callback` = retour).
 * Leur renvoi vers l'écran d'erreur de l'onboarding v3 : onboarding-error-redirect.ts.
 */

/** Remonte la chaîne des `cause` (Error.cause, récursif). */
function causeChain(err: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = err;
  while (current && chain.length < 10) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

/**
 * Bluesky (PDS, annuaire, serveur d'autorisation) ne répond pas ou répond 5xx : échec réseau
 * (DNS, refus, délai) ou réponse 5xx, où qu'ils soient dans la chaîne des causes. Une réponse 4xx
 * est une réponse : elle n'accuse pas une panne.
 */
export function isBlueskyUpstreamFailure(err: unknown): boolean {
  return causeChain(err).some((cause) => {
    if (cause instanceof FetchRequestError) return true;
    // FetchResponseError : `statusCode` vaut 502 quand le corps n'est pas le JSON attendu (la page
    // d'erreur d'un proxy), sinon le statut de la réponse.
    if (cause instanceof FetchError) return cause.statusCode >= 500;
    if (cause instanceof OAuthResponseError) return cause.status >= 500;
    return false;
  });
}

const pdsUnreachable = () => new ApiError(502, 'ERR_BSKY_PDS_UNREACHABLE', 'Bluesky PDS did not respond');

/** Domaines dont les handles se résolvent par `/.well-known/atproto-did` chez l'hébergeur. */
const HOSTED_HANDLE_SUFFIXES = ['.bsky.social', '.eurosky.social'];
const PROBE_TIMEOUT_MS = 3000;

/**
 * Un handle « introuvable » l'est-il vraiment ? La bibliothèque résout un handle hébergé par
 * `https://<handle>/.well-known/atproto-did` et AVALE tout échec de cet appel (panne, 502) : un
 * handle valide sort alors en « ne résout pas », sans cause. On repose donc la même question au
 * même serveur : pas de réponse ou 5xx → c'est une panne. Réservé aux domaines des hébergeurs
 * connus : aucun appel vers un hôte choisi par la personne.
 */
export async function isHostedHandleServiceDown(handle: string): Promise<boolean> {
  const host = handle.toLowerCase();
  if (!HOSTED_HANDLE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  try {
    const response = await fetch(`https://${host}/.well-known/atproto-did`, {
      redirect: 'error',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status >= 500;
  } catch {
    return true;
  }
}

/**
 * Échecs de `client.authorize()`, sans lire une seule chaîne (BACK 06, zone d'ombre B) :
 *   - Bluesky ne répond pas ou répond 5xx    → 502 ERR_BSKY_PDS_UNREACHABLE
 *   - le handle ne résout pas                → 404 ERR_BSKY_HANDLE_NOT_FOUND (502 si l'hébergeur
 *                                              du handle est en panne, voir isHostedHandleServiceDown)
 *   - le serveur d'autorisation nous refuse  → 503 ERR_BSKY_CLIENT_REJECTED (pas la faute de la personne)
 *   - tout le reste                          → 500 / 503
 * `handle` null : départ sans pseudo, chez un serveur connu (`BLUESKY_LOGIN_SERVERS`) — s'il ne se
 * laisse pas lire, c'est lui qui est en panne, il n'y a pas de pseudo à corriger.
 */
export async function classifyBlueskyAuthorizeError(err: unknown, handle: string | null): Promise<ApiError> {
  if (isBlueskyUpstreamFailure(err)) return pdsUnreachable();
  if (err instanceof OAuthResolverError) {
    // Une réponse 404 d'un annuaire est une résolution qui a bien eu lieu : le handle n'existe pas.
    if (handle === null || (await isHostedHandleServiceDown(handle))) return pdsUnreachable();
    return new ApiError(404, 'ERR_BSKY_HANDLE_NOT_FOUND', 'Bluesky handle could not be resolved');
  }
  if (err instanceof OAuthResponseError) {
    // `err.error` est le code OAuth brut (ex. invalid_client_metadata) : utile aux journaux
    // et au support, sans rien dévoiler de sensible.
    return new ApiError(503, 'ERR_BSKY_CLIENT_REJECTED', 'Bluesky authorization server rejected the request', {
      reason: err.error ?? null,
    });
  }
  return unexpectedApiError(err, 'Failed to initiate Bluesky OAuth');
}

/**
 * Échecs du retour (`client.callback()` et la suite) :
 *   - Bluesky ne répond pas pendant l'échange du code → 502 ERR_BSKY_PDS_UNREACHABLE
 *   - la personne a refusé l'autorisation             → 403 ERR_AUTH_DENIED
 *   - retour incohérent (state inconnu, code déjà consommé, refus du serveur) → 400, pas une panne
 *   - tout le reste                                   → 500 / 503
 */
export function classifyBlueskyCallbackError(err: unknown): ApiError {
  if (isBlueskyUpstreamFailure(err)) return pdsUnreachable();
  if (err instanceof OAuthCallbackError) {
    if (err.params.get('error') === 'access_denied') {
      return new ApiError(403, 'ERR_AUTH_DENIED', 'Authorization denied');
    }
    return new ApiError(400, 'ERR_BSKY_CALLBACK_INVALID', 'Invalid Bluesky OAuth callback');
  }
  return unexpectedApiError(err, 'Failed to complete Bluesky OAuth');
}

/** Page de retour portée par le `state` : JSON en base64 `{ redirect }`, ou le chemin seul (ancien format). */
export function redirectPathFromState(state: string | null | undefined): string | undefined {
  if (!state) return undefined;
  try {
    const redirect = (JSON.parse(atob(state)) as { redirect?: unknown })?.redirect;
    return typeof redirect === 'string' ? redirect : undefined;
  } catch {
    return state;
  }
}
