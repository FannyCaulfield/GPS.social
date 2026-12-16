import type { ReactNode } from 'react';
import { ZoneIntl } from '@/i18n/ZoneIntl';

/** Les pages du parcours d'onboarding : leur dictionnaire seul (charge, piste 12, `src/i18n/ZoneIntl.tsx`). */
export default function Layout({ children }: { children: ReactNode }) {
  return <ZoneIntl zone="onboardingPages">{children}</ZoneIntl>;
}
