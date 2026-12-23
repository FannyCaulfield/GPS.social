'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { useListDepth } from '@/hooks/useScreenVisit';
import { CommunitySheetContent, useAllSubCommunities } from '@/components/v3/community/CommunitySheet';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { MOSAIC_FICHE_TRANSITION, MOSAIC_LAYOUTS, mosaicColumns, mosaicTransitionName, runMosaicTransition } from '@/lib/v3/communityMosaic';
import { hueColorCss } from '@/lib/v3/map/colors';
import type { ErrorCode } from '@/lib/client-errors';
import type { CommunityInfluencer, CommunityListCard } from '@/lib/types/community';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { MapErrorPanel } from './MapErrorPanel';

/** Les cartes de la vue Liste : pas encore demandées, en lecture, lues (avec l'heure de lecture), en échec. */
export type CommunityCardsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; cards: CommunityListCard[]; at: number }
  | { status: 'error'; code: ErrorCode };

/**
 * La vue Liste de la carte des communautés (C4, Figma « C — Vue clusters » liste 93:10157 / light
 * 93:13181) : une carte par communauté, celle de la fiche (`CommunitySheetContent`, même composant
 * du designer) posée sur la page — fond blanc, liseré haut à la couleur de la communauté, coins de
 * 16px, 24px de marge intérieure, 16px entre deux cartes (Card_Sport 93:10193) ; 20px sur les côtés
 * (15/10 : un peu plus d'air que les 16px de la maquette).
 *
 * Les cartes arrivent toutes ensemble, déjà triées (GET /api/communities/cards, préchargée dès que
 * la carte est prête) ; seules les images (avatars, vignettes) se chargent au défilement
 * (`loading="lazy"`). Sous l'en-tête : la liste défile seule, l'en-tête et `ActionSwitchView` restent
 * en place.
 * - `unsupported` (WebGL 2 absent ou contexte perdu) : la liste prend la place de la carte, avec un
 *   bandeau « La carte ne peut pas s'afficher sur cet appareil » (non dessiné), sans bascule ni
 *   « Voir sur la carte → ».
 */
type CommunityListProps = {
  state: CommunityCardsState;
  /** Desktop : à gauche du panneau de l'accueil quand il est déplié ; replié, toute la largeur. */
  besidePanel?: boolean;
  unsupported?: boolean;
  onSeeMap?: (community: number) => void;
  /** « Voir le feed → » ; absent (`/discover`, sans compte) : pas de bouton. */
  onSeeFeed?: (community: number) => void;
  /** Un compte influent touché ; absent (`/discover`) : il n'ouvre rien. */
  onOpenInfluencer?: (influencer: CommunityInfluencer) => void;
  /** `/discover` (16/11) : pas de mesure de profondeur (`map_list_depth` n'est pas un événement de la page). */
  publicList?: boolean;
  onRetry: () => void;
  /** Desktop (DK10) : la mosaïque, puis une communauté au clic. Absent (mobile) : la liste en colonne d'aujourd'hui. */
  mosaic?: CommunityMosaicControls;
};

/** Ce que la carte donne à la mosaïque (DK10) : la communauté choisie et les gestes, comptés et appliqués par elle. */
export type CommunityMosaicControls = {
  /** La communauté choisie (`HomePanelState.selection`) : L3 ; null : la mosaïque, L1. */
  selected: number | null;
  /** Un clic sur une tuile (Umami `map_list_tile_open`). « Voir le feed → » passe par `onSeeFeed`. */
  onOpenTile: (community: number) => void;
  /** Une autre communauté dans la bande (Umami `map_list_band_switch`). */
  onSwitch: (community: number) => void;
  /** Retour à la mosaïque : ✕, Échap ou un clic à côté (Umami `map_list_mosaic_back`). */
  onBack: () => void;
  /** Une pilule de sous-communauté de la fiche du centre : sa fiche dans le panneau (comme la fiche du panneau). */
  onOpenSub: (community: number, key: string) => void;
};

export function CommunityList(props: CommunityListProps) {
  return props.mosaic ? <CommunityMosaic {...props} mosaic={props.mosaic} /> : <CommunityColumn {...props} />;
}

/** La liste en colonne de 412 px (C4) : le mobile, inchangé. */
function CommunityColumn({ state, unsupported = false, onSeeMap, onSeeFeed, onOpenInfluencer, onRetry, besidePanel = false, publicList = false }: CommunityListProps) {
  const t = useTranslations('v3Map');
  const communities = useCommunities();
  const busy = state.status === 'idle' || state.status === 'loading';
  // Umami : jusqu'où on défile dans la liste (`map_list_depth`, une mesure par lecture des cartes).
  const listRef = useRef<HTMLUListElement>(null);
  const cardCount = state.status === 'ready' ? state.cards.length : 0;
  useListDepth({
    listRef,
    listKey: state.status === 'ready' && cardCount > 0 && !publicList ? `cards:${state.at}` : null,
    items: cardCount,
    event: 'map_list_depth',
  });

  return (
    <section
      aria-label={t('list.label')}
      aria-busy={busy}
      // Sous l'en-tête (55px) ; la place de la bascule (28px + 48px) en haut de la liste, comme la
      // maquette (première carte à 52px sous l'en-tête + bascule).
      className={clsx('scrollbar-fine absolute inset-x-0 top-[55px] bottom-0 overflow-y-auto overscroll-contain desktop:top-0', besidePanel && 'desktop:right-[456px] wide:right-[516px]', unsupported ? 'pt-4 desktop:pt-16' : 'pt-[84px]')}
    >
      {/* La liste défile sur toute la largeur (la page de la carte la prend sur un écran large), ses
          cartes restent dans la colonne de 412px. */}
      <div className="mx-auto max-w-[412px]">
        {unsupported ? (
          <div role="status" className="mx-5 mb-4 flex flex-col gap-1 rounded-card border-l-4 border-interactive bg-surface px-5 py-4">
            <p className="font-body text-body leading-[normal] font-bold text-title">{t('error.unsupportedTitle')}</p>
            <p className="font-body text-caption leading-copy text-default">{t('list.unsupportedBody')}</p>
          </div>
        ) : null}

        {state.status === 'ready' ? (
          <ul ref={listRef} className={clsx('flex flex-col gap-4 px-5', /* `/discover` : la place de « Calculer ma position → », en bas. */ publicList ? 'pb-48 desktop:pb-6' : 'pb-6')}>
            {state.cards.map((card, index) => (
              <li key={card.community} data-index={index} className="relative overflow-hidden rounded-card bg-surface-raised p-6">
                {/* Le liseré haut de la maquette (trait de 1px à la couleur de la communauté), en trait droit
                    coupé par les coins arrondis : en `border-top`, le navigateur le prolonge en s'amincissant
                    le long des coins, une traînée floue sur les côtés (vue en light, 15/10). */}
                <span aria-hidden="true" className={clsx('absolute inset-x-0 top-0 h-px', communities.style(card.community)?.dot ?? 'bg-interactive')} />
                <CommunitySheetContent
                  community={card.community}
                  size={card.size}
                  share={card.share}
                  post={card.post}
                  openPostInApp
                  now={state.at}
                  influencers={card.influencers}
                  rank={card.rank}
                  listCard
                  onOpenInfluencer={onOpenInfluencer}
                  badgeSource={publicList ? 'discover' : 'community'}
                  onSeeFeed={onSeeFeed ? () => onSeeFeed(card.community) : undefined}
                  onSeeMap={onSeeMap ? () => onSeeMap(card.community) : undefined}
                />
              </li>
            ))}
          </ul>
        ) : null}

        {busy ? <p className="px-6 py-8 text-center font-body text-caption leading-copy text-on-bg-subtle">{t('list.loading')}</p> : null}
        {state.status === 'error' ? (
          <div className="relative min-h-80">
            <MapErrorPanel code={state.code} onRetry={onRetry} publicPage={publicList} />
          </div>
        ) : null}
        <p role="status" className="sr-only">
          {state.status === 'ready' ? t('list.ready', { count: state.cards.length }) : ''}
        </p>
      </div>
    </section>
  );
}

/**
 * Desktop, la vue Liste en mosaïque (DK10 ; esquisses L1 `157:8790`, L3 `159:8790`, T `159:9174`).
 *
 * - **L1** : un titre, puis une tuile par communauté — la fiche du panneau (`CommunitySheetContent
 *   panel listCard` : toutes les sous-communautés, les comptes influents, le rang, « Voir sur la
 *   carte → », « Voir le feed → » ; 09/11) — en mosaïque (16/11) : chaque tuile sous la
 *   précédente de sa colonne, les tuiles réparties à tour de rôle (`mosaicColumns` ; une colonne sous
 *   736 px de zone, deux, trois dès 1200 px, quatre dès 1664 px ;
 *   requête de conteneur). Un clic sur une tuile (ailleurs que sur ses boutons) ou sur « Voir le feed → » ouvre
 *   L3 ; une pilule de sous-communauté ouvre L3 avec sa fiche dans le panneau.
 * - **L3** : la fiche complète au centre, toutes les communautés en bande à gauche (la choisie
 *   cerclée de rose), son feed dans le panneau (qui se déplie). Sous 640 px, la bande se réduit aux
 *   pastilles de couleur (le nom au survol et pour le lecteur d'écran).
 * - **Le mouvement** : `runMosaicTransition` — la tuile ouverte et la fiche partagent un nom de
 *   transition, chaque autre tuile celui de sa carte dans la bande ; changer dans la bande ne fait
 *   bouger que la fiche (la bande ne change pas de place).
 */
function CommunityMosaic({
  state,
  unsupported = false,
  onSeeMap,
  onSeeFeed,
  onOpenInfluencer,
  onRetry,
  besidePanel = false,
  mosaic,
}: CommunityListProps & { mosaic: CommunityMosaicControls }) {
  const t = useTranslations('v3Map');
  const communities = useCommunities();
  const { profile } = useHomePanel();
  const busy = state.status === 'idle' || state.status === 'loading';
  const cards = state.status === 'ready' ? state.cards : [];
  const at = state.status === 'ready' ? state.at : undefined;
  const subs = useAllSubCommunities(state.status === 'ready');
  const chosen = mosaic.selected === null ? null : (cards.find((card) => card.community === mosaic.selected) ?? null);

  // La tuile qui devient la fiche (celle qu'on ouvre), et qui la redevient au retour.
  const [focus, setFocus] = useState<number | null>(mosaic.selected);
  useEffect(() => {
    if (mosaic.selected !== null) setFocus(mosaic.selected);
  }, [mosaic.selected]);
  const open = (community: number, gesture: () => void) => {
    // La tuile prend le nom de la fiche AVANT la photo de l'état de départ.
    if (focus !== community) flushSync(() => setFocus(community));
    runMosaicTransition(gesture);
  };
  const back = () => runMosaicTransition(mosaic.onBack);

  // Échap ramène à la mosaïque — une carte de profil du panneau se ferme d'abord, une sheet aussi.
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (!chosen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (profile) return;
      backRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [chosen, profile]);

  const listRef = useRef<HTMLDivElement>(null);
  useListDepth({
    listRef,
    listKey: state.status === 'ready' && cards.length > 0 && !chosen ? `cards:${state.at}` : null,
    items: cards.length,
    event: 'map_list_depth',
  });

  const tint = (community: number, name: string): CSSProperties =>
    ({ '--v3-tint': hueColorCss(communities.hue(community)), viewTransitionName: name }) as CSSProperties;
  // Un clic dans le vide de L3 (à côté de la fiche et de la bande) ramène à la mosaïque.
  const onBlank = (event: MouseEvent) => {
    if (event.target === event.currentTarget) back();
  };

  return (
    <section
      aria-label={t('list.label')}
      aria-busy={busy}
      onClick={chosen ? onBlank : undefined}
      className={clsx(
        '@container absolute inset-0',
        besidePanel && 'desktop:right-[456px] wide:right-[516px]',
        chosen ? 'flex gap-4 overflow-hidden px-6 pt-16 pb-4' : 'scrollbar-fine overflow-y-auto overscroll-contain px-8 pt-8 pb-8',
      )}
    >
      {chosen ? (
        <>
          <nav aria-label={t('list.band')} className="scrollbar-fine flex w-[232px] shrink-0 flex-col overflow-y-auto overscroll-contain @max-[40rem]:w-14">
            <ul className="m-0 flex list-none flex-col gap-2 p-1">
              {cards.map((card) => {
                const current = card.community === chosen.community;
                const name = communities.name(card.community) ?? '';
                return (
                  <li key={card.community} style={tint(card.community, mosaicTransitionName(card.community))}>
                    <button
                      type="button"
                      aria-current={current || undefined}
                      title={name}
                      onClick={() => {
                        if (!current) runMosaicTransition(() => mosaic.onSwitch(card.community));
                      }}
                      className={clsx(
                        'v3-fiche flex w-full items-center rounded-card border px-4 py-3 text-left transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
                        '@max-[40rem]:justify-center @max-[40rem]:px-0',
                        current && 'outline-2 outline-offset-0 outline-brand',
                      )}
                    >
                      <span aria-hidden="true" className={clsx('hidden size-4 shrink-0 rounded-pill @max-[40rem]:block', communities.style(card.community)?.dot ?? 'bg-interactive')} />
                      <span className="min-w-0 flex-1 @max-[40rem]:sr-only">
                        {current ? <span className="sr-only">{t('list.bandCurrent', { name })}</span> : null}
                        <CommunitySheetContent community={card.community} size={card.size} share={card.share} rank={card.rank} band />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div onClick={onBlank} className="scrollbar-fine min-w-0 flex-1 overflow-y-auto overscroll-contain">
            <article
              aria-label={communities.name(chosen.community) ?? undefined}
              style={tint(chosen.community, MOSAIC_FICHE_TRANSITION)}
              className="v3-fiche mx-auto max-w-[640px] rounded-card border p-6"
            >
              <CommunitySheetContent
                community={chosen.community}
                size={chosen.size}
                share={chosen.share}
                post={chosen.post}
                openPostInApp
                now={at}
                influencers={chosen.influencers}
                rank={chosen.rank}
                subCommunities={subs.get(chosen.community) ?? []}
                listCard
                onOpenSub={(key) => mosaic.onOpenSub(chosen.community, key)}
                onOpenInfluencer={onOpenInfluencer}
                onClose={back}
                onSeeMap={onSeeMap ? () => onSeeMap(chosen.community) : undefined}
              />
            </article>
          </div>
        </>
      ) : (
        <>
          {unsupported ? (
            <div role="status" className="mb-4 flex flex-col gap-1 rounded-card border-l-4 border-interactive bg-surface px-5 py-4">
              <p className="font-body text-body leading-[normal] font-bold text-title">{t('error.unsupportedTitle')}</p>
              <p className="font-body text-caption leading-copy text-default">{t('list.unsupportedBody')}</p>
            </div>
          ) : null}
          {/* Le titre de L1 ; à droite, la place de la bascule carte / liste. */}
          <header className="mb-6 flex flex-col gap-1 pr-16">
            <h2 className="font-display text-display leading-[normal] text-brand">{t('list.mosaicTitle')}</h2>
            {state.status === 'ready' ? (
              <p className="font-body text-caption leading-[normal] text-on-bg-subtle">{t('list.mosaicSubtitle', { count: cards.length })}</p>
            ) : null}
          </header>
          {state.status === 'ready' ? (
            // La mosaïque (16/11) : une répartition par nombre de colonnes, une seule affichée (requête
            // de conteneur, `MOSAIC_LAYOUTS`) ; la tuile i dans la colonne i mod N, les rangs de gauche à droite.
            // Une liste pour le lecteur d'écran : chaque tuile dit son rang (`aria-posinset`).
            <div ref={listRef}>
              {MOSAIC_LAYOUTS.map((layout) => (
                <div key={layout.columns} role="list" data-mosaic-columns={layout.columns} className={clsx('items-start gap-4', layout.className)}>
                  {mosaicColumns(
                    cards.map((card, index) => ({ card, index })),
                    layout.columns,
                  ).map((column, columnIndex) => (
                    <div key={columnIndex} className="flex min-w-0 flex-1 flex-col gap-4">
                      {column.map(({ card, index }) => (
                        <div
                          key={card.community}
                          role="listitem"
                          aria-posinset={index + 1}
                          aria-setsize={cards.length}
                          data-index={index}
                          style={tint(card.community, focus === card.community ? MOSAIC_FICHE_TRANSITION : mosaicTransitionName(card.community))}
                          // Un clic sur la tuile l'ouvre, sauf sur ses liens et boutons (le post, un compte influent, « Voir sur la carte → »).
                          onClick={(event) => {
                            if ((event.target as Element).closest('a, button')) return;
                            open(card.community, () => mosaic.onOpenTile(card.community));
                          }}
                          className="relative flex cursor-pointer rounded-[20px] transition-shadow duration-150 hover:shadow-panel motion-reduce:transition-none"
                        >
                          {/* La fiche du panneau (« le même aspect que lors du clic en mode graph », 09/11) :
                              toutes les sous-communautés, les comptes influents, le rang et les deux liens. */}
                          <CommunitySheetContent
                            panel
                            listCard
                            community={card.community}
                            size={card.size}
                            share={card.share}
                            influencers={card.influencers}
                            rank={card.rank}
                            subCommunities={subs.get(card.community) ?? []}
                            onOpenSub={(key) => open(card.community, () => mosaic.onOpenSub(card.community, key))}
                            onOpenInfluencer={onOpenInfluencer}
                            onSeeFeed={onSeeFeed ? () => open(card.community, () => onSeeFeed(card.community)) : undefined}
                            onSeeMap={onSeeMap ? () => onSeeMap(card.community) : undefined}
                          />
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
      {busy ? <p className="px-6 py-8 text-center font-body text-caption leading-copy text-on-bg-subtle">{t('list.loading')}</p> : null}
      {state.status === 'error' ? (
        <div className="relative min-h-80">
          <MapErrorPanel code={state.code} onRetry={onRetry} />
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {state.status === 'ready' ? t('list.ready', { count: cards.length }) : ''}
      </p>
    </section>
  );
}
