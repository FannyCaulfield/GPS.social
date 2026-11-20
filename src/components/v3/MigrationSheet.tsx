'use client';

import { ArrowDown, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import Image, { type StaticImageData } from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SHEET_PRIMARY_CLASSES, SheetActions } from '@/components/v3/ui/SheetHeader';
import hqxDarkFr from '@/../public/logoxHQX/HQX-blanc-FR.svg';
import hqxLightFr from '@/../public/logoxHQX/HQX-rose-FR.svg';
import hqxLightEn from '@/../public/logoxHQX/HQX-pink-UK.svg';
import hqxDarkEn from '@/../public/logoxHQX/HQX-white-UK.svg';
import opDark from '@/../public/logos/logo-openport-blanc.svg';
import opLight from '@/../public/logos/logo-openport-rose.svg';
import gpsDark from '@/../public/v3/logo/gps-social-dark.svg';
import gpsLight from '@/../public/v3/logo/gps-social-light.svg';

/*
 * La sheet « migration » de la landing (20/11, retours du designer ; état : docs/etat/ETAT_onboarding.md),
 * ouverte par « En savoir plus » du bandeau (`MigrationBanner`, la proposition C). Son contenu : la frise de la
 * proposition B (un logo par nom, gps.social en avant) avec les textes de la A. Non dessinée : la famille
 * Publier / Signaler / Contacter (`BottomSheet dialog`, `.v3-sheet`) — par le bas sur mobile, centrée sur
 * desktop, violet nuit en dark. Logos : ceux du dépôt, clair et sombre, HelloQuitteX dans la langue de la page.
 * Sans événement Umami (liste fermée, rien de décidé).
 */

export type Logo = { light: StaticImageData; dark: StaticImageData; alt: string; height: number };

export function ThemedLogo({ logo }: { logo: Logo }) {
  const width = Math.round((logo.light.width / logo.light.height) * logo.height);
  return (
    <span className="inline-flex shrink-0">
      <Image src={logo.light.src} alt={logo.alt} width={width} height={logo.height} unoptimized className="block [[data-theme=dark]_&]:hidden" />
      <Image src={logo.dark.src} alt={logo.alt} width={width} height={logo.height} unoptimized className="hidden [[data-theme=dark]_&]:block" />
    </span>
  );
}

/** Le contenu de la sheet, seul (la vitrine le montre aussi figé). */
export function MigrationSheetContent({ onClose }: { onClose: () => void }) {
  const t = useTranslations('landing.migration');
  const en = useLocale() === 'en';
  const steps: { logo: Logo; now?: boolean }[] = [
    { logo: { light: en ? hqxLightEn : hqxLightFr, dark: en ? hqxDarkEn : hqxDarkFr, alt: 'HelloQuitteX', height: 32 } },
    { logo: { light: opLight, dark: opDark, alt: 'OpenPortability', height: 28 } },
    { logo: { light: gpsLight, dark: gpsDark, alt: 'gps.social', height: 52 }, now: true },
  ];
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <h2 className="font-display text-title leading-flat text-title">{t('title')}</h2>
        <button
          type="button"
          aria-label={t('close')}
          onClick={onClose}
          className="-mt-1 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-default transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <X aria-hidden="true" focusable="false" size={24} />
        </button>
      </div>
      <ol aria-label={t('stepsLabel')} className="flex flex-col items-center">
        {steps.map((step, index) => (
          <li key={step.logo.alt} className="flex w-full flex-col items-center">
            <div
              className={clsx(
                'flex min-h-16 w-full items-center justify-center rounded-tile px-4 py-3',
                step.now ? 'border border-interactive bg-interactive-faint' : 'bg-surface-soft',
              )}
            >
              <ThemedLogo logo={step.logo} />
            </div>
            {index < steps.length - 1 ? <ArrowDown aria-hidden="true" focusable="false" size={18} className="my-1 text-interactive" /> : null}
          </li>
        ))}
      </ol>
      <p className="font-body text-body leading-copy text-default">{t('body')}</p>
      <p className="font-body text-caption leading-copy text-subtle">{t('account')}</p>
      <SheetActions>
        <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={onClose}>
          {t('cta')}
        </PrimaryButton>
      </SheetActions>
    </div>
  );
}

/** La sheet, ouverte par « En savoir plus » du bandeau ; la fermer ne retient rien. */
export function MigrationSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('landing.migration');
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} label={t('title')} dialog>
      <MigrationSheetContent onClose={() => onOpenChange(false)} />
    </BottomSheet>
  );
}
