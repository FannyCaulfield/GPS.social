'use client';

import clsx from 'clsx';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard. Les logos du CNRS de
// l'ancien pied de page : rond bleu en light, rond blanc en dark.
import logoCnrsDark from '@/../public/logo-cnrs-blanc.svg';
import logoCnrsLight from '@/../public/logo-cnrs-bleu.svg';

function CnrsLogo({ size }: { size: number }) {
  const t = useTranslations('v3About');
  return (
    <span className="shrink-0" style={{ width: size, height: size }}>
      <Image src={logoCnrsLight.src} alt={t('cnrsLogo')} width={size} height={size} className="block size-full [[data-theme=dark]_&]:hidden" />
      <Image src={logoCnrsDark.src} alt={t('cnrsLogo')} width={size} height={size} className="hidden size-full [[data-theme=dark]_&]:block" />
    </span>
  );
}

/**
 * Le bas de « À propos » : qui héberge GPS.social, l'année, la version (10/11 ; esquisses F1
 * `173:8909` et M1 `174:9023`).
 *
 * - `row` (la carte de la barre desktop) : le logo du CNRS, à sa droite « ISC-PIF · CNRS » et, dessous,
 *   l'année et la version — le texte d'hébergement est déjà en tête de la carte ;
 * - `block` (la section des Réglages) : le logo, le texte d'hébergement, l'année et la version,
 *   centrés, en petit.
 */
export function AboutHosting({ variant, className }: { variant: 'row' | 'block'; className?: string }) {
  const t = useTranslations('v3About');
  const footer = t('footer', { year: new Date().getFullYear() });
  if (variant === 'row') {
    return (
      <div className={clsx('flex items-center gap-2.5', className)}>
        <CnrsLogo size={28} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-body text-micro leading-[normal] text-on-bg-muted">{t('hostShort')}</span>
          <span className="font-body text-micro leading-[normal] text-on-bg-muted opacity-70">{footer}</span>
        </span>
      </div>
    );
  }
  return (
    <div className={clsx('flex flex-col items-center gap-2.5 text-center', className)}>
      <CnrsLogo size={36} />
      <p className="max-w-[332px] font-body text-caption leading-copy font-medium text-on-bg-muted">{t('hosting')}</p>
      <p className="font-body text-micro leading-[normal] text-on-bg-muted opacity-70">{footer}</p>
    </div>
  );
}
