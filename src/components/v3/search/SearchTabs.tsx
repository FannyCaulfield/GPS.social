'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { revealInRow } from '@/components/v3/ui/revealInRow';
import { SEARCH_LISTS, type SearchList } from '@/lib/types/search';
import type { SearchFilter } from '@/lib/v3/searchScreen';

/**
 * Les chips de la recherche — Figma « Tabs-Feeds », instance 93:8138. Mêmes pastilles que FeedTabs
 * et RelationTabs (padding 8/16, rayon plein, contour de 0,5px, General Sans Medium 14 ; cochée :
 * --color-brand).
 *
 * Quatre chips, toujours une cochée (13/10) : « Tous » d'abord, cochée par défaut — la
 * recherche porte sur tout le monde —, puis « Pertinent pour vous », « Populaire », « Lié », qui
 * la restreignent. Comme dans Feeds, on change de liste en tapant sur une autre chip ; retaper sur
 * un filtre coché ramène à « Tous » (c'est l'écran qui le décide). L'écran ne montre la rangée
 * qu'avec une saisie.
 * Écarts à la maquette : elle dessine trois chips, sans « Tous », et
 * aucune cochée ; à quatre, la rangée ne tient pas à 412px : elle défile seule, jamais la page,
 * sans barre ; la chip cochée est ramenée dans le champ quand elle change.
 * Boutons à bascule (`aria-pressed`) dans un groupe.
 */
export function SearchTabs({
  active,
  onSelect,
  className,
}: {
  /** Le filtre coché ; null = « Tous ». */
  active: SearchFilter | null;
  onSelect: (list: SearchList) => void;
  className?: string;
}) {
  const t = useTranslations('v3Search.tabs');
  const current: SearchList = active ?? 'all';
  const rowRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Partial<Record<SearchList, HTMLButtonElement | null>>>({});

  useEffect(() => revealInRow(rowRef.current, refs.current[current] ?? null), [current]);

  return (
    <div ref={rowRef} role="group" aria-label={t('label')} className={clsx('scrollbar-hidden flex items-center gap-2 overflow-x-auto px-6 py-1', className)}>
      {SEARCH_LISTS.map((list) => {
        const pressed = list === current;
        return (
          <button
            key={list}
            ref={(node) => {
              refs.current[list] = node;
            }}
            type="button"
            aria-pressed={pressed}
            onClick={() => onSelect(list)}
            className={clsx(
              'inline-flex min-h-9 shrink-0 items-center rounded-pill border-[0.5px] border-tab px-4 py-2 font-body text-label leading-[16px] font-medium whitespace-nowrap',
              'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
              pressed ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
            )}
          >
            {t(list)}
          </button>
        );
      })}
    </div>
  );
}
