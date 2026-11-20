'use client';

import clsx from 'clsx';
import { Heart } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';

/**
 * Le badge « Soutien » (10/11 ; état : `docs/etat/ETAT_don.md`) : sur la carte de profil d'un
 * membre qui a donné et qui l'a demandé (liste tenue à la main, 133), et dans l'aperçu « ma carte »
 * des Réglages. 13/11 : la carte de profil seule, pas les lignes des listes.
 *
 * Non dessiné (proposition de la session, 13/11) : la forme de
 * l'étiquette de communauté (rayon 4, padding 2/6, 13 px, gras), pleine à la couleur de la marque,
 * avec le cœur plein de l'entrée « Soutenir » de la barre (Phosphor `Heart`, esquisse F1 `173:9616`).
 * Plein et non cerclé : « via GPS.social » (`GpsTag`) est déjà cerclé de rose. Blanc sur
 * `--color-brand` : ≈ 4,6:1. Le texte dit « Soutien » ; le nom accessible, ce qu'il veut dire.
 */
export function SupporterTag({ className }: { className?: string }) {
  const t = useTranslations('v3Relations');
  return (
    <span
      title={t('profile.supporterLabel')}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-tag bg-brand px-1.5 py-0.5 font-body text-caption leading-[normal] font-bold text-on-brand',
        className,
      )}
    >
      <Heart aria-hidden="true" focusable="false" weight="fill" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{t('profile.supporter')}</span>
      <span className="sr-only">{t('profile.supporterLabel')}</span>
    </span>
  );
}
