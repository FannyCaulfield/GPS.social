import type { NextRequest } from 'next/server'
import logger from '@/lib/log_utils'
import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import { MASTODON_INSTANCE_COOKIE, readMastodonInstance } from './mastodon-instance-cookie'
import { connectionErrorPath } from './onboarding-error-redirect'

/**
 * Une instance Mastodon qui tombe pendant l'échange du jeton (`/api/auth/callback/mastodon`, après
 * l'autorisation sur l'instance) : `@auth/core` échange le code et lit le profil côté serveur ; un
 * échec y devient une `CallbackRouteError`, rendue en `/auth/error?error=Configuration`, sans la
 * cause — l'écran disait « erreur interne » (`ERR_SRV_INTERNAL`).
 *
 * Sur cette redirection-là seulement, l'instance du cookie signé du départ est sondée
 * (`/api/v1/instance`, comme `/api/auth/mastodon/verify`, garde SSRF d'abord). Pas de réponse ou un
 * 5xx : la redirection part sur la page de retour de la connexion avec
 * `ERR_MASTO_INSTANCE_UNREACHABLE`, ou sur `/auth/error?error=MastodonInstanceUnreachable` sans page
 * de retour valable (`connectionErrorPath`, `authErrorToCode`). L'instance répond : rien ne change,
 * la panne est ailleurs. Limite : une instance revenue entre l'échec et la sonde garde
 * `ERR_SRV_INTERNAL`.
 *
 * Ni le provider Mastodon ni les callbacks d'auth.config.ts ne changent : cette enveloppe ne lit que
 * la réponse de NextAuth.
 */

/** Le `?error=` de `/auth/error` pour ce cas (`authErrorToCode` → ERR_MASTO_INSTANCE_UNREACHABLE). */
export const MASTODON_INSTANCE_UNREACHABLE_AUTH_ERROR = 'MastodonInstanceUnreachable'

/** Le cookie où NextAuth garde la `callbackUrl` (le même nom que `cookies.callbackUrl` d'auth.config.ts). */
const CALLBACK_URL_COOKIE = 'next-auth.callback-url'

/** Court : la personne attend déjà l'échec de NextAuth. */
export const MASTODON_OUTAGE_PROBE_TIMEOUT_MS = 5000

/** La redirection générique de `@auth/core` vers `pages.error` (`/auth/error?error=Configuration`). */
function isGenericErrorRedirect(response: Response): boolean {
  if (response.status < 300 || response.status >= 400) return false
  const location = response.headers.get('Location')
  if (!location) return false
  try {
    const url = new URL(location, 'http://relatif.invalid')
    return url.pathname === '/auth/error' && url.searchParams.get('error') === 'Configuration'
  } catch {
    return false
  }
}

/**
 * L'instance répond-elle ? Une réponse sous 500 suffit (429, 404, redirection comprise : elle répond,
 * la panne est ailleurs). Une redirection n'est pas suivie.
 */
async function instanceAnswers(host: string): Promise<boolean> {
  try {
    const response = await fetch(`https://${host}/api/v1/instance`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(MASTODON_OUTAGE_PROBE_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => undefined)
    return response.status < 500
  } catch {
    return false
  }
}

/** La réponse de NextAuth, ou la même redirection réécrite si l'instance de la connexion ne répond pas. */
export async function withMastodonCallbackOutage(request: NextRequest, response: Response): Promise<Response> {
  if (!request.nextUrl.pathname.endsWith('/callback/mastodon')) return response
  if (!isGenericErrorRedirect(response)) return response

  const instance = readMastodonInstance(request.cookies.get(MASTODON_INSTANCE_COOKIE)?.value)
  if (!instance) return response

  let host: string
  try {
    host = await assertSafeMastodonHost(instance)
  } catch (error) {
    logger.logWarning('Auth', 'mastodonCallbackOutage', 'Instance not probed (host refused)', undefined, {
      instance,
      reason: error instanceof Error ? error.message : String(error),
    })
    return response
  }

  if (await instanceAnswers(host)) return response

  logger.logWarning('Auth', 'mastodonCallbackOutage', 'Mastodon instance unreachable during token exchange', undefined, { instance: host })
  const path = connectionErrorPath(MASTODON_INSTANCE_UNREACHABLE_AUTH_ERROR, request.cookies.get(CALLBACK_URL_COOKIE)?.value)
  // Les en-têtes de NextAuth sont gardés (Set-Cookie compris) ; seule la destination change.
  const headers = new Headers(response.headers)
  headers.set('Location', new URL(path, process.env.NEXTAUTH_URL || request.nextUrl.origin).toString())
  return new Response(null, { status: response.status, headers })
}
