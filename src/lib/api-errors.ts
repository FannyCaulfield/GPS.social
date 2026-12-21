import { NextResponse } from 'next/server'

/**
 * Erreurs API — la forme unique lue par le front.
 *
 *   { error: string, code: ApiErrorCode, ...contexte }
 *
 * - `error` : message technique, en anglais, pour les journaux. JAMAIS affiché tel quel.
 * - `code`  : `ERR_<DOMAINE>_<CAS>`, stable. C'est LUI que le front lit, et la clé de
 *             `apiErrors.<code>` dans `messages/fr.json` et `messages/en.json`.
 * - le reste : contexte utile à l'écran (host, jobId, retryAfter, providers…).
 *
 * Table code → statut → clé i18n : `docs/screens/erreurs-api.md` §7.
 * Règles de la session : `sessions/back/06-erreurs-api.md`.
 *
 * Les codes des services (`BlueskyRefreshTokenMissing`, `MastodonRateLimit`…) restent tels
 * quels dans `errorCode` : ils sont lus par le front actuel. La correspondance se fait ici,
 * à la frontière de la route, jamais dans `src/lib/services/`.
 */
export const API_ERROR_CODES = [
  // Transverse — posés par le middleware partagé ou communs à toutes les routes
  'ERR_AUTH_REQUIRED', // 401 — pas de session
  'ERR_SRV_VALIDATION', // 400 — corps ou paramètres refusés par le schéma
  'ERR_SRV_CONTENT_TYPE', // 400 — Content-Type inattendu
  'ERR_SRV_SECURITY_REJECTED', // 400 — motif XSS / SQLi / pollution de prototype
  'ERR_SRV_RATE_LIMITED', // 429 — quota de requêtes, `retryAfter` en secondes
  'ERR_SRV_UNAVAILABLE', // 503 — une dépendance (base, Redis) ne répond pas
  'ERR_SRV_INTERNAL', // 500 — panne de notre côté, non classée

  // AUTH — session et comptes liés
  'ERR_AUTH_REAUTH_REQUIRED', // 401 — le jeton du fournisseur est mort, `requiresReauth: true`
  'ERR_AUTH_PROVIDER_MISSING', // 400/401 — l'action exige un compte que la personne n'a pas lié
  'ERR_AUTH_LAST_ACCOUNT', // 400 — on ne délie pas le dernier compte
  'ERR_AUTH_NOT_LINKED', // 400 — ce fournisseur n'est pas lié à ce compte
  'ERR_AUTH_ACCOUNT_ALREADY_LINKED', // redirection `/auth/error?error=…AccountAlreadyLinked`, jamais en JSON
  'ERR_AUTH_DENIED', // redirection `/auth/signin?error=OAuthCallbackError` (autorisation refusée chez le fournisseur), jamais en JSON
  'ERR_AUTH_TRANSFER_EXPIRED', // 410 — rattacher ici : la preuve de la connexion a plus de 10 min, ou n'est plus là
  'ERR_AUTH_TRANSFER_JOB_RUNNING', // 409 — rattacher ici : un import, une synchro, un suivi de l'autre profil tourne encore

  // BSKY — Bluesky / atproto
  'ERR_BSKY_HANDLE_NOT_FOUND', // 404 — le handle ne résout pas
  'ERR_BSKY_PDS_UNREACHABLE', // 502 — le PDS ne répond pas
  'ERR_BSKY_CLIENT_REJECTED', // 503 — le serveur d'autorisation nous a refusés (pas la faute de la personne)
  'ERR_BSKY_CALLBACK_INVALID', // 400 — retour OAuth incohérent (state, session)
  'ERR_BSKY_FOLLOW_QUOTA', // 429 — quota de suivis atteint, `retryAfter` en secondes

  // MASTO — instances Mastodon (vérification avant OAuth)
  'ERR_MASTO_INSTANCE_INVALID', // 400 ou 200 `valid:false` — hôte invalide, ou pas un serveur Mastodon
  'ERR_MASTO_INSTANCE_UNREACHABLE', // 200 `valid:false` — l'instance n'a pas répondu
  'ERR_MASTO_INSTANCE_ERROR', // 200 `valid:false` — l'instance a répondu une erreur

  // FEDI — Fediverse générique (Mastodon, Misskey, Pixelfed) via `auth/fediverse/*`
  'ERR_FEDI_HANDLE_INVALID', // 400 — la saisie ne contient aucun hôte
  'ERR_FEDI_UNREACHABLE', // 502 — l'instance ne répond pas ou refuse l'enregistrement, `host`
  'ERR_FEDI_DENIED', // 400 — l'instance a renvoyé `?error=` (accès refusé par la personne)
  'ERR_FEDI_CALLBACK_INVALID', // 400 — paramètres ou `state` incohérents au retour
  'ERR_FEDI_INSTANCE_UNKNOWN', // 400 — l'instance du cookie n'est plus en base
  'ERR_FEDI_TOKEN_EXCHANGE_FAILED', // 502 — l'instance n'a pas fourni de jeton ou de profil

  // UPLOAD — dépôt d'archive
  'ERR_UPLOAD_ALREADY_ONBOARDED', // 403 — une archive X a déjà été importée (nom historique : avant le 21/09/2026, « déjà onboardé »)
  'ERR_UPLOAD_JOB_IN_PROGRESS', // 400 — un import est déjà en cours
  'ERR_UPLOAD_NO_FILE', // 400 — aucun fichier dans le formulaire
  'ERR_UPLOAD_INVALID_FORMAT', // 400 — pas un fichier, ou pas un .js / .json
  'ERR_UPLOAD_TOO_LARGE', // 400 — au-dessus du plafond
  'ERR_UPLOAD_CONTENT_REJECTED', // 400 — contenu refusé par l'analyse de sécurité
  'ERR_UPLOAD_ARCHIVE_BUSY', // 409 — supprimer son archive : un import de cette archive, ou un suivi qui la lit, attend ou tourne

  // JOB — suivi d'import
  'ERR_JOB_NOT_FOUND', // 404 — inconnu, ou pas à cette personne (même réponse, volontairement)
  'ERR_JOB_FAILED', // 200 `status: 'failed'` — le worker a échoué ; le détail reste dans les journaux

  // USER — profil et réglages
  'ERR_USER_EMAIL_INVALID', // 400

  // GRAPH — carte
  'ERR_GRAPH_NODE_NOT_FOUND', // 404

  // FEED — lire les feeds (F6), liker et partager un post (F10). `network` : 'bluesky' | 'mastodon'
  'ERR_FEED_SCOPE_MISSING', // 403 — le jeton n'a pas le droit de cette action ; `scope`, `canReconnect` (false : se reconnecter n'y changerait rien)
  'ERR_FEED_POST_NOT_FOUND', // 404 — post supprimé, introuvable, ou action refusée pour de bon par le réseau
  'ERR_FEED_POST_UNREACHABLE', // 502 — le post existe, l'instance de la personne ne le joint pas ; `host`, `from`
  'ERR_FEED_INSTANCE_DOWN', // 502 — l'instance de l'auteur ne sert plus ; `host`
  'ERR_FEED_NETWORK_UNAVAILABLE', // 502 — le réseau n'a pas répondu (panne, délai) : à réessayer
  'ERR_FEED_NETWORK_RATE_LIMITED', // 429 — quota du réseau atteint, `retryAfter` en secondes ; jamais une reconnexion
  'ERR_FEED_SERVICE_UNAVAILABLE', // 503 — le service qui classe les feeds ne répond pas (délai, panne, secours vide) : à réessayer (F6)
  'ERR_FEED_FILTER_UNAVAILABLE', // 503 — le feed « vérifiés » (08/12) ou filtré par plateforme (17/12) demandé, le service ne sait pas encore le filtrer : à réessayer plus tard, ou voir tous les posts
  // FEED — publier un post depuis l'onglet Feeds (bouton +, 04/11). `network` : 'bluesky' | 'mastodon'
  'ERR_FEED_POST_TOO_LONG', // 400 — le texte dépasse la limite du réseau (300 graphèmes Bluesky, celle de l'instance Mastodon) ; `limit`
  'ERR_FEED_MEDIA_REJECTED', // 422 — le réseau a refusé une image (poids, format)
  'ERR_FEED_PUBLISH_REJECTED', // 422 — le réseau a refusé le post (compte limité, contenu refusé…) ; réessayer n'y change rien

  // SEARCH — recherche v3
  'ERR_SEARCH_DAILY_QUOTA', // 429 — 100 recherches avec une saisie par jour et par personne, `retryAfter` en secondes jusqu'à minuit UTC
  'ERR_SEARCH_PROFILE_QUOTA', // 429 — 500 cartes de profil ouvertes depuis la recherche (et listes des relations en commun, 16/11) par jour et par personne, `retryAfter` jusqu'à minuit UTC

  // PROFILE — carte de profil, de tout écran
  'ERR_PROFILE_COMMON_NOT_FOUND', // 404 — pas de liste des relations en commun : identité inconnue, suivis inconnus, ou carte que je ne peux pas ouvrir (même réponse, volontairement)

  // MAP — carte des communautés v3
  'ERR_MAP_SCREEN_QUOTA', // 429 — 30 sélections « @ » de la carte par jour et par personne (C3), `retryAfter` jusqu'à minuit UTC
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export interface ApiErrorBody {
  error: string
  code: ApiErrorCode
  [contexte: string]: unknown
}

/**
 * En-tête de toute réponse d'erreur : un cache partagé (nginx) ne la garde jamais, et elle ne
 * peut pas être servie à quelqu'un d'autre (un 401 ou un 429 propre à une personne, un 503 passager).
 */
export const ERROR_CACHE_CONTROL = 'private, no-store'

/** Construit la réponse d'erreur standard. */
export function apiError(
  status: number,
  code: ApiErrorCode,
  error: string,
  contexte: Record<string, unknown> = {},
): NextResponse {
  return NextResponse.json({ error, code, ...contexte } satisfies ApiErrorBody, {
    status,
    headers: { 'Cache-Control': ERROR_CACHE_CONTROL },
  })
}

/**
 * Erreur typée à lever depuis un handler quand il est plus simple de `throw` que de
 * `return`. À convertir avec `toResponse()` dans le `catch` de la route.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ApiErrorCode,
    message: string,
    public readonly contexte: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'ApiError'
  }

  toResponse(): NextResponse {
    return apiError(this.status, this.code, this.message, this.contexte)
  }
}

/**
 * Codes d'erreur qui signifient « la dépendance ne répond pas », pas « le code a un bug ».
 * Côté Node : erreurs de socket. Côté Postgres : classe 08 (connexion), 57P0x (arrêt du
 * serveur), 53300 (trop de connexions). pg-pool lève aussi deux messages sans code.
 */
const CODES_INDISPONIBILITE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  '53300',
])

const MESSAGES_INDISPONIBILITE = /connection terminated|timeout exceeded when trying to connect|the database system is (starting up|shutting down)/i

export function isUnavailableError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  if (typeof code === 'string' && CODES_INDISPONIBILITE.has(code)) return true
  const message = err instanceof Error ? err.message : ''
  return MESSAGES_INDISPONIBILITE.test(message)
}

/**
 * Réponse pour une exception que la route n'avait pas prévue.
 * 503 `ERR_SRV_UNAVAILABLE` si une dépendance est injoignable — la personne peut réessayer.
 * 500 `ERR_SRV_INTERNAL` sinon.
 * `error` garde le message technique historique de la route ; jamais `err.message`.
 */
export function internalErrorResponse(
  err: unknown,
  error = 'Internal server error',
  contexte: Record<string, unknown> = {},
): NextResponse {
  if (err instanceof ApiError) return err.toResponse()
  if (isUnavailableError(err)) {
    return apiError(503, 'ERR_SRV_UNAVAILABLE', 'Service temporarily unavailable', contexte)
  }
  return apiError(500, 'ERR_SRV_INTERNAL', error, contexte)
}
