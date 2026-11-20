import type { ApiErrorCode } from '@/lib/api-errors';
import { appConnectionErrorPath } from '@/lib/v3/appConnectionError';
import { v3EntryTarget } from '@/lib/v3/entry';
import { onboardingConnectionErrorPath } from './callback';
import type { OnboardingNetworkId } from './networks';
import { authErrorToCode } from './pendingConnection';

/**
 * Où va un échec de connexion qui arrive sur `/auth/error` ou `/auth/signin` — les deux pages où
 * NextAuth (`pages` de src/app/auth.config.ts, partagé avec la prod, intouché) et les routes de
 * callback Bluesky / Fediverse envoient un échec, au lieu de la `callbackUrl`.
 *
 * 1. Une connexion v3 est en attente (marqueur de `pendingConnection`, posé par `startConnection`) :
 *    sa page de retour, `/onboarding/upload?network=…&error=ERR_…` ; `ConnectionErrorGate` y montre
 *    l'écran de l'onboarding, ou part sur `/app/error` si la connexion venait de l'app.
 * 2. Pas de marqueur (stockage bloqué, autre onglet, plus de 15 min, lien direct) :
 *    - `/auth/signin` sans `error` (NextAuth y envoie une personne sans session) : `v3EntryTarget` ;
 *    - un membre (`has_onboarded`) : `/app/error`, retour vers les Réglages ;
 *    - session sans `has_onboarded`, ou pas de session : l'écran d'erreur de l'onboarding, sans réseau.
 *
 * `?message=`, que l'ancien `/auth/error` lisait pour reconnaître un quota Mastodon, n'est pas repris
 * (choix de la session, 16/11) : @auth/core ne pose que `error` (et `code` pour CredentialsSignin),
 * aucune de nos routes ne pose `message` — l'erreur levée par `profile()` arrive en `Configuration`.
 *
 * Les chemins rendus sont SANS locale : le `useRouter` de '@/i18n/navigation' la pose.
 */
export type AuthReturnPage = 'error' | 'signin';

export function authReturnTarget({
  page,
  authError,
  pendingNetwork,
  user,
}: {
  page: AuthReturnPage;
  /** `?error=` de la page, tel quel. */
  authError: string | null;
  /** Le réseau du marqueur de `pendingConnection` (déjà consommé), ou null. */
  pendingNetwork: OnboardingNetworkId | null;
  /** La session ouverte (null sans session) ; seul `has_onboarded` compte. */
  user: { has_onboarded?: boolean | null } | null;
}): string {
  if (pendingNetwork) return onboardingConnectionErrorPath(authErrorToCode(authError), pendingNetwork);
  if (page === 'signin' && !authError) return v3EntryTarget(user);
  const code: ApiErrorCode = authErrorToCode(authError);
  if (user?.has_onboarded) return appConnectionErrorPath({ code, network: null, from: 'settings' });
  return onboardingConnectionErrorPath(code, null);
}
