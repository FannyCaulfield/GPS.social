import logger from '@/lib/log_utils'
import { isValidMastodonHostname } from '@/lib/validation/mastodon-host'

/**
 * Le journal de NextAuth (option `logger` de la config, posée par requête dans `src/app/auth.ts`).
 *
 * Sans lui, @auth/core écrit ses erreurs sur la console seulement (`[auth][error] …`) : elles
 * n'arrivent ni dans `app_error_*` ni dans `app_warning_*`, et sans le réseau ni la raison
 * (`InvalidCheck: pkceCodeVerifier value could not be parsed`, `OAuthCallbackError: OAuth Provider
 * returned an error`, 08/12/2026). Ici, chaque erreur part par `log_utils` (fichiers ET console)
 * avec le réseau et l'étape (lus dans l'URL de la requête), l'instance Mastodon, et la raison :
 * - `InvalidCheck` : la raison du cookie de contrôle refusé (absent, illisible ou expiré, posé
 *   pour un autre réseau), que @auth/core range dans `cause` sans l'écrire ;
 * - `OAuthCallbackError` : `error` / `error_description` renvoyés par le réseau. @auth/core les perd
 *   en construisant l'erreur ; il ne les passe qu'au `debug` qui la précède, d'où le relais.
 *
 * Niveaux (choix de la session, 08/12/2026) : un refus de la personne (`access_denied`) et un cookie
 * de contrôle refusé sont des avertissements (la connexion de la personne a échoué, pas le
 * serveur) ; tout le reste est une erreur.
 *
 * Rien d'autre du `debug` n'est écrit : @auth/core y passe la valeur des cookies de contrôle.
 */

export interface AuthRequestContext {
  /** `callback`, `signin`, `session`… ; null hors d'une route `/api/auth/…`. */
  action: string | null
  /** Le réseau de l'URL (`/api/auth/callback/<réseau>`), ou null. */
  provider: string | null
  /** Mastodon : l'instance de la connexion, si elle se lit. */
  instance?: string | null
}

/** Le relais des détails d'une `OAuthCallbackError` (seulement ces clés : ni `state`, ni `code`). */
interface ProviderErrorDetails {
  providerId?: string
  error?: string
  errorDescription?: string
}

const AUTH_PATH = /\/api\/auth\/([a-z-]+)(?:\/([A-Za-z0-9_-]+))?\/?$/
const MAX_TEXT = 300
const READ_MORE = /\.?\s*Read more at https:\/\/errors\.authjs\.dev\S*$/

/** L'étape et le réseau d'une requête NextAuth, lus dans son chemin. */
export function authRequestContext(url: string | undefined | null, instance?: string | null): AuthRequestContext {
  let pathname = ''
  try {
    pathname = url ? new URL(url).pathname : ''
  } catch {
    pathname = ''
  }
  const match = AUTH_PATH.exec(pathname)
  return {
    action: match?.[1] ?? null,
    provider: match?.[2] ?? null,
    ...(instance ? { instance } : {}),
  }
}

/** L'instance Mastodon d'un départ (`?instance=`), si c'est un nom d'hôte valable. */
export function mastodonInstanceFromUrl(url: string | undefined | null): string | null {
  try {
    const host = url ? new URL(url).searchParams.get('instance')?.toLowerCase().trim() : null
    return host && isValidMastodonHostname(host) ? host : null
  } catch {
    return null
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, MAX_TEXT) : undefined
}

function errorType(error: unknown): string {
  if (error && typeof error === 'object') {
    const type = (error as { type?: unknown }).type
    if (typeof type === 'string' && type) return type
    const name = (error as { name?: unknown }).name
    if (typeof name === 'string' && name) return name
  }
  return 'UnknownError'
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(READ_MORE, '').slice(0, MAX_TEXT)
}

/** L'erreur d'origine rangée par @auth/core : `cause` (une Error) ou `cause.err`. */
function innerError(error: unknown): Error | null {
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined
  if (cause instanceof Error) return cause
  if (cause && typeof cause === 'object' && (cause as { err?: unknown }).err instanceof Error) {
    return (cause as { err: Error }).err
  }
  return null
}

export function createAuthLogger(context: AuthRequestContext) {
  // Une config (et donc ce journal) par requête : le relais ne sert qu'à l'erreur qui suit.
  let pendingProviderError: ProviderErrorDetails | null = null

  return {
    error(error: Error) {
      const type = errorType(error)
      const cause = innerError(error)
      const details: Record<string, unknown> = {
        authError: type,
        action: context.action,
        provider: context.provider,
        ...(context.instance ? { instance: context.instance } : {}),
      }

      if (type === 'OAuthCallbackError') {
        const relayed = pendingProviderError
        pendingProviderError = null
        if (relayed?.error) details.providerError = relayed.error
        if (relayed?.errorDescription) details.providerErrorDescription = relayed.errorDescription
        const refused = relayed?.error === 'access_denied'
        const message = refused ? 'Connection refused on the network' : 'Network returned an error on callback'
        if (refused) logger.logWarning('Auth', 'authjs', message, undefined, details)
        else logger.logError('Auth', 'authjs', `${message}: ${errorMessage(error)}`, undefined, details)
        return
      }

      if (type === 'InvalidCheck') {
        if (cause) details.reason = errorMessage(cause)
        logger.logWarning('Auth', 'authjs', `Connection check failed: ${errorMessage(error)}`, undefined, details)
        return
      }

      if (cause) details.cause = errorMessage(cause)
      // La pile de l'erreur d'origine (adaptateur, callback, profile()) : c'est elle qui dit où.
      const message = errorMessage(error)
      const entry = new Error(message ? `${type}: ${message}` : type)
      entry.stack = (cause ?? (error instanceof Error ? error : null))?.stack ?? entry.stack
      logger.logError('Auth', 'authjs', entry, undefined, details)
    },

    warn(code: string) {
      logger.logWarning('Auth', 'authjs', `Auth.js warning: ${code}`, undefined, {
        code,
        action: context.action,
        provider: context.provider,
      })
    },

    debug(message: string, metadata?: unknown) {
      if (message !== 'OAuthCallbackError' || !metadata || typeof metadata !== 'object') return
      const data = metadata as { providerId?: unknown; error?: unknown; error_description?: unknown }
      pendingProviderError = {
        providerId: text(data.providerId),
        error: text(data.error),
        errorDescription: text(data.error_description),
      }
    },
  }
}
