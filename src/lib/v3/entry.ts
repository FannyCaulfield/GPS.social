import { ONBOARDING_CALLBACK_PATH } from '@/lib/onboarding/callback';
import { syncDetourPath, type AppReturnTarget } from './appReturn';
import { V3_APP_PATH, V3_LANDING_PATH, V3_NETWORK_PATH } from './routes';

/**
 * Au-delà, le compte d'une connexion n'a pas été lié par elle : un retour de connexion ne dure pas
 * un quart d'heure (même borne que le marqueur de `pendingConnection`).
 */
export const LINKED_BEFORE_CONNECTION_MS = 15 * 60 * 1000;

/** Le compte avec lequel on vient de se connecter était-il déjà lié avant cette connexion ? */
export function linkedBeforeConnection(createdAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!createdAt) return false;
  const at = new Date(createdAt).getTime();
  return Number.isFinite(at) && now - at > LINKED_BEFORE_CONNECTION_MS;
}

/**
 * Où envoyer quelqu'un qui arrive sur le front v3 — la SEULE règle, partagée par la home, la garde
 * d'entrée `(entry)`, la garde de l'app `(app)/app` et la page de retour d'une connexion :
 * - pas de session → Landing ;
 * - has_onboarded → l'app (/app) ;
 * - session sans has_onboarded → choix du réseau. has_onboarded = au moins un réseau récupéré : sans
 *   lui, rien pour placer la personne sur la carte.
 * `connection` : une connexion vient de revenir (page de retour, ONBOARDING_CALLBACK_PATH). Un membre
 * qui revient (03/11) — has_onboarded ET le compte de cette connexion était déjà lié avant
 * elle — va droit sur /app ; sinon on reste sur la page de retour, l'onboarding d'aujourd'hui. Un
 * réseau jamais lié crée un nouvel utilisateur (NextAuth), et un réseau ajouté pendant l'onboarding
 * est un compte tout neuf : ni l'un ni l'autre n'est « déjà membre ».
 *
 * Pas encore traité (chantier à part, 22/09) : une session dont le réseau est en `needs_reauth`
 * devrait aller sur /onboarding/upload plutôt que sur le choix du réseau.
 */
export function v3EntryTarget(
  user: { has_onboarded?: boolean | null } | null | undefined,
  connection?: { linkedBefore: boolean },
): typeof V3_LANDING_PATH | typeof V3_APP_PATH | typeof V3_NETWORK_PATH | typeof ONBOARDING_CALLBACK_PATH {
  if (!user) return V3_LANDING_PATH;
  if (connection) return user.has_onboarded && connection.linkedBefore ? V3_APP_PATH : ONBOARDING_CALLBACK_PATH;
  return user.has_onboarded ? V3_APP_PATH : V3_NETWORK_PATH;
}

/**
 * La page de retour d'une connexion part-elle sans s'afficher ? (03/11.) `undefined` tant
 * que les marqueurs ne sont pas lus, null pour rester (l'onboarding), sinon le chemin :
 * - détour depuis l'app (`returnTarget`) pour un réseau récupéré par API (`sync`) : aussitôt dans
 *   l'app (syncDetourPath) ; une archive garde la page d'import ;
 * - membre qui revient (`memberReturn`, v3EntryTarget avec la connexion) et une connexion qui vient
 *   vraiment de revenir (`justConnected` : marqueur de pendingConnection, absent d'un rechargement) :
 *   /app, sans `?from=onboarding`.
 */
export function callbackExit({
  returnTarget,
  justConnected,
  sync,
  memberReturn,
}: {
  returnTarget: AppReturnTarget | null | undefined;
  justConnected: boolean | undefined;
  sync: boolean;
  memberReturn: boolean;
}): string | null | undefined {
  if (returnTarget === undefined || justConnected === undefined) return undefined;
  if (returnTarget) return sync ? syncDetourPath(returnTarget) : null;
  return memberReturn && justConnected ? V3_APP_PATH : null;
}
