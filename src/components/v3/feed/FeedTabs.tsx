'use client';

import { Globe, PushPin, SealCheck, X } from '@phosphor-icons/react';
import { NetworkFilterButton } from '@/components/v3/NetworkFilter';
import type { FeedFilterNetwork, NetworkSelection } from '@/lib/v3/networkFilter';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { SubTooltip } from '@/components/v3/map/MapControls';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { pillKey, type FeedPill, type FeedPillItem } from '@/lib/v3/feedScreen';
import { tipAnchor } from '@/lib/v3/tips';

/**
 * Pastilles des feeds — Figma « Tabs-Feeds » (75:7490) : « Mes abonnements », un filet, 🌐 Global
 * (icône seule), puis les communautés, la mienne d'abord avec une punaise. Mêmes pastilles que
 * RelationTabs (padding 8/16, rayon plein, contour de 0,5px, General Sans Medium 14 ; active :
 * --color-brand). Pas de sous-communauté ; le filtre par plateforme est un rond à part (17/12, `networks`).
 *
 * Icônes de la maquette : Phosphor Globe et PushPin, 20px.
 *
 * Libellé d'une communauté : son nom dans le catalogue de la version en cours (C6,
 * `useCommunities`) — les pastilles viennent du même catalogue, une pastille a toujours un nom.
 * Tablist ARIA comme RelationTabs : flèches, Début / Fin ; la rangée défile seule, jamais la page.
 * La pastille cochée est amenée au centre de la rangée quand elle change ou qu'elle apparaît
 * (13/10 : arrivée par /app/feed?community=<id>, la bonne pastille était cochée mais hors
 * de l'écran) — on ne déplace que le défilement horizontal de la rangée, jamais celui de la page.
 */
export function feedTabId(pill: FeedPill) {
  return `feed-tab-${pillKey(pill).replace(':', '-')}`;
}

export function useFeedPillLabel() {
  const t = useTranslations('v3Feed.tabs');
  const communities = useCommunities();
  return (pill: FeedPill): string => {
    if (pill.kind !== 'community') return t(pill.kind);
    return communities.name(pill.id) ?? '';
  };
}

export function FeedTabs({
  pills,
  active,
  onChange,
  panelId,
  className,
  onRemoveCommunity,
  verified,
  networks,
}: {
  pills: readonly FeedPillItem[];
  active: FeedPill;
  onChange: (pill: FeedPill) => void;
  panelId: string;
  className?: string;
  /**
   * Desktop (09/11, « A ») : la pastille de la communauté choisie sur la carte — un point à sa
   * couleur devant son nom, et ✕ à côté, qui la retire (le feed d'avant revient, sur le post lu).
   * Absent (mobile) : les pastilles d'avant.
   */
  onRemoveCommunity?: () => void;
  /**
   * L'interrupteur « Vérifiés » (08/12 ; à gauche de « Mes abonnements », 10/12) : en tête du bandeau,
   * hors de la rangée qui défile (il reste à l'écran quand on fait défiler les pastilles) et hors du
   * tablist (ce n'est pas un onglet : un bouton à deux états, `aria-pressed`). Absent : pas
   * d'interrupteur (vitrine, barre de la fiche).
   */
  verified?: { on: boolean; onToggle: () => void };
  /**
   * Filtrer par plateforme (17/12 ; esquisse « À voir avec David », cas 18) : le rond « Plateformes », juste
   * après « Vérifiés », hors de la rangée qui défile ; il ouvre la sheet des cases. Absent : pas de rond.
   */
  networks?: { selection: NetworkSelection<FeedFilterNetwork>; onOpen: () => void };
}) {
  const t = useTranslations('v3Feed.tabs');
  const label = useFeedPillLabel();
  const communities = useCommunities();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const rowRef = useRef<HTMLDivElement>(null);
  const activeKey = pillKey(active);
  // Les pastilles des communautés arrivent après le premier rendu : on attend que la cochée y soit.
  const activeShown = pills.some((item) => item.key === activeKey);
  // La bulle de 🌐 Global (20/11) : son ancre CSS, un nom par rangée (la vitrine en montre plusieurs).
  const globalAnchor = `--feed-global-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const hasGlobal = pills.some((item) => item.pill.kind === 'global');

  useEffect(() => {
    const row = rowRef.current;
    const tab = refs.current[activeKey];
    if (!activeShown || !row || !tab) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    // Déjà entièrement visible : on ne touche à rien (pas de saut sous le doigt).
    if (tabBox.left >= rowBox.left && tabBox.right <= rowBox.right) return;
    row.scrollTo({ left: row.scrollLeft + tabBox.left - rowBox.left - (rowBox.width - tabBox.width) / 2 });
  }, [activeKey, activeShown]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = pills.findIndex((item) => item.key === activeKey);
    const last = pills.length - 1;
    const next =
      event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index <= 0 ? last : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    const item = pills[next];
    onChange(item.pill);
    refs.current[item.key]?.focus();
  };

  return (
    <div className="group/feedtabs relative flex min-w-0 flex-col">
    <div className="flex min-w-0 items-center">
    {verified ? (
      <VerifiedToggle
        on={verified.on}
        onToggle={verified.onToggle}
        after={networks ? <NetworkFilterButton selection={networks.selection} onOpen={networks.onOpen} /> : undefined}
      />
    ) : null}
    <div ref={rowRef} role="tablist" aria-label={t('label')} onKeyDown={onKeyDown} {...tipAnchor('feed_tabs')} className={clsx('scrollbar-hidden flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1', verified ? 'pr-6 pl-2' : 'px-6', className)}>
      {pills.map((item) => {
        const selected = item.key === activeKey;
        const global = item.pill.kind === 'global';
        return (
          <span key={item.key} className="flex shrink-0 items-center gap-2">
            <button
              ref={(node) => {
                refs.current[item.key] = node;
              }}
              id={feedTabId(item.pill)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(item.pill)}
              data-feed-global-tab={global ? '' : undefined}
              style={global ? ({ anchorName: globalAnchor } as CSSProperties) : undefined}
              className={clsx(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-pill border-[0.5px] border-tab px-4 py-2 font-body text-label leading-[16px] font-medium whitespace-nowrap',
                'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
                selected ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
              )}
            >
              {global ? (
                <>
                  <Globe aria-hidden="true" focusable="false" size={20} />
                  <span className="sr-only">{label(item.pill)}</span>
                </>
              ) : (
                <>
                  {item.mine ? <PushPin aria-hidden="true" focusable="false" size={20} /> : null}
                  {onRemoveCommunity && item.pill.kind === 'community' ? (
                    <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill ring-1 ring-white/70', communities.style(item.pill.id)?.dot ?? 'bg-current')} />
                  ) : null}
                  {label(item.pill)}
                  {item.mine ? <span className="sr-only"> — {t('mine')}</span> : null}
                </>
              )}
            </button>
            {onRemoveCommunity && item.pill.kind === 'community' ? (
              <button
                type="button"
                onClick={onRemoveCommunity}
                aria-label={t('removeCommunity', { name: label(item.pill) })}
                className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-pill bg-surface-soft text-on-bg transition-colors duration-150 hover:bg-interactive/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
              >
                <X aria-hidden="true" focusable="false" size={16} />
              </button>
            ) : null}
            {item.pill.kind === 'personal' ? <span aria-hidden="true" className="h-8 w-px shrink-0 bg-interactive/40" /> : null}
          </span>
        );
      })}
    </div>
    </div>
    {/* La bulle de 🌐 Global (20/11, retours du designer) : celle des boutons de la carte
        (`SubTooltip`), au survol ou au focus clavier de la pastille, desktop seulement. Hors de la rangée,
        qui défile et la couperait ; posée sous la pastille par une ancre CSS (`anchor()`), sans mesure.
        Un navigateur sans ancres CSS la pose au début de la rangée. Cachée au lecteur d'écran (la pastille
        a son nom). */}
    {hasGlobal ? (
      <span
        aria-hidden="true"
        data-feed-global-tooltip=""
        style={{ positionAnchor: globalAnchor, left: 'anchor(left)', top: 'anchor(bottom)' } as CSSProperties}
        className="pointer-events-none absolute top-full left-6 z-30 mt-1.5 hidden w-max opacity-0 transition-opacity duration-150 group-has-[[data-feed-global-tab]:hover]/feedtabs:opacity-100 group-has-[[data-feed-global-tab]:focus-visible]/feedtabs:opacity-100 motion-reduce:transition-none desktop:block"
      >
        <SubTooltip content={{ title: t('globalTooltipTitle'), lines: [t('globalTooltip')] }} />
      </span>
    ) : null}
    </div>
  );
}
/**
 * L'interrupteur « Vérifiés » (08/12 ; l'icône seule à gauche de « Mes
 * abonnements », avec sa bulle, 10/12) : une pastille ronde de la même famille, l'icône du badge
 * (Phosphor `SealCheck`, en contour éteint, pleine allumé) ; allumé, au fond de la marque comme une
 * pastille cochée ; un filet le sépare des pastilles. Le lecteur d'écran lit « Comptes vérifiés ou
 * certifiés uniquement » et son état (`aria-pressed`). La bulle : celle de 🌐 Global (`SubTooltip`),
 * au survol ou au focus clavier, desktop seulement, cachée au lecteur d'écran (le bouton a son nom) ;
 * l'interrupteur ne défile pas, elle se pose simplement sous lui. Non dessiné :
 * `A_VOIR_DESIGNER_feeds.md`.
 */
export function VerifiedToggle({ on, onToggle, after }: { on: boolean; onToggle: () => void; after?: ReactNode }) {
  const t = useTranslations('v3Feed.tabs');
  return (
    <span className="group/verified relative flex shrink-0 items-center gap-2 py-1 pl-6">
      <button
        type="button"
        aria-pressed={on}
        aria-label={t('verifiedLabel')}
        onClick={onToggle}
        data-feed-verified-toggle=""
        className={clsx(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-pill border-[0.5px] border-tab',
          'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
          on ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
        )}
      >
        <SealCheck aria-hidden="true" focusable="false" size={20} weight={on ? 'fill' : 'regular'} />
      </button>
      {/* Le rond « Plateformes » (17/12), entre l'interrupteur et le filet. */}
      {after}
      <span aria-hidden="true" className="h-8 w-px shrink-0 bg-interactive/40" />
      <span
        aria-hidden="true"
        data-feed-verified-tooltip=""
        className="pointer-events-none absolute top-full left-6 z-30 mt-1.5 hidden w-max opacity-0 transition-opacity duration-150 group-has-[[data-feed-verified-toggle]:hover]/verified:opacity-100 group-has-[[data-feed-verified-toggle]:focus-visible]/verified:opacity-100 motion-reduce:transition-none desktop:block"
      >
        <SubTooltip content={{ title: t('verified'), lines: [t('verifiedTooltip')] }} />
      </span>
    </span>
  );
}

