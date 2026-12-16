import type { ReactNode } from 'react';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { ZoneIntl } from '@/i18n/ZoneIntl';

/** `/auth/*` ne sont que des aiguillages (AuthReturnGate) : un fond v3 le temps du renvoi. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <ZoneIntl zone="auth">
      <ThemeRoot className="min-h-lvh bg-page text-on-bg">{children}</ThemeRoot>
    </ZoneIntl>
  );
}
