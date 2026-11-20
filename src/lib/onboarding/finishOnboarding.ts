import type { Session } from 'next-auth';
import { V3_APP_PATH, V3_FROM_ONBOARDING_PARAM, V3_FROM_ONBOARDING_VALUE } from '@/lib/v3/routes';

/**
 * Sortie de l'onboarding v3 — la SEULE : fin du 1er objectif (« Reconnexion automatique ? »).
 *
 * 1. Rafraîchit la session : `update()` de useSession relit /api/auth/session. La session est en
 *    stratégie `jwt`, mais le callback `session` (auth.config.ts) relit l'utilisateur en base à
 *    chaque appel : has_onboarded est donc à jour sans rien réécrire dans le jeton.
 * 2. Redirige vers V3_APP_PATH?from=onboarding (`replace` : Retour ne ramène pas dans l'onboarding).
 *    Le paramètre déclenche l'overlay « Calcul de votre position » sur la carte, qui l'efface de
 *    l'URL aussitôt.
 *
 * Ne pose PAS has_onboarded : c'est le serveur qui le fait (lecture de la route de statut après un
 * sync réussi) ou le worker (fin d'import). Une personne dont toutes les sources ont échoué sort
 * donc avec has_onboarded = false : on redirige quand même (la garde de /app la renvoie alors sur
 * le choix du réseau). La valeur lue est renvoyée pour que
 * l'appelant puisse le savoir ; un échec du rafraîchissement n'empêche pas la sortie.
 */
export async function finishOnboarding({
  updateSession,
  replace,
}: {
  /** `update` de useSession. */
  updateSession: () => Promise<Session | null>;
  /** `router.replace` de '@/i18n/navigation' (ajoute la locale). */
  replace: (href: string) => void;
}): Promise<{ hasOnboarded: boolean | null }> {
  let hasOnboarded: boolean | null = null;
  try {
    const session = await updateSession();
    hasOnboarded = session?.user ? !!session.user.has_onboarded : null;
  } catch {
    // Session injoignable : la page de sortie relira la session côté serveur.
  }
  replace(`${V3_APP_PATH}?${V3_FROM_ONBOARDING_PARAM}=${V3_FROM_ONBOARDING_VALUE}`);
  return { hasOnboarded };
}
