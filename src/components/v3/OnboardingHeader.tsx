'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { ONBOARDING_STEP_TOTAL } from '@/lib/onboarding/steps';
import { useOnboardingStep } from './OnboardingStepContext';

/**
 * OnboardingHeader — en-tête des écrans d'objectif du parcours v3.
 * Figma kJkLML7HU3it5iJ2aT2yQP : Header_Onboarding 1:1911 (dark, dans 1:3720), 1:7276 (light).
 *
 * « 1er objectif (1/3) » + indicateur à points + titre de l'écran (le <h1> de la page).
 * Posé directement sur le fond de page : le titre est en --color-text-on-bg (clair en dark).
 * Les points sont décoratifs — le libellé dit déjà « 1/3 ».
 * Le numéro d'étape n'est PAS une prop : il vient de l'URL (stepForRoute, src/lib/onboarding/steps),
 * via OnboardingStepContext que pose le layout du groupe `(onboarding-v3)`. Hors étape (null) :
 * pas d'en-tête.
 * Points inactifs : #787878 en light (= --color-text-subtle), blanc à 20 % en dark
 * (= --color-text-on-bg à 20 %) ; pas de token dédié pour l'instant.
 */
export type OnboardingHeaderProps = {
  title: string;
  className?: string;
};

export function OnboardingHeader({ title, className }: OnboardingHeaderProps) {
  const t = useTranslations('onboardingHeader');
  const step = useOnboardingStep();
  const total = ONBOARDING_STEP_TOTAL;
  if (step === null) return null;

  return (
    <header className={clsx('flex flex-col gap-3 px-6 pb-3 pt-5', className)}>
      <div className="flex items-center justify-between gap-4">
        <p className="font-display text-label uppercase leading-[normal] text-brand">{t('objective', { step, total })}</p>
        <div aria-hidden="true" className="flex shrink-0 gap-1">
          {Array.from({ length: total }, (_, index) => (
            <span
              key={index}
              className={clsx(
                'size-1.5 rounded-pill',
                index < step ? 'bg-brand' : 'bg-(--color-text-subtle) [[data-theme=dark]_&]:bg-(--color-text-on-bg)/20',
              )}
            />
          ))}
        </div>
      </div>
      <h1 className="font-display text-headline leading-[normal] text-on-bg">{title}</h1>
    </header>
  );
}
