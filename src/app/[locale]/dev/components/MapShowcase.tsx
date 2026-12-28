'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { AppHeaderOverMap } from '@/components/v3/AppHeader';
import {
  ActionDegreeSelector,
  ActionSwitchView,
  MapNotice,
  MapOptions,
  SubTooltip,
  type MapScale,
} from '@/components/v3/map/MapControls';
import { CommunityList, type CommunityCardsState, type CommunityMosaicControls } from '@/components/v3/map/CommunityList';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import { MeCardContent, type MeCardData } from '@/components/v3/map/MeCardSheet';
import type { CommunityListCard } from '@/lib/types/community';
import { COMMUNITY_POST, INFLUENCERS, NOW } from './SearchShowcase';
import { MapSelectionBar, MapSelectionContent, mapScreenFollowableIds, mapSelectionIsList, type MapSelectionState } from '@/components/v3/map/MapSelectionSheet';
import type { GraphMapScreenAccount } from '@/lib/types/graphMap';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { BUBBLE_FILL_ALPHA, BUBBLE_RINGS, BUBBLE_STROKE_ALPHA, BUBBLE_STROKE_PX } from '@/lib/v3/map/bubbles';
import { hueColorCss } from '@/lib/v3/map/colors';
import { HUE_COUNT, hueStyle } from '@/lib/v3/communities';
import { ME_MAP, ME_NETWORK, NETWORK_STYLE, SELECTION_STYLE, meLabelOffsetPx, nodeAlpha, nodeRadiusPx, type MeSpec } from '@/lib/v3/map/network';
import { ClusterParts } from './ClusterShowcase';
import { CloudParts } from './CloudShowcase';

/**
 * Vitrine de la carte des communautés (C1, C2) : les contrôles de la maquette (section Composants
 * 93:6851) dans tous leurs états, une bulle par couleur (rendu SVG des mêmes mesures que la
 * carte), l'échelle Réseau en SVG (le dessin retenu le 15/10 : poussière, mes relations,
 * traits, noms, « Vous »), « Vous » à l'échelle Carte, l'en-tête avec la date de mise à jour, les
 * états d'erreur ; le « @ » (C3) : les comptes de la liste entourés, et la sheet dans tous ses
 * états. Le canevas deck.gl lui-même ne se montre que sur /app/communaute (il lit la base).
 */

const noop = () => undefined;

/** La carte « Vous êtes ici » posée à plat, comme dans sa sheet (`v3-sheet` : la famille Publier / Signaler / Contacter). */
function MeCardPanel({ data }: { data: MeCardData }) {
  return (
    <div className="v3-sheet w-full max-w-[412px] rounded-t-sheet bg-surface p-8 shadow-sheet">
      <MeCardContent data={data} onClose={noop} onOpenCommunity={noop} onOpenSub={noop} onSeeRelations={noop} />
    </div>
  );
}

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/** La couleur d'une communauté : celle de sa teinte (catalogue, C6 ; ici celui des pages de travail). */
function useCommunityColor() {
  const communities = useCommunities();
  return (community: number) => hueColorCss(communities.hue(community));
}

/** Un morceau de carte : le fond uni de la page, comme derrière le canevas transparent. */
export function MapBackdrop({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx('relative w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page', className)}>
      {children}
    </div>
  );
}

/** Une bulle de la carte en SVG, aux mesures de bubbles.ts (la carte la dessine en deck.gl) ; sans anneaux depuis le 19/10. */
export function BubbleSample({ community, name, radius = 44 }: { community: number; name: string; radius?: number }) {
  const outer = radius * BUBBLE_RINGS[BUBBLE_RINGS.length - 1];
  const color = useCommunityColor()(community);
  return (
    <div className="relative flex shrink-0 items-center justify-center" style={{ width: outer * 2, height: outer * 2 }}>
      <svg aria-hidden="true" width={outer * 2} height={outer * 2} className="absolute inset-0">
        <circle
          cx={outer}
          cy={outer}
          r={radius - BUBBLE_STROKE_PX / 2}
          style={{ fill: color, stroke: color }}
          fillOpacity={BUBBLE_FILL_ALPHA}
          strokeOpacity={BUBBLE_STROKE_ALPHA}
          strokeWidth={BUBBLE_STROKE_PX}
        />
      </svg>
      <span className="relative font-display text-body leading-[normal] whitespace-nowrap" style={{ color }}>
        {name}
      </span>
    </div>
  );
}

function LiveDegreeSelector({ showCluster, clusterSoon = false, namedOnDesktop = false }: { showCluster: boolean; clusterSoon?: boolean; namedOnDesktop?: boolean }) {
  const t = useTranslations('v3Map');
  const [scale, setScale] = useState<MapScale>('map');
  const [soon, setSoon] = useState(false);
  return (
    <div className="flex flex-col items-end gap-2">
      <ActionDegreeSelector
        value={scale}
        onChange={(next) => (clusterSoon && next === 'cluster' ? setSoon(true) : setScale(next))}
        showCluster={showCluster}
        clusterSoon={clusterSoon}
        namedOnDesktop={namedOnDesktop}
      />
      {soon ? <MapNotice>{t('controls.soon')}</MapNotice> : null}
    </div>
  );
}

/** Une foule de comptes en trois nuages (déterministe), pour juger de la densité. */
const CROWD = Array.from({ length: 900 }, (_, k) => {
  const r = (seed: number) => {
    const v = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const cloud = [{ x: 110, y: 90, c: 0 }, { x: 250, y: 150, c: 6 }, { x: 90, y: 210, c: 2 }][k % 3];
  const angle = r(1) * Math.PI * 2;
  const dist = Math.sqrt(r(2)) * 95;
  return { x: cloud.x + Math.cos(angle) * dist * 1.2, y: cloud.y + Math.sin(angle) * dist * 0.8, c: r(3) < 0.85 ? cloud.c : 4, d: r(4) * 5 };
});
/** Mes relations dans la scène : une sur 30, une sur trois pas encore retrouvée. */
const SCENE_RELATIONS = CROWD.filter((_, k) => k % 30 === 0).map((n, i) => ({ ...n, found: i % 3 !== 2 }));
/** Deux noms posés dans la scène. */
const SCENE_NAMES = [{ x: 70, y: 52, text: 'LISN' }, { x: 230, y: 205, text: 'Cap Sciences' }];

const TEXT_STYLE = { fill: 'var(--color-text-on-bg)', stroke: 'var(--color-bg)', strokeWidth: 3, paintOrder: 'stroke' } as const;

/** « Vous » en SVG, aux mesures de la carte (network.ts : ME_MAP, ME_NETWORK), en pixels réels. */
function MeMark({ spec, x, y, label }: { spec: MeSpec; x: number; y: number; label: string }) {
  return (
    <g>
      {spec.haloPx > 0 ? <circle cx={x} cy={y} r={spec.haloPx} fill="var(--color-brand)" fillOpacity={spec.haloAlpha} /> : null}
      <circle cx={x} cy={y} r={spec.ringPx} fill="none" stroke="var(--color-brand)" strokeOpacity={spec.ringAlpha} strokeWidth={2.5} />
      <circle cx={x} cy={y} r={spec.discPx} fill="var(--color-brand)" stroke="var(--color-bg)" strokeWidth={spec.outlinePx} />
      <text x={x + meLabelOffsetPx(spec)} y={y + spec.labelPx * 0.35} fontSize={spec.labelPx} fontFamily="var(--font-display)" {...TEXT_STYLE}>
        {label}
      </text>
    </g>
  );
}

/**
 * L'échelle Réseau retenue (15/10), en SVG aux mesures de la carte (NETWORK_STYLE) et de
 * près : comptes en poussière, mes relations (disque cerclé si retrouvée, anneau gris sinon), traits
 * roses de « Vous » vers les relations retrouvées, noms, « Vous » en balise.
 */
function NetworkScene() {
  const t = useTranslations('v3Map');
  const communityColorCss = useCommunityColor();
  const s = NETWORK_STYLE;
  const me = { x: 175, y: 140 };
  return (
    <svg aria-hidden="true" width={360} height={280} viewBox="0 0 360 280" className="max-w-full">
      {CROWD.map((n, i) => (
        <circle key={i} cx={n.x} cy={n.y} r={nodeRadiusPx(n.d)} fill={communityColorCss(n.c)} fillOpacity={nodeAlpha(n.d)} />
      ))}
      {SCENE_RELATIONS.filter((r) => r.found).map((r, i) => (
        <line key={i} x1={me.x} y1={me.y} x2={r.x} y2={r.y} stroke="var(--color-brand)" strokeOpacity={s.lineAlpha} strokeWidth={s.lineWidthPx} />
      ))}
      {SCENE_RELATIONS.map((r, i) =>
        r.found ? (
          <circle key={i} cx={r.x} cy={r.y} r={s.relationRadiusPx} fill={communityColorCss(r.c)} stroke="var(--color-bg)" strokeWidth={s.relationOutlinePx} />
        ) : (
          <circle key={i} cx={r.x} cy={r.y} r={s.missingRadiusPx} fill="none" stroke="var(--color-map-relation-missing)" strokeWidth={s.missingStrokePx} />
        ),
      )}
      {SCENE_NAMES.map((n) => (
        <text key={n.text} x={n.x + 10} y={n.y + 5} fontSize={s.namePx} fontFamily="var(--font-display)" {...TEXT_STYLE}>
          {n.text}
        </text>
      ))}
      <MeMark spec={ME_NETWORK} x={me.x} y={me.y} label={t('me')} />
    </svg>
  );
}

/** Le « @ » (C3) : la même scène, les comptes de la liste entourés d'un anneau rose. */
function SelectionScene() {
  const communityColorCss = useCommunityColor();
  return (
    <svg aria-hidden="true" width={360} height={280} viewBox="0 0 360 280" className="max-w-full">
      {CROWD.map((n, i) => (
        <circle key={i} cx={n.x} cy={n.y} r={nodeRadiusPx(n.d)} fill={communityColorCss(n.c)} fillOpacity={nodeAlpha(n.d)} />
      ))}
      {SCENE_NAMES.map((n) => (
        <circle key={n.text} cx={n.x} cy={n.y} r={SELECTION_STYLE.radiusPx} fill="none" stroke="var(--color-brand)" strokeWidth={SELECTION_STYLE.strokePx} />
      ))}
      {SCENE_NAMES.map((n) => (
        <text key={n.text} x={n.x + 10} y={n.y + 5} fontSize={NETWORK_STYLE.namePx} fontFamily="var(--font-display)" {...TEXT_STYLE}>
          {n.text}
        </text>
      ))}
    </svg>
  );
}

export const SCREEN_ACCOUNTS: GraphMapScreenAccount[] = [
  ['CNRS', 'cnrs.fr', 'bluesky', 3],
  ['Le Monde', 'lemonde.fr', 'bluesky', 0],
  ['Marie Curie', 'marie@piaille.fr', 'mastodon', 6],
  ['Observatoire de Paris', 'obspm@astrodon.social', 'mastodon', 9],
  ['Inria', 'inria.fr', 'bluesky', 2],
].map(([name, handle, handleNetwork, community], i) => ({
  key: `i:0000000${i}-0000-0000-0000-000000000000`,
  identityId: `0000000${i}-0000-0000-0000-000000000000`,
  level: 'graph' as const,
  name: name as string,
  handle: handle as string,
  handleNetwork: handleNetwork as 'bluesky' | 'mastodon',
  avatarUrl: null,
  community: community as number,
  x: 0.5,
  y: 0.4,
  picked: i < 3 ? 'top' : 'random',
}));

/** Des personnes morales sans identité (181, 08/12) : clé `x:`, sans case (plus d'étiquette « Organisation » depuis le 17/12). */
export const ORGANISATION_SCREEN_ACCOUNTS: GraphMapScreenAccount[] = [
  ['Radio France', 'radiofrance.fr', 'bluesky', 0],
  ['Médiapart', 'mediapart@mastodon.social', 'mastodon', 6],
].map(([name, handle, handleNetwork, community], i) => ({
  key: `x:10000000${i}`,
  identityId: null,
  level: 'legal' as const,
  name: name as string,
  handle: handle as string,
  handleNetwork: handleNetwork as 'bluesky' | 'mastodon',
  avatarUrl: null,
  community: community as number,
  x: 0.5,
  y: 0.4,
  picked: 'top' as const,
}));

/** Le « @ » avec des organisations, dans le même tri que les autres (les plus gros degrés d'abord). */
export const MIXED_SCREEN_ACCOUNTS: GraphMapScreenAccount[] = [
  SCREEN_ACCOUNTS[0],
  ORGANISATION_SCREEN_ACCOUNTS[0],
  SCREEN_ACCOUNTS[1],
  SCREEN_ACCOUNTS[2],
  ORGANISATION_SCREEN_ACCOUNTS[1],
];

/** Une liste plus haute que le plafond de la sheet : la liste défile, l'en-tête et le pied restent. */
export const MANY_SCREEN_ACCOUNTS: GraphMapScreenAccount[] = [0, 1, 2, 3].flatMap((round) =>
  SCREEN_ACCOUNTS.map((account) => ({ ...account, key: `${account.key}-${round}`, identityId: `${account.identityId}-${round}` })),
);

/**
 * La sheet du « @ », hors BottomSheet : la liste sur fond blanc (panneau à la hauteur de sa
 * liste, plafonné ici à 560 px comme la vraie l'est à 80 % de l'écran ; pied toujours visible), les
 * autres états dans le panneau ordinaire des sheets (fond, marges de 32 px).
 */
export function SelectionPanel({ state }: { state: MapSelectionState }) {
  const accounts = state.status === 'ready' ? state.accounts : [];
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(mapScreenFollowableIds(accounts)));
  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div
      className={clsx(
        'w-full max-w-[412px] rounded-t-sheet shadow-sheet',
        mapSelectionIsList(state) ? 'flex max-h-[560px] flex-col overflow-hidden' : 'max-h-[560px] overflow-y-auto bg-surface p-8',
      )}
    >
      <MapSelectionContent
        state={state}
        selected={selected}
        onToggle={toggle}
        onToggleAll={() =>
          setSelected((previous) => {
            const followable = mapScreenFollowableIds(accounts);
            return followable.every((id) => previous.has(id)) ? new Set() : new Set(followable);
          })
        }
        onOpen={noop}
        onFollow={noop}
        onRetry={noop}
        onConnect={noop}
        onClose={noop}
        onCollapse={noop}
      />
    </div>
  );
}

/** « Vous » à l'échelle Carte (ME_MAP), sur des bulles de la taille de la beta. */
function MeOnBubbles() {
  const t = useTranslations('v3Map');
  const communityColorCss = useCommunityColor();
  const bubbles = [
    { x: 95, y: 70, r: 62, community: 1 },
    { x: 250, y: 60, r: 48, community: 4 },
    { x: 200, y: 185, r: 64, community: 0 },
    { x: 60, y: 200, r: 50, community: 7 },
  ];
  return (
    <svg aria-hidden="true" width={340} height={260} viewBox="0 0 340 260" className="max-w-full">
      {bubbles.map((b) => {
        const color = communityColorCss(b.community);
        return (
          <g key={b.community}>
            <circle cx={b.x} cy={b.y} r={b.r} fill={color} fillOpacity={BUBBLE_FILL_ALPHA} stroke={color} strokeOpacity={BUBBLE_STROKE_ALPHA} strokeWidth={BUBBLE_STROKE_PX} />
          </g>
        );
      })}
      <MeMark spec={ME_MAP} x={185} y={175} label={t('me')} />
    </svg>
  );
}

/** La vue Liste (C4) dans un cadre de téléphone : l'en-tête, la bascule, les cartes triées. */
export const LIST_CARDS: CommunityListCard[] = [
  { community: 6, rank: 1, size: 141_794, share: 51, post: COMMUNITY_POST, influencers: INFLUENCERS },
  { community: 5, rank: 2, size: 42_931, share: 20, post: null, influencers: INFLUENCERS.slice(0, 1) },
  { community: 0, rank: 3, size: 50_112, share: 0, post: null, influencers: [] },
  // Une communauté au-delà de dix (le catalogue des pages de travail en a dix-huit, C6, 079) : sa teinte 11.
  { community: 11, rank: null, size: 900, share: null, post: null, influencers: [] },
];

export function ListScene({ state, unsupported = false }: { state: CommunityCardsState; unsupported?: boolean }) {
  return (
    <MapBackdrop className="h-[720px]">
      {/* Pas de panneau de l'accueil dans la vitrine : sans ça, au-dessus de 1024px, la liste laisse
          456px à droite pour lui et ne montre plus rien dans le cadre de la démo. */}
      <CommunityList
        state={state}
        besidePanel={false}
        unsupported={unsupported}
        onSeeMap={unsupported ? undefined : noop}
        onSeeFeed={noop}
        onOpenInfluencer={noop}
        onRetry={noop}
      />
      <AppHeaderOverMap />
      {unsupported ? null : <ActionSwitchView view="list" onSwitch={noop} className="absolute top-[83px] right-6 z-20" />}
    </MapBackdrop>
  );
}

/**
 * La vue Liste desktop en mosaïque (DK10, L1 `157:8790`, L3 `159:8790`, T `159:9174`) dans un cadre de
 * la largeur de la zone de la carte : 480 px (1024 panneau ouvert), 896 px (1440 panneau ouvert),
 * 1352 px (1440 panneau replié). Un clic sur une tuile ouvre L3 (avec le mouvement), ✕ / Échap / un
 * clic à côté reviennent. Les sous-communautés : la route des disques, si la base répond.
 */
const MOSAIC_CARDS: CommunityListCard[] = Array.from({ length: 12 }, (_, index) => ({
  community: index,
  rank: index + 1,
  size: 312_412 - index * 24_000,
  share: Math.max(0, 34 - index * 3),
  post: index < 8 ? COMMUNITY_POST : null,
  influencers: INFLUENCERS,
}));

function MosaicScene({ width, initial = null }: { width: number; initial?: number | null }) {
  const [selected, setSelected] = useState<number | null>(initial);
  const mosaic: CommunityMosaicControls = {
    selected,
    onOpenTile: setSelected,
    onSwitch: setSelected,
    onBack: () => setSelected(null),
    onOpenSub: noop,
  };
  return (
    <div className="max-w-full overflow-x-auto">
      <div style={{ width }} className="relative h-[760px] overflow-hidden rounded-card border border-dashed border-strong bg-page">
        <CommunityList
          state={{ status: 'ready', cards: MOSAIC_CARDS, at: NOW }}
          besidePanel={false}
          onSeeMap={noop}
          onSeeFeed={setSelected}
          onOpenInfluencer={noop}
          onRetry={noop}
          mosaic={mosaic}
        />
      </div>
    </div>
  );
}

/**
 * Le texte posé sur la couleur d'une communauté (16/11) : sur chacune des dix-huit teintes, les
 * classes de l'étiquette pleine (`hueStyle(teinte).tag`, fond de la teinte et `--color-text-on-hue-N`)
 * telles que la fiche les pose — « Voir le feed → », le rang, l'initiale d'un compte. Le contraste de
 * chaque paire : `unit/v3/community-hue-contrast.test.ts`.
 */
function HueLabels() {
  const t = useTranslations('v3Community');
  return (
    <div className="flex flex-wrap gap-3">
      {Array.from({ length: HUE_COUNT }, (_, hue) => {
        const tag = hueStyle(hue).tag;
        return (
          <div key={hue} className="flex items-center gap-2 rounded-card bg-surface-raised p-2">
            <span className={clsx('flex h-10 items-center rounded-pill px-5 font-display text-body leading-[normal] whitespace-nowrap', tag)}>{t('seeFeed')}</span>
            <span className={clsx('rounded-[10px] px-2 py-1 font-body text-label leading-[normal] font-bold', tag)}>{t('rank', { rank: 1 })}</span>
            <span className={clsx('flex size-[30px] items-center justify-center rounded-pill font-body text-label leading-[normal] font-bold', tag)}>A</span>
            <span className="w-5 font-body text-micro leading-[normal] text-subtle">{hue}</span>
          </div>
        );
      })}
    </div>
  );
}

function LiveSwitchView() {
  const [view, setView] = useState<'map' | 'list'>('map');
  return <ActionSwitchView view={view} onSwitch={() => setView((value) => (value === 'map' ? 'list' : 'map'))} />;
}

export function MapParts() {
  const t = useTranslations('v3Map');
  const communities = useCommunities();
  const name = (community: number) => communities.name(community) ?? '';

  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo
        label="AppHeader sur la carte — fond de la page à 60 % et léger flou (12/11), « Version bêta », « (MÀJ du …) » = date du calcul du graphe"
        note="Maquette 93:9757 (dark seulement, en-tête transparent) ; affichée aussi en light. Une bulle passe sous l'en-tête : le texte reste lisible, la carte se devine. Caché à partir de 1024px (la date et « Version bêta » passent sur la carte). La date vient de graph.versions (migration 071)."
      >
        <MapBackdrop className="h-[120px]">
          <svg aria-hidden="true" width="412" height="120" className="absolute inset-0">
            <circle cx="150" cy="30" r="70" style={{ fill: 'var(--color-hue-2)', stroke: 'var(--color-hue-2)' }} fillOpacity={BUBBLE_FILL_ALPHA} strokeOpacity={BUBBLE_STROKE_ALPHA} strokeWidth={BUBBLE_STROKE_PX} />
            <text x="150" y="40" textAnchor="middle" className="font-display text-body" style={{ fill: 'var(--color-hue-2)' }}>Tech</text>
            <circle cx="330" cy="10" r="50" style={{ fill: 'var(--color-hue-7)', stroke: 'var(--color-hue-7)' }} fillOpacity={BUBBLE_FILL_ALPHA} strokeOpacity={BUBBLE_STROKE_ALPHA} strokeWidth={BUBBLE_STROKE_PX} />
          </svg>
          <AppHeaderOverMap updatedAt="2025-11-02T23:00:00.000Z" />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Bulles — une par communauté, le dessin de l'écran Cluster ; dix-huit communautés, toute la palette"
        note="Figma C — Vue clusters cluster 93:9902 / 93:14060 (bulle-recherche 93:9912) : disque à 22 %, trait à 60 %, deux anneaux à 7 % (1,25 et 1,5 fois le rayon), nom en Fragment Mono sur une ligne, qui peut dépasser de la bulle (14/10). Sur la carte : taille selon le nombre de comptes, bulles écartées tant qu'elles se recouvrent, tap = la fiche. Nom et teinte : le catalogue (C6) ; ici celui des pages de travail, dix-huit communautés, les teintes 0 à 17."
      >
        <MapBackdrop className="flex flex-wrap justify-center gap-x-10 gap-y-1 p-2">
          {communities.ids.map((community) => (
            <BubbleSample key={community} community={community} name={name(community)} />
          ))}
        </MapBackdrop>
      </Demo>

      <CloudParts />
      <ClusterParts />

      <Demo
        label="ActionDegreeSelector — Cluster grisé « bientôt » (cliquable) ; puis les trois échelles, puis deux"
        note="Figma 93:6984. Sur la carte : Cluster actif quand la version a des sous-communautés (C5, le 22/07) ; grisé « bientôt » sinon (le 03/11, ou leur route illisible) — un tap dit « Bientôt disponible ». Le bouton allumé suit le zoom."
      >
        <MapBackdrop className="flex justify-end gap-10 p-4">
          <LiveDegreeSelector showCluster clusterSoon />
          <LiveDegreeSelector showCluster />
          <LiveDegreeSelector showCluster={false} />
        </MapBackdrop>
      </Demo>

      <Demo
        label="ActionDegreeSelector — les trois états de la maquette"
        note="communities 93:6985, cluster 93:6994, reseau 93:7003."
      >
        <MapBackdrop className="flex justify-end gap-6 p-4">
          <ActionDegreeSelector value="map" onChange={noop} />
          <ActionDegreeSelector value="cluster" onChange={noop} />
          <ActionDegreeSelector value="network" onChange={noop} />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Desktop (DK6) — le sélecteur d’échelle avec le nom de chaque échelle ; « Sous-communautés » atténué « bientôt »"
        note="09/11 : le sélecteur d’avant (93:6984), avec le nom des échelles à côté de leur bouton — à partir de 1024 px seulement (sous le seuil, la bulle de l’échelle choisie seule, comme avant ; réduire la fenêtre pour la voir). Un clic sur un nom change d’échelle comme son bouton. Cliquable ici."
      >
        <MapBackdrop className="flex justify-end gap-10 p-4">
          <LiveDegreeSelector showCluster clusterSoon namedOnDesktop />
          <LiveDegreeSelector showCluster namedOnDesktop />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Desktop (DK6) — l’infobulle d’une bulle de sous-communauté : accueil et Recherche ; Relations ; part pas encore lue"
        note="Esquisse D7 139:9629. Au survol d’une bulle, à l’échelle Clusters : le nom et la taille tout de suite, « n % de votre réseau » dès que la part est lue (une lecture pour toutes les bulles, la route de la carte de Relations, 084). Sur Relations : « n % de vos relations », le chiffre de la modale (09/11). Chiffres fictifs."
      >
        <MapBackdrop className="flex flex-wrap items-start gap-6 p-4">
          <SubTooltip content={{ title: 'Football', lines: [t('subTooltip.accounts', { size: '412 k', count: 412_000 }), t('subTooltip.share', { percent: '18 %' })] }} />
          <SubTooltip content={{ title: 'Football', lines: [t('subTooltip.accounts', { size: '412 k', count: 412_000 }), t('relationsShare', { percent: '12 %' })] }} />
          <SubTooltip content={{ title: 'Football', lines: [t('subTooltip.accounts', { size: '412 k', count: 412_000 })] }} />
        </MapBackdrop>
      </Demo>

      <Demo
        label="map-options — vue Réseau (lasso + ⌖), autres échelles (⌖), ⌖ grisé"
        note="Figma 93:7013 / 93:7016, info 1:316. « @ » (btn-lasso, glyphe de la maquette, gardé par Flora le 15/10) : à l’échelle Réseau, les comptes suivables de l’écran (C3). ⌖ grisé : aucune relation dans le graphe. Le badge de ma communauté (Badge_Jeux 93:9893) est retiré (13/11). Le bouton « i » (info 1:316) n’est pas posé (15/10)."
      >
        <MapBackdrop className="flex items-end gap-8 p-4">
          <MapOptions lasso onLasso={noop} onLocalize={noop} />
          <MapOptions lasso={false} onLocalize={noop} />
          <div className="flex flex-col items-start gap-4">
            <MapOptions lasso={false} onLocalize={noop} localizeDisabled />
          </div>
        </MapBackdrop>
      </Demo>

      <Demo
        label="Messages posés sur la carte — Cluster « bientôt », membre sans position"
        note="Non dessinés : la pilule de l'échelle choisie. « Votre réseau n'est pas encore sur la carte » : aucune de mes relations dans le graphe (14/10), ⌖ grisé."
      >
        <MapBackdrop className="flex flex-col items-center gap-2 p-4">
          <MapNotice>{t('controls.soon')}</MapNotice>
          <MapNotice>{t('noPosition')}</MapNotice>
        </MapBackdrop>
      </Demo>

      <Demo
        label="Échelle Réseau — le dessin retenu (15/10), de près"
        note="Comptes en poussière (1,6 à 3,4 px, 30 à 55 %) ; mes relations : disque de 9 px cerclé du fond si retrouvée sur Bluesky / Mastodon, anneau gris de 8 px sinon ; de près (à partir de ≈ 11 fois la vue d’ensemble, en fondu), un trait rose (1,5 px, 40 %) de « Vous » vers chaque relation retrouvée à l’écran ; noms en Fragment Mono 16 px, couleur pleine et contour du fond, 60 au plus sans chevauchement ; « Vous » en balise. Remplace la maquette 93:11041, « fouillis » avec les vraies données."
      >
        <MapBackdrop className="p-2">
          <NetworkScene />
        </MapBackdrop>
      </Demo>

      <Demo
        label="« Vous » à l’échelle Carte — compact (15/10)"
        note="Disque de 14 px, anneau de 30 px, « Vous » en 16 px : les cercles de 112 et 262 px de la maquette couvraient plusieurs bulles. Il suit sa bulle, puis devient la balise de l’échelle Réseau en fondu avec les bulles."
      >
        <MapBackdrop>
          <MeOnBubbles />
        </MapBackdrop>
      </Demo>

      <Demo
        label="« Vous » touché (03/12, détaillée le 04/12) — la carte « Vous êtes ici » : sur mon compte X (sous-communauté, followers) ; posé d’après mes abonnements, liste coupée, followers pas encore lus ; aucun retrouvé"
        note="Non dessinée : la famille des sheets (SheetHeader, icône ⌖ de Localiser), par le bas sur mobile, au centre sur desktop. Ma communauté et, sur mon nœud X seulement, ma sous-communauté (leur fiche au tap) ; « Votre portabilité » : la jauge des retrouvés sur Bluesky ou Mastodon, ceux qui manquent ; « Où sont les comptes que vous suivez » : trois communautés et « Autres », barre à la couleur de la communauté, partie pleine = retrouvés ; « Où sont vos followers » : les trois plus grosses parts (046), lues à l’ouverture. Tout vient de ce que la carte a lu (map/me, map/relations). Ni nom ni photo. Pas sur la carte de Relations (desktop). Chiffres fictifs."
      >
        <MeCardPanel
          data={{
            community: 1,
            sub: '1.1',
            source: 'node',
            relations: 215,
            found: 176,
            truncated: false,
            following: { rows: [{ community: 1, count: 120, found: 98 }, { community: 2, count: 40, found: 31 }, { community: 3, count: 25, found: 22 }], others: { count: 30, found: 25 } },
            followers: [{ community: 1, share: 40 }, { community: 2, share: 22 }, { community: 5, share: 9 }],
          }}
        />
        <MeCardPanel
          data={{
            community: 2,
            sub: null,
            source: 'median',
            relations: 20000,
            found: 1234,
            truncated: true,
            following: { rows: [{ community: 2, count: 9000, found: 600 }, { community: 4, count: 6000, found: 400 }, { community: 0, count: 3000, found: 200 }], others: { count: 2000, found: 34 } },
            followers: null,
          }}
        />
        <MeCardPanel
          data={{
            community: 3,
            sub: null,
            source: 'median',
            relations: 3,
            found: 0,
            truncated: false,
            following: { rows: [{ community: 3, count: 2, found: 0 }, { community: 6, count: 1, found: 0 }], others: null },
            followers: [],
          }}
        />
      </Demo>

      <Demo
        label="Le « @ » (C3) — les comptes de la liste entourés sur la carte, tant que la sheet est ouverte"
        note="Non dessiné (15/10 : « ok » pour l’anneau). Anneau rose (--color-brand) de 12 px, trait de 2,5 px, au-dessus des comptes et de mes relations, sous les noms."
      >
        <MapBackdrop className="p-2">
          <SelectionScene />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Le « @ » (C3) — la sheet : liste (tous cochés ; ligne = carte de profil, case = cocher) ; un, trois, cinq comptes, puis plus de 100 suivables à l’écran"
        note="Non dessinée : la liste de la recherche (SearchAccountRow : pseudo, communauté, réseau, la ligne ouvre la carte de profil) avec une case à droite, « Tout sélectionner » et la barre « Suivre (n) » de Relations (15/10, après la beta), sur fond blanc dans les deux thèmes, comme la maquette Cluster_Sheet 93:11255 / 93:14529 (16/10). Sur la carte : à la hauteur de la liste, au plus 80 % de l’écran (16/10 ; ici 560 px), sans voile, ✕ pour fermer, en-tête et pied fixes, la liste défile au-delà. 100 comptes au plus : les 50 plus suivis de l’écran et 50 au hasard (15/10)."
      >
        <SelectionPanel state={{ status: 'ready', accounts: SCREEN_ACCOUNTS.slice(0, 1), total: 1 }} />
        <SelectionPanel state={{ status: 'ready', accounts: SCREEN_ACCOUNTS.slice(0, 3), total: 3 }} />
        <SelectionPanel state={{ status: 'ready', accounts: SCREEN_ACCOUNTS, total: SCREEN_ACCOUNTS.length }} />
        <SelectionPanel state={{ status: 'ready', accounts: MANY_SCREEN_ACCOUNTS, total: 340 }} />
      </Demo>

      <Demo
        label="Le « @ » — des organisations dans la liste (181, 08/12) : trois personnes et deux organisations ; puis des organisations seules"
        note="Non dessiné (proposition de la session, 08/12). Une personne morale sans identité : pas de case (l’étiquette « Organisation » retirée le 17/12) (elle ne se suit que depuis sa carte de profil), jamais dans « Tout sélectionner » ni « Suivre (n) » ; l’en-tête « 5 comptes, dont 2 organisations ». Organisations seules : ni « Tout sélectionner » ni barre « Suivre ». Un tap ouvre sa carte de profil (map_lasso_organisation_open)."
      >
        <SelectionPanel state={{ status: 'ready', accounts: MIXED_SCREEN_ACCOUNTS, total: MIXED_SCREEN_ACCOUNTS.length }} />
        <SelectionPanel state={{ status: 'ready', accounts: ORGANISATION_SCREEN_ACCOUNTS, total: ORGANISATION_SCREEN_ACCOUNTS.length }} />
      </Demo>

      <Demo
        label="Le « @ » (C3) — la sheet : lecture, personne à suivre, aucun réseau lié, quota du jour atteint"
        note="Aucun réseau lié : la route n’est pas appelée (le quota de 30 n’est pas entamé), « Connecter un réseau » → le choix du réseau, retour sur la carte. Quota : ERR_MAP_SCREEN_QUOTA (famille back), dans la sheet, avec l’accent rouge sur la carte."
      >
        <SelectionPanel state={{ status: 'loading' }} />
        <SelectionPanel state={{ status: 'ready', accounts: [], total: 0 }} />
        <SelectionPanel state={{ status: 'noNetwork' }} />
        <SelectionPanel state={{ status: 'error', code: 'ERR_MAP_SCREEN_QUOTA' }} />
      </Demo>

      <Demo
        label="Le « @ » — la sheet baissée par ⌄ : la barre en bas de la carte (un, douze comptes cochés)"
        note="Non dessinée (05/11 : « baisser la sheet MAIS conserver la sélection pour pouvoir observer »). ⌄ à côté de ✕ dans l’en-tête de la liste ; la barre, blanche comme la liste, au-dessus de la NavTab : « N comptes sélectionnés » et ⌃ rouvrent la liste, ✕ efface la sélection ; les comptes restent entourés, la carte se déplace et se zoome ; l’échelle et les boutons du bas remontent au-dessus d’elle."
      >
        <div className="flex w-full max-w-[412px] flex-col gap-4">
          <MapSelectionBar count={1} onExpand={noop} onClose={noop} />
          <MapSelectionBar count={12} onExpand={noop} onClose={noop} />
        </div>
      </Demo>

      <Demo
        label="ActionSwitchView — sur la carte (→ liste), sur la liste (→ carte) ; le premier est cliquable"
        note="Figma 93:6852 (State=Carte 93:6853, State=Liste 93:6856). Posé sous la loupe (C4)."
      >
        <MapBackdrop className="flex gap-6 p-4">
          <LiveSwitchView />
          <ActionSwitchView view="list" onSwitch={noop} />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Carte en erreur — route en échec (Réessayer)"
        note="Non dessinés : carte posée sur le fond galaxie, accent rouge de l'ErrorModal. Sans WebGL, l'écran montre la vue Liste (ci-dessous) ; ce panneau ne sert plus."
      >
        <MapBackdrop className="h-[420px]">
          <MapErrorPanel code="ERR_SRV_UNAVAILABLE" onRetry={noop} />
        </MapBackdrop>
      </Demo>

      <Demo
        label="Vue Liste (C4) — une carte par communauté, triée par part de mon réseau (« 1er »), « Voir sur la carte → », « Voir le feed → »"
        note="Figma 93:10157 / light 93:13181 : la carte de la fiche (CardCategorySheet) posée sur la page, liseré à la couleur de la communauté. Les cartes arrivent toutes ensemble (GET /api/communities/cards) ; la 4e : une communauté au-delà de dix (teinte 11), sans rang."
      >
        <ListScene state={{ status: 'ready', cards: LIST_CARDS, at: NOW }} />
      </Demo>

      <Demo
        label="Vue Liste (C4) — sans réseau dans le graphe : par taille, sans rang"
      >
        <ListScene state={{ status: 'ready', cards: LIST_CARDS.map((card) => ({ ...card, rank: null, share: null })), at: NOW }} />
      </Demo>

      <Demo
        label="Vue Liste (C4) — sans WebGL : la liste à la place de la carte, avec un bandeau, sans bascule ni « Voir sur la carte »"
        note="Non dessiné."
      >
        <ListScene state={{ status: 'ready', cards: LIST_CARDS, at: NOW }} unsupported />
      </Demo>

      <Demo label="Vue Liste (C4) — en lecture, en échec">
        <ListScene state={{ status: 'loading' }} />
        <ListScene state={{ status: 'error', code: 'ERR_SRV_UNAVAILABLE' }} />
      </Demo>

      <Demo
        label="Desktop, la vue Liste en mosaïque (DK10) — L1 à 1352 px (1440 panneau replié) : trois colonnes"
        note="Les tuiles ont l'aspect de la fiche du panneau (09/11), en mosaïque (16/11) : chaque tuile sous la précédente de sa colonne, la tuile i dans la colonne i mod N (les rangs de gauche à droite), sans blanc entre les lignes. Un clic sur une tuile : L3, avec le mouvement (View Transitions)."
      >
        <MosaicScene width={1352} />
      </Demo>
      <Demo label="Desktop, mosaïque (DK10) — L1 à 1836 px (1920 panneau replié) : quatre colonnes">
        <MosaicScene width={1836} />
      </Demo>
      <Demo label="Desktop, mosaïque (DK10) — L1 à 896 px (1440 panneau ouvert) : deux colonnes">
        <MosaicScene width={896} />
      </Demo>
      <Demo label="Desktop, mosaïque (DK10) — L1 à 480 px (1024 panneau ouvert) : une colonne" note="Non dessiné (choix de la session).">
        <MosaicScene width={480} />
      </Demo>
      <Demo label="Desktop, mosaïque (DK10) — L3 à 896 px : la fiche au centre, la bande à gauche, la choisie cerclée de rose" note="Esquisse L3 159:8790 (le feed est dans le panneau, absent ici).">
        <MosaicScene width={896} initial={0} />
      </Demo>
      <Demo label="Desktop, mosaïque (DK10) — L3 à 480 px : la bande réduite aux pastilles" note="Non dessiné (choix de la session) : le nom au survol.">
        <MosaicScene width={480} initial={2} />
      </Demo>
      <Demo
        label="Le texte sur la couleur d’une communauté (16/11) — l’étiquette pleine sur chacune des dix-huit teintes"
        note="« Voir le feed → », le rang, l’initiale : fond de la teinte, texte --color-text-on-hue-N (blanc ou bleu nuit selon la teinte ; avant le 16/11, « Voir le feed → » était en bleu nuit partout). Contraste ≥ 4,5:1 vérifié par un test, en light et en dark."
      >
        <HueLabels />
      </Demo>
    </div>
  );
}
