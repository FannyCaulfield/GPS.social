import type { ReactNode } from 'react';
import { GalaxyBackground } from '@/components/v3/GalaxyBackground';
import { OnboardingStepProvider } from '@/components/v3/OnboardingStepContext';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { ZoneIntl } from '@/i18n/ZoneIntl';

/**
 * Layout commun du parcours v3 (le groupe ne change aucune URL) : thème, fond
 * galaxie et colonne mobile. PAS de garde de session ici — elle vit dans
 * `(entry)/layout.tsx` : les écrans /onboarding/… sont atteints session ouverte.
 *
 * Mobile d'abord : au-delà de la largeur de la maquette, le contenu reste une
 * colonne de 412px centrée, le fond seul s'étend.
 * Hauteur en lvh, fixe : dvh ferait bouger la mise en page quand la barre
 * d'adresse mobile se replie. La structure des écrans est dans OnboardingShell.
 * `v3-onboarding-shell` : la page défile, sans barre sur un écran tactile (globals.css).
 * `onboarding_page_time` (Umami, 02/11) : le temps passé sur chaque page du parcours, Landing
 * comprise — rattaché à son adresse (le temps d'attente de la page d'import en fait partie).
 */
export default function OnboardingV3Layout({ children }: { children: ReactNode }) {
  // Le dictionnaire de ce layout seul : la Landing (`(entry)`) et le parcours (`onboarding/`) posent le leur.
  return (
    <ZoneIntl zone="onboarding">
    <ThemeRoot className="v3-onboarding-shell relative isolate min-h-lvh overflow-hidden bg-page text-on-bg">
      <GalaxyBackground />
      <div className="relative mx-auto min-h-lvh w-full max-w-[412px]">
        {/* Numéro d'étape de l'en-tête, déduit de l'URL : aucune page ne le pose. */}
        <OnboardingStepProvider>{children}</OnboardingStepProvider>
      </div>
      <PageTimeTracker event="onboarding_page_time" />
    </ThemeRoot>
    </ZoneIntl>
  );
}
