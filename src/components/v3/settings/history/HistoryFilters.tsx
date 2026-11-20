'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { revealInRow } from '@/components/v3/ui/revealInRow';
import { HISTORY_FILTERS, type HistoryFilter } from '@/lib/v3/history';

export function historyFilterTabId(filter: HistoryFilter) {
  return `history-filter-${filter}`;
}

/**
 * Les filtres de « Votre historique » (H1, non dessinés) : les pastilles de Relations
 * (`RelationTabs`, Figma 51:5830) — padding 8/16, rayon plein, contour de 0,5px ; active :
 * --color-brand. Tablist ARIA : flèches, Début / Fin ; la rangée défile seule, jamais la page.
 */
export function HistoryFilters({
  active,
  onChange,
  panelId,
  className,
}: {
  active: HistoryFilter;
  onChange: (filter: HistoryFilter) => void;
  panelId: string;
  className?: string;
}) {
  const t = useTranslations('v3Settings.historyPage.filters');
  const refs = useRef<Partial<Record<HistoryFilter, HTMLButtonElement | null>>>({});
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => revealInRow(rowRef.current, refs.current[active] ?? null), [active]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = HISTORY_FILTERS.indexOf(active);
    const last = HISTORY_FILTERS.length - 1;
    const next =
      event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    const filter = HISTORY_FILTERS[next];
    onChange(filter);
    refs.current[filter]?.focus();
  };

  return (
    <div ref={rowRef} role="tablist" aria-label={t('label')} onKeyDown={onKeyDown} className={clsx('scrollbar-hidden flex gap-2 overflow-x-auto px-6 py-1', className)}>
      {HISTORY_FILTERS.map((filter) => {
        const selected = filter === active;
        return (
          <button
            key={filter}
            ref={(node) => {
              refs.current[filter] = node;
            }}
            id={historyFilterTabId(filter)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(filter)}
            className={clsx(
              'relative shrink-0 rounded-pill border-[0.5px] border-tab px-4 py-2 font-body text-label leading-[16px] font-medium whitespace-nowrap',
              'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
              selected ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
            )}
          >
            {t(filter)}
          </button>
        );
      })}
    </div>
  );
}
