import type { ApiErrorCode } from './api-errors'

/**
 * Ce que l'écran propose à la personne quand une route répond `{ error, code }`.
 *
 * - `retry` : la même action peut aboutir sans rien changer (panne, quota, instance muette).
 * - `back`  : réessayer tel quel échouera encore — il faut revenir en arrière et corriger
 *             la saisie, ou passer par un autre chemin.
 *
 * Fichier séparé de `api-errors.ts`, qui importe `next/server` : ici l'import est
 * `type`-only, la table peut donc être lue depuis un composant client.
 * `satisfies` : ajouter un code à `API_ERROR_CODES` sans le classer ici casse la compilation.
 */
export type ErrorRecovery = 'retry' | 'back'

export const ERROR_RECOVERY = {
  // Transverse
  ERR_AUTH_REQUIRED: 'back',
  ERR_SRV_VALIDATION: 'back',
  ERR_SRV_CONTENT_TYPE: 'back',
  ERR_SRV_SECURITY_REJECTED: 'back',
  ERR_SRV_RATE_LIMITED: 'retry',
  ERR_SRV_UNAVAILABLE: 'retry',
  ERR_SRV_INTERNAL: 'retry',

  // AUTH
  ERR_AUTH_REAUTH_REQUIRED: 'back',
  ERR_AUTH_PROVIDER_MISSING: 'back',
  ERR_AUTH_LAST_ACCOUNT: 'back',
  ERR_AUTH_NOT_LINKED: 'back',
  ERR_AUTH_ACCOUNT_ALREADY_LINKED: 'back',
  ERR_AUTH_DENIED: 'back',
  ERR_AUTH_TRANSFER_EXPIRED: 'back',
  ERR_AUTH_TRANSFER_JOB_RUNNING: 'retry',

  // BSKY
  ERR_BSKY_HANDLE_NOT_FOUND: 'back',
  ERR_BSKY_PDS_UNREACHABLE: 'retry',
  ERR_BSKY_CLIENT_REJECTED: 'retry',
  ERR_BSKY_CALLBACK_INVALID: 'back',
  ERR_BSKY_FOLLOW_QUOTA: 'retry',

  // MASTO
  ERR_MASTO_INSTANCE_INVALID: 'back',
  ERR_MASTO_INSTANCE_UNREACHABLE: 'retry',
  ERR_MASTO_INSTANCE_ERROR: 'retry',

  // FEDI
  ERR_FEDI_HANDLE_INVALID: 'back',
  ERR_FEDI_UNREACHABLE: 'retry',
  ERR_FEDI_DENIED: 'back',
  ERR_FEDI_CALLBACK_INVALID: 'back',
  ERR_FEDI_INSTANCE_UNKNOWN: 'back',
  ERR_FEDI_TOKEN_EXCHANGE_FAILED: 'retry',

  // UPLOAD
  ERR_UPLOAD_ALREADY_ONBOARDED: 'back',
  ERR_UPLOAD_JOB_IN_PROGRESS: 'back',
  ERR_UPLOAD_NO_FILE: 'back',
  ERR_UPLOAD_INVALID_FORMAT: 'back',
  ERR_UPLOAD_TOO_LARGE: 'back',
  ERR_UPLOAD_CONTENT_REJECTED: 'back',
  ERR_UPLOAD_ARCHIVE_BUSY: 'retry',

  // JOB
  ERR_JOB_NOT_FOUND: 'back',
  ERR_JOB_FAILED: 'retry',

  // USER
  ERR_USER_EMAIL_INVALID: 'back',

  // GRAPH
  ERR_GRAPH_NODE_NOT_FOUND: 'back',

  // FEED
  ERR_FEED_SCOPE_MISSING: 'back',
  ERR_FEED_POST_NOT_FOUND: 'back',
  ERR_FEED_POST_UNREACHABLE: 'back',
  ERR_FEED_INSTANCE_DOWN: 'back',
  ERR_FEED_NETWORK_UNAVAILABLE: 'retry',
  ERR_FEED_NETWORK_RATE_LIMITED: 'retry',
  ERR_FEED_SERVICE_UNAVAILABLE: 'retry',
  ERR_FEED_FILTER_UNAVAILABLE: 'retry',
  ERR_FEED_POST_TOO_LONG: 'back',
  ERR_FEED_MEDIA_REJECTED: 'back',
  ERR_FEED_PUBLISH_REJECTED: 'back',

  // SEARCH — le quota ne se lève qu'à minuit UTC : « Réessayer » échouerait jusque-là
  ERR_SEARCH_DAILY_QUOTA: 'back',
  ERR_SEARCH_PROFILE_QUOTA: 'back',

  // PROFILE — la liste ne viendra pas en réessayant
  ERR_PROFILE_COMMON_NOT_FOUND: 'back',

  // MAP — même règle que les quotas de la recherche
  ERR_MAP_SCREEN_QUOTA: 'back',
} as const satisfies Record<ApiErrorCode, ErrorRecovery>
