import { ONBOARDING_CALLBACK_PATH } from './callback';
import {
  V3_AUTO_RECONNECT_PATH,
  V3_NETWORK_PATH,
  V3_RESULTS_PATH,
  V3_UPLOAD_ARCHIVE_PATH,
} from '@/lib/v3/routes';

/**
 * Étapes du parcours v3, telles que l'en-tête les affiche (« 2e objectif (2/3) »). SEULE source
 * des numéros : aucune page ne les pose à la main — le layout du groupe `(onboarding-v3)` les
 * déduit de l'URL (stepForRoute) et OnboardingHeader les lit (OnboardingStepContext).
 */
export const ONBOARDING_STEPS = { network: 1, upload: 2, reconnect: 3 } as const;
export const ONBOARDING_STEP_TOTAL = 3;

export type OnboardingStep = keyof typeof ONBOARDING_STEPS;

/** Chaque écran du parcours et son étape. Les saisies Mastodon / Bluesky / Fediverse sont des sheets de V3_NETWORK_PATH. */
const ROUTE_STEPS: ReadonlyArray<readonly [path: string, step: OnboardingStep]> = [
  [V3_NETWORK_PATH, 'network'],
  [ONBOARDING_CALLBACK_PATH, 'upload'],
  [V3_UPLOAD_ARCHIVE_PATH, 'upload'],
  [V3_RESULTS_PATH, 'upload'],
  [V3_AUTO_RECONNECT_PATH, 'reconnect'],
];

const LOCALE_PREFIX = /^\/[a-z]{2,3}(?=\/|$)/;

/**
 * L'étape d'un chemin, avec ou sans préfixe de locale (`usePathname` de '@/i18n/navigation' le
 * retire, celui de next/navigation non). Ni query ni fragment attendus. `/landing` et toute autre
 * page hors parcours → null : pas d'en-tête d'étape.
 */
export function stepForRoute(pathname: string | null | undefined): OnboardingStep | null {
  if (!pathname) return null;
  const withoutSlash = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const path of [withoutSlash, withoutSlash.replace(LOCALE_PREFIX, '')]) {
    const match = ROUTE_STEPS.find(([route]) => route === path);
    if (match) return match[1];
  }
  return null;
}
