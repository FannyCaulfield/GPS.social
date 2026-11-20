import type { ApiErrorCode } from './api-errors';
import { ERROR_RECOVERY, type ErrorRecovery } from './api-errors-recovery';

/**
 * Erreurs détectées par le navigateur AVANT tout appel d'API : même forme de code que les
 * erreurs API (`ERR_<DOMAINE>_<CAS>`), même rôle (le code est affiché et transmis au support),
 * mais jamais renvoyées par une route. D'où un fichier à part : `API_ERROR_CODES` reste la liste
 * de ce que le serveur peut répondre.
 *
 * Textes : `clientErrors.<code>` dans `messages/fr.json` et `messages/en.json` (les codes API
 * sont dans `apiErrors.<code>`). `errorMessagesNamespace` choisit le bon.
 *
 * Module neutre (import `type` seulement côté API) : lisible depuis un composant client.
 */
export const CLIENT_ERROR_CODES = [
  // CLIENT — le fichier choisi, lu dans le navigateur
  'ERR_CLIENT_FILE_UNSUPPORTED', // ni un .zip lisible, ni un .csv
  'ERR_CLIENT_FILE_TOO_LARGE', // au-dessus du plafond (1 Go), refusé avant lecture
  'ERR_CLIENT_ARCHIVE_UNKNOWN', // ZIP lisible, mais ni archive X (data/follower.js, data/following.js) ni LinkedIn (Connections.csv)
  'ERR_CLIENT_ARCHIVE_INVALID', // les fichiers attendus sont là, mais leur contenu n'a pas le format attendu

  // NET — le réseau de la personne
  'ERR_NET_OFFLINE', // hors ligne, ou la requête n'a pas pu partir
] as const;

export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

/** Tout code qu'un écran peut afficher. */
export type ErrorCode = ApiErrorCode | ClientErrorCode;

/** Même sens que ERROR_RECOVERY : `retry` = la même action peut aboutir telle quelle. */
export const CLIENT_ERROR_RECOVERY = {
  ERR_CLIENT_FILE_UNSUPPORTED: 'back',
  ERR_CLIENT_FILE_TOO_LARGE: 'back',
  ERR_CLIENT_ARCHIVE_UNKNOWN: 'back',
  ERR_CLIENT_ARCHIVE_INVALID: 'back',
  ERR_NET_OFFLINE: 'retry',
} as const satisfies Record<ClientErrorCode, ErrorRecovery>;

export class ClientError extends Error {
  constructor(
    public readonly code: ClientErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'ClientError';
  }
}

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_RECOVERY, value);
}

export function isClientErrorCode(value: unknown): value is ClientErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CLIENT_ERROR_RECOVERY, value);
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return isApiErrorCode(value) || isClientErrorCode(value);
}

export function getErrorRecovery(code: ErrorCode): ErrorRecovery {
  return isClientErrorCode(code) ? CLIENT_ERROR_RECOVERY[code] : ERROR_RECOVERY[code];
}

/** Namespace next-intl des textes du code : `{ title, body, action? }`. */
export function errorMessagesNamespace(code: ErrorCode): 'apiErrors' | 'clientErrors' {
  return isClientErrorCode(code) ? 'clientErrors' : 'apiErrors';
}

/**
 * « Réessayer » tel quel ? La famille `retry`, sauf ERR_SRV_INTERNAL : une panne de notre côté,
 * non classée — rejouer ne sert à rien, l'écran propose le support (règle v3-erreurs-support).
 */
export function offersRetry(code: ErrorCode): boolean {
  return getErrorRecovery(code) === 'retry' && code !== 'ERR_SRV_INTERNAL';
}
