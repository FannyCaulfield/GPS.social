'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import type { MyNetworkRelation } from '@/lib/types/myNetwork';

/**
 * Étiquette de relation — Figma « Tag-relation » 51:5823 (vous suit / suivi / lien mutuel, même
 * style) : pastille de 24px, padding 4/12, fond --color-surface-soft (Logo/Violet-trans), General
 * Sans Medium 12. Le liseré blanc à 10 % de la maquette (invisible en light) n'est pas repris.
 */
const TAG_CLASSES = 'inline-flex h-6 shrink-0 items-center rounded-pill px-3 font-body text-micro leading-flat font-medium whitespace-nowrap';

export function RelationTag({
  relation,
  backdrop = 'page',
  className,
}: {
  relation: MyNetworkRelation;
  /** `surface` dans une sheet (blanche en dark) : fond --color-interactive-soft et texte --color-text-title. */
  backdrop?: 'page' | 'surface';
  className?: string;
}) {
  const t = useTranslations('v3Relations.relation');
  // Sur une sheet : --color-surface-soft est LA couleur de la sheet en light (#f3f0fe) — la pastille
  // disparaissait, il ne restait que le texte (relevé par la campagne e2e du 30/09). Fond
  // --color-interactive-soft (violet à 30 %), visible sur la sheet light comme sur la sheet blanche du dark.
  return (
    <span className={clsx(TAG_CLASSES, backdrop === 'page' ? 'bg-surface-soft text-on-bg' : 'bg-interactive-soft text-title', className)}>
      {t(relation)}
    </span>
  );
}

/**
 * Badge « via GPS.social » (onglet Suivi, cas 8) — NON DESSINÉ, dérivé de Tag-relation : même
 * pastille, contour et texte --color-brand (l'esquisse 141:2 le dessine en contour rose).
 */
export function GpsTag({ className }: { className?: string }) {
  const t = useTranslations('v3Relations');
  return <span className={clsx(TAG_CLASSES, 'border border-brand text-brand', className)}>{t('viaGps')}</span>;
}
