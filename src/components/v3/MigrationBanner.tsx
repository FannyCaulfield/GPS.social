'use client';

import { ArrowRight } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { MigrationSheet, ThemedLogo, type Logo } from '@/components/v3/MigrationSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { MIGRATION_BANNER_ENABLED } from '@/lib/v3/migrationBanner';
import hqxDarkFr from '@/../public/logoxHQX/HQX-blanc-FR.svg';
import hqxLightFr from '@/../public/logoxHQX/HQX-rose-FR.svg';
import hqxLightEn from '@/../public/logoxHQX/HQX-pink-UK.svg';
import hqxDarkEn from '@/../public/logoxHQX/HQX-white-UK.svg';
import opDark from '@/../public/logos/logo-openport-blanc.svg';
import opLight from '@/../public/logos/logo-openport-rose.svg';
import gpsDark from '@/../public/v3/logo/gps-social-dark.svg';
import gpsLight from '@/../public/v3/logo/gps-social-light.svg';

/*
 * Le bandeau « migration » de la landing (20/11, retours du designer ; la proposition C de la vitrine, choisie
 * par Fanny ; état : docs/etat/ETAT_onboarding.md). Une petite carte qui ne bloque rien : HelloQuitteX →
 * OpenPortability → gps.social en logos (HelloQuitteX ajouté le 20/11), « En savoir plus » (bouton rose, 20/11 ; « Pourquoi ? » avant) qui ouvre la sheet (`MigrationSheet`) ; toujours là,
 * sans croix (20/11). Non dessinée : le verre du panneau desktop (`bg-panel`, bord, ombre, flou), posée en haut de la
 * landing, par-dessus le ciel du décor (`banner` d'`OnboardingShell` : aucune hauteur en plus, la page ne défile pas
 * pour elle sur un iPhone SE). Sans événement Umami.
 */

const OP: Logo = { light: opLight, dark: opDark, alt: 'OpenPortability', height: 30 };
const GPS: Logo = { light: gpsLight, dark: gpsDark, alt: 'gps.social', height: 48 };

/**
 * La carte seule (la vitrine la montre aussi). Deux rangées : les trois logos en grand (HelloQuitteX →
 * OpenPortability → gps.social), puis « En savoir plus », le bouton rose de l'app en compact.
 */
export function MigrationBannerView({ onWhy, className }: { onWhy: () => void; className?: string }) {
  const t = useTranslations('landing.migration');
  const en = useLocale() === 'en';
  const hqx: Logo = { light: en ? hqxLightEn : hqxLightFr, dark: en ? hqxDarkEn : hqxDarkFr, alt: 'HelloQuitteX', height: 34 };
  return (
    <section
      aria-label={t('title')}
      className={clsx(
        'flex w-full max-w-[388px] flex-col gap-2.5 rounded-tile border border-panel bg-panel p-3 shadow-panel backdrop-blur-panel',
        className,
      )}
    >
      <div className="flex items-center justify-center gap-1.5">
        <ThemedLogo logo={hqx} />
        <ArrowRight aria-hidden="true" focusable="false" size={16} className="shrink-0 text-interactive" />
        <ThemedLogo logo={OP} />
        <ArrowRight aria-hidden="true" focusable="false" size={16} className="shrink-0 text-interactive" />
        <ThemedLogo logo={GPS} />
      </div>
      <PrimaryButton fullWidth onClick={onWhy} className="py-2.5! text-label!">
        {t('more')}
      </PrimaryButton>
    </section>
  );
}

/**
 * Sur `/landing`, toujours (20/11 : sans croix, la carte reste) ; rendue dès le serveur (rien ne bouge à
 * l'arrivée) ; « En savoir plus » ouvre la sheet, qui la laisse en place en se fermant.
 */
export function MigrationBanner() {
  const [sheetOpen, setSheetOpen] = useState(false);
  if (!MIGRATION_BANNER_ENABLED) return null;
  return (
    <div className="flex justify-center px-3 pt-3">
      <MigrationBannerView onWhy={() => setSheetOpen(true)} />
      <MigrationSheet open={sheetOpen} onOpenChange={setSheetOpen} />
    </div>
  );
}
