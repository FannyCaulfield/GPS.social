'use client';

import { CaretLeft } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { Link, usePathname } from '@/i18n/navigation';
import { V3_APP_SETTINGS_PATH } from '@/lib/v3/routes';
import { settingsPlace, settingsSectionHref } from '@/lib/v3/settingsDesktop';

/**
 * En-tête d'une sous-page des Réglages — Figma « NavBarSubMenu » (36:9599) : chevron de retour vers
 * /app/settings (ou `backHref` : l'écran de dépôt d'archive ouvert depuis Relations y revient),
 * titre en petites capitales (General Sans gras 14).
 *
 * Desktop (DK8) : un retour vers les Réglages ramène à la section d'où s'ouvre la sous-page
 * (Consentement CNRS → Mes données), la seule affichée sur la page desktop ; sous le seuil (et au
 * rendu serveur), l'adresse d'avant.
 */
export function SettingsSubHeader({ title, backHref = V3_APP_SETTINGS_PATH }: { title: string; backHref?: string }) {
  const t = useTranslations('v3Settings');
  const isDesktop = useIsDesktop();
  const place = settingsPlace(usePathname());
  const section = place?.kind === 'sub' ? place.section : null;
  const href = backHref === V3_APP_SETTINGS_PATH && isDesktop && section ? settingsSectionHref(section) : backHref;
  return (
    <header className="flex items-center gap-4 p-6">
      <Link
        href={href}
        aria-label={t('back')}
        className="flex size-6 shrink-0 items-center justify-center rounded-tile text-on-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
      >
        <CaretLeft aria-hidden="true" focusable="false" size={24} />
      </Link>
      <h1 className="font-body text-label leading-[normal] font-bold uppercase text-on-bg">{title}</h1>
    </header>
  );
}
