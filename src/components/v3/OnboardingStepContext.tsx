'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { usePathname } from '@/i18n/navigation';
import { ONBOARDING_STEPS, stepForRoute } from '@/lib/onboarding/steps';

/**
 * Numéro d'étape de l'écran courant, pour OnboardingHeader. null : pas d'en-tête d'étape.
 * Fourni par le layout du groupe `(onboarding-v3)` (OnboardingStepProvider), d'après l'URL.
 */
export const OnboardingStepContext = createContext<number | null>(null);

/** Déduit l'étape de l'URL (stepForRoute) — posé une fois, dans le layout du parcours. */
export function OnboardingStepProvider({ children }: { children: ReactNode }) {
  const step = stepForRoute(usePathname());
  return <OnboardingStepContext.Provider value={step ? ONBOARDING_STEPS[step] : null}>{children}</OnboardingStepContext.Provider>;
}

export function useOnboardingStep(): number | null {
  return useContext(OnboardingStepContext);
}
