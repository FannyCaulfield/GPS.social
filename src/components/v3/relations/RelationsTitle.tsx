'use client';

import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { AppScreenTitle } from '@/components/v3/AppScreenTitle';
import { Spinner } from '@/components/v3/ui/Spinner';
import type { RelationsCounts } from '@/lib/types/stats';

/**
 * Titre de Relations — Figma « H1TitleRelations » 51:5948 : « Mes relations » en Fragment Mono,
 * --color-brand ; 20 à 24px au lieu de 28 (AppScreenTitle, 29/09). « (133/332) » collé au titre,
 * même police, 16px (--text-body) comme la maquette : reconnexions effectives / possibles
 * (GET /api/stats/relations, 29/09). Pas encore chargés, en échec, ou rien de reconnectable
 * (0/0 ne dit rien) : pas de chiffres. Lecteur d'écran : la phrase entière, pas « 133/332 ».
 * Le cercle à côté du titre (CircleNotch, écran de sélection 51:12337) = un job de follow tourne
 * (connu par le SSE `followJob`, décidé le 29/09) : il est affiché dans tous les onglets, et
 * rouvre la sheet du job. Interprétation de la maquette.
 * `action` (18/12) : le rond « Plateformes » (filtrer par plateforme), calé à droite de la ligne.
 */
export function RelationsTitle({
  counts = null,
  jobRunning = false,
  onOpenJob,
  action,
  className,
}: {
  counts?: RelationsCounts | null;
  jobRunning?: boolean;
  onOpenJob?: () => void;
  action?: ReactNode;
  className?: string;
}) {
  const t = useTranslations('v3Relations');
  const format = useFormatter();
  const showCounts = counts !== null && counts.reconnectable > 0;
  return (
    // min-h-11 : la hauteur du cercle (44px) est réservée même sans job — sinon les onglets
    // descendaient de 18px à son apparition (campagne e2e du 30/09).
    <div className={clsx('flex min-h-11 items-center gap-3 px-7', className)}>
      <AppScreenTitle>
        {t('title')}
        {showCounts ? (
          <>
            <span aria-hidden="true" className="text-body">
              {t('titleCounts', { reconnected: format.number(counts.reconnected), reconnectable: format.number(counts.reconnectable) })}
            </span>
            <span className="sr-only">{t('titleCountsLabel', { reconnected: counts.reconnected, reconnectable: counts.reconnectable })}</span>
          </>
        ) : null}
      </AppScreenTitle>
      {jobRunning ? (
        <button
          type="button"
          onClick={onOpenJob}
          aria-label={t('jobRunning')}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-brand transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <Spinner />
        </button>
      ) : null}
      {action ? <span className="ml-auto flex shrink-0 items-center">{action}</span> : null}
    </div>
  );
}
