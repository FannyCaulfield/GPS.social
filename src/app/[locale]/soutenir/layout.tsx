import type { ReactNode } from 'react';
import { ZoneIntl } from '@/i18n/ZoneIntl';

/** Le dictionnaire des composants client de cette zone seul (charge, piste 12, `src/i18n/ZoneIntl.tsx`). */
export default function Layout({ children }: { children: ReactNode }) {
  return <ZoneIntl zone="donate">{children}</ZoneIntl>;
}
