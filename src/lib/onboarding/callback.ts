/**
 * Cible des retours de connexion (OAuth ou identifiants) lancés depuis l'onboarding v3.
 * SANS préfixe de locale, comme `src/lib/v3/routes.ts` ; `onboardingCallbackUrl` le pose.
 * Module neutre : importé à la fois par le client (startConnection) et par des routes d'API.
 */
export const ONBOARDING_CALLBACK_PATH = '/onboarding/upload';

/** Paramètre d'URL qui dit à la page de retour quel réseau vient d'être connecté. */
export const ONBOARDING_NETWORK_PARAM = 'network';

/**
 * `/[locale]/onboarding/upload?network=<id>` — valeur par défaut du `callbackUrl` de
 * `startConnection`. Le réseau voyage dans l'URL (et non en session ou en stockage) : la page de
 * retour sait quoi afficher même après un rafraîchissement, sans rien relancer.
 */
export function onboardingCallbackUrl(locale: string, networkId?: string) {
  const path = `/${locale}${ONBOARDING_CALLBACK_PATH}`;
  return networkId ? `${path}?${ONBOARDING_NETWORK_PARAM}=${encodeURIComponent(networkId)}` : path;
}

/**
 * `/onboarding/upload?network=<id>&error=ERR_…`, SANS locale (pour le `useRouter` de
 * '@/i18n/navigation') : l'écran d'erreur de connexion de l'onboarding (`ConnectionErrorGate`).
 * Sans réseau (échec revenu sans marqueur, src/lib/onboarding/authReturn.ts) : `?error=` seul, que la
 * page accepte (elle lit `error` avant tout le reste, `network` absent = écran générique).
 */
export function onboardingConnectionErrorPath(code: string, networkId?: string | null) {
  const query = new URLSearchParams();
  if (networkId) query.set(ONBOARDING_NETWORK_PARAM, networkId);
  query.set('error', code);
  return `${ONBOARDING_CALLBACK_PATH}?${query.toString()}`;
}

const ONBOARDING_CALLBACK_PATTERN = new RegExp(
  `^/[a-z]{2}${ONBOARDING_CALLBACK_PATH}(?:\\?${ONBOARDING_NETWORK_PARAM}=[a-z]+)?$`,
);

/**
 * Vrai si `path` est exactement la cible de l'onboarding, préfixée d'une locale, avec au plus le
 * paramètre `network` (un identifiant en minuscules). Sert aux routes de callback qui reçoivent
 * une page de retour venue du client (le `state` Bluesky) : elles n'honorent que ce chemin-là.
 * Pas de redirection ouverte, et les autres appelants (vieux front) gardent leur comportement.
 */
export function isOnboardingCallbackPath(path: unknown): path is string {
  return typeof path === 'string' && ONBOARDING_CALLBACK_PATTERN.test(path);
}
