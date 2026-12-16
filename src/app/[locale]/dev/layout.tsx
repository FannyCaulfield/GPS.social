import type { ReactNode } from 'react';
import { ZoneIntl } from '@/i18n/ZoneIntl';

/** Les vitrines de `/dev` : tout le dictionnaire (charge, piste 12, `src/i18n/ZoneIntl.tsx`). */
export default function Layout({ children }: { children: ReactNode }) {
  return <ZoneIntl zone="dev">{children}</ZoneIntl>;
}
