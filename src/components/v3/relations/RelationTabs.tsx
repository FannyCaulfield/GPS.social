'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { revealInRow } from '@/components/v3/ui/revealInRow';
import type { MyNetworkTab } from '@/lib/types/myNetwork';
import { tipAnchor, type TipId, type TipVariant } from '@/lib/v3/tips';

/**
 * Onglets de Relations — Figma « RelationTab » 51:5830 (`defaut` / `active`, booléen « Afficher
 * notif ») : pastilles padding 8/16, rayon plein, contour de 0,5px ; General Sans Medium 14.
 * `defaut` : fond --color-surface-soft ; `active` : fond --color-brand, texte blanc. Point de 6px
 * --color-brand en haut à droite du libellé (sur l'onglet actif : blanc, sinon invisible).
 *
 * Tablist ARIA : flèches gauche/droite, Début/Fin ; le panneau est rendu par la page
 * (`panelId`). Trop large pour l'écran : la rangée défile seule, jamais la page, sans barre ;
 * l'onglet actif est ramené dans le champ quand il change (clavier compris).
 */
/**
 * `tip` : l'onglet est l'élément montré par une astuce du tutoriel (`data-v3-tip`, 10/12) ; `tipVariant` :
 * le texte de l'astuce pour ce cas (`auto` : À suivre en reconnexion automatique, 17/12).
 */
export type RelationTabItem = { id: MyNetworkTab; dot?: boolean; tip?: TipId; tipVariant?: TipVariant };

export function relationTabId(tab: MyNetworkTab) {
  return `relations-tab-${tab}`;
}

export function RelationTabs({
  tabs,
  active,
  onChange,
  panelId,
  className,
}: {
  tabs: RelationTabItem[];
  active: MyNetworkTab;
  onChange: (tab: MyNetworkTab) => void;
  panelId: string;
  className?: string;
}) {
  const t = useTranslations('v3Relations.tabs');
  const refs = useRef<Partial<Record<MyNetworkTab, HTMLButtonElement | null>>>({});
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => revealInRow(rowRef.current, refs.current[active] ?? null), [active]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === active);
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    const id = tabs[next].id;
    onChange(id);
    refs.current[id]?.focus();
  };

  return (
    <div ref={rowRef} role="tablist" aria-label={t('label')} onKeyDown={onKeyDown} className={clsx('scrollbar-hidden flex gap-2 overflow-x-auto px-6 py-1', className)}>
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              refs.current[tab.id] = node;
            }}
            id={relationTabId(tab.id)}
            {...tipAnchor(tab.tip, tab.tipVariant)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={clsx(
              'relative shrink-0 rounded-pill border-[0.5px] border-tab px-4 py-2 font-body text-label leading-[16px] font-medium whitespace-nowrap',
              'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
              selected ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
            )}
          >
            {t(tab.id)}
            {tab.dot ? (
              <>
                <span aria-hidden="true" className={clsx('absolute top-1.5 right-2.5 size-1.5 rounded-pill', selected ? 'bg-surface-raised' : 'bg-brand')} />
                <span className="sr-only"> — {t('newContacts')}</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
