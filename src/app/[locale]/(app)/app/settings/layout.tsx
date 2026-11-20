import type { ReactNode } from 'react';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';
import { SettingsDesktopFrame } from '@/components/v3/settings/SettingsDesktopFrame';

/**
 * Réglages et leurs sous-pages : le temps passé sur chaque page (`settings_page_time`,
 * 30/10). À partir de 1024px, le cadre desktop (DK8, `SettingsDesktopFrame`) : titre et thème en
 * haut, sections à gauche, la page ou la sous-page à droite ; en dessous, il n'ajoute rien au rendu.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SettingsDesktopFrame>{children}</SettingsDesktopFrame>
      <PageTimeTracker event="settings_page_time" />
    </>
  );
}
