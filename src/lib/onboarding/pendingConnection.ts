import type { ApiErrorCode } from '@/lib/api-errors';
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from './networks';

/**
 * Connexion lancée depuis l'onboarding v3, en attente de son retour.
 *
 * Pourquoi : un retour RÉUSSI revient sur la `callbackUrl` (`/onboarding/upload?network=…`), mais un
 * retour EN ÉCHEC n'y revient jamais. NextAuth envoie sur ses pages de l'ancien front —
 * `/auth/error?error=…` (déjà lié, refus du callback signIn, panne) ou `/auth/signin?error=…`
 * (refus d'autorisation chez le fournisseur, `OAuthCallbackError`) — et `pages.error` est commun à
 * tout le site (src/app/auth.config.ts, qu'on ne touche pas ici). Ces deux pages lisent donc ce
 * marqueur : s'il est là, l'échec vient d'une connexion v3 et elles renvoient vers
 * `/onboarding/upload?network=…&error=ERR_…`. Sans marqueur : src/lib/onboarding/authReturn.ts.
 *
 * sessionStorage : survit à l'aller-retour chez le fournisseur dans le même onglet, meurt avec
 * l'onglet, n'est jamais envoyé au serveur. Le marqueur expire (un parcours abandonné ne doit pas
 * détourner une erreur de l'ancien front des heures plus tard) et il est consommé à la lecture.
 */

const STORAGE_KEY = 'op.v3.pendingConnection';
/** Au-delà, le marqueur est ignoré : un OAuth ne dure pas un quart d'heure. */
const MAX_AGE_MS = 15 * 60 * 1000;

type PendingConnection = { network: OnboardingNetworkId; startedAt: number };

function isNetworkId(value: unknown): value is OnboardingNetworkId {
  return ONBOARDING_NETWORKS.some((network) => network.id === value);
}

function read(): PendingConnection | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingConnection>;
    if (!isNetworkId(parsed.network) || typeof parsed.startedAt !== 'number') return null;
    if (Date.now() - parsed.startedAt > MAX_AGE_MS) return null;
    return { network: parsed.network, startedAt: parsed.startedAt };
  } catch {
    // Stockage bloqué (navigation privée stricte) : comme sans marqueur (authReturn.ts).
    return null;
  }
}

/** La connexion en attente (réseau, départ), ou null — lue par la page de retour avant de l'effacer. */
export function readPendingConnection(): PendingConnection | null {
  return read();
}

/** Posé par `startConnection` juste avant de quitter l'écran. */
export function markPendingConnection(network: OnboardingNetworkId) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ network, startedAt: Date.now() }));
  } catch {
    // Voir `read` : sans stockage, l'échec est aiguillé sans marqueur (authReturn.ts).
  }
}

/** Effacé par la page de retour, en succès comme en erreur. */
export function clearPendingConnection() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Rien à faire.
  }
}

/**
 * Codes posés par NextAuth ou par nos callbacks sur `/auth/error` et `/auth/signin`, ramenés à un
 * code de `API_ERROR_CODES`. Liste des émetteurs : src/app/auth.config.ts (callback `signIn`),
 * src/app/api/auth/bluesky/callback, et @auth/core pour `OAuthCallbackError`, `AccessDenied`,
 * `Configuration`.
 */
export function authErrorToCode(authError: string | null): ApiErrorCode {
  if (!authError) return 'ERR_SRV_INTERNAL';
  // TwitterAccountAlreadyLinked, LinkedInAccountAlreadyLinked, YouTube…, Mastodon…, Bluesky…
  if (authError.endsWith('AccountAlreadyLinked')) return 'ERR_AUTH_ACCOUNT_ALREADY_LINKED';
  switch (authError) {
    // Le fournisseur a renvoyé `?error=` (access_denied quand la personne refuse).
    case 'OAuthCallbackError':
      return 'ERR_AUTH_DENIED';
    // YouTube ou LinkedIn sans session ouverte.
    case 'LinkRequiresAccount':
      return 'ERR_AUTH_REQUIRED';
    case 'RateLimit':
    case 'MastodonRateLimit':
      return 'ERR_SRV_RATE_LIMITED';
    // L'instance n'a pas répondu à l'échange du jeton (src/lib/auth/mastodon-callback-outage.ts).
    case 'MastodonInstanceUnreachable':
      return 'ERR_MASTO_INSTANCE_UNREACHABLE';
    // AccessDenied (exception dans le callback signIn), Configuration (dont les erreurs levées
    // par `profile()`, rate limit X compris : @auth/core ne transmet pas la cause), OAuthSignin…
    default:
      return 'ERR_SRV_INTERNAL';
  }
}

/**
 * Pour `/auth/error` et `/auth/signin` : le réseau de la connexion v3 en attente, ou null ; le
 * marqueur est consommé (un deuxième échec, plus tard, ne doit pas le relire).
 */
export function takePendingConnection(): OnboardingNetworkId | null {
  const pending = read();
  if (!pending) return null;
  clearPendingConnection();
  return pending.network;
}
