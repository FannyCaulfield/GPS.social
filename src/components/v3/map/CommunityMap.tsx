'use client';

import clsx from 'clsx';
import dynamic from 'next/dynamic';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { useHomeFeedLink, useHomePanel } from '@/components/v3/HomePanelState';
import { useHoveredSub, useSetHoveredSub } from '@/components/v3/HoveredSub';
import { useRelationsMap } from '@/components/v3/RelationsMapState';
import { useSearchMapLink } from '@/components/v3/search/SearchMapLink';
import { useDesktopMapRightInset, useIsDesktop } from '@/hooks/useIsDesktop';
import { DESKTOP_RAIL_WIDTH, homePanelCompact } from '@/lib/v3/desktop';
import { AccountCardSheets, useAccountCard, type AccountCardLinked, type AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard';
import { useProvideMapLocalize } from '@/hooks/useMapActions';
import { useReportMapReady } from '@/hooks/useMapReady';
import { useReadyTime } from '@/hooks/useReadyTime';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { usePathname, useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import type {
  GraphMapAccountResponse,
  GraphMapBaseResponse,
  GraphMapClustersResponse,
  GraphMapCommunitiesResponse,
  GraphMapCommunity,
  GraphMapMeResponse,
  GraphMapName,
  GraphMapNamesResponse,
  GraphMapRelationPointsResponse,
  GraphMapRelationsResponse,
  GraphMapRelationTabPointsResponse,
  GraphMapScreenAccount,
  GraphMapScreenResponse,
  GraphVersion,
} from '@/lib/types/graphMap';
import { MAP_CLUSTERS_REVISION, MAP_COMMUNITIES_REVISION, MAP_NODES_REVISION } from '@/lib/types/graphMap';
import type { CommunityCardsResponse } from '@/lib/types/community';
import { apiRequest } from '@/lib/v3/apiRequest';
import { markAppReturn } from '@/lib/v3/appReturn';
import { mapAccountFrom, mapAccountUrl } from '@/lib/v3/mapAccount';
import { clustersInMapSpace, type MapCluster } from '@/lib/v3/map/clusters';
import { MAP_TO_NETWORK_END, type MapLevel } from '@/lib/v3/map/lod';
import { MAP_TEXT_SCALE_DESKTOP, parseRelations, type GraphWindow, type MapRelation } from '@/lib/v3/map/network';
import { autoMapStretch, communitiesInMapSpace, mapStretchFrom, rememberedMapViewMode, rememberMapViewMode, toMapSpace } from '@/lib/v3/map/view';
import { relationsModalKey, relationsPointsUrl, relationsSharesUrl, relationsTabPointsUrl, splitRelationPoints, type RelationsMapTab } from '@/lib/v3/relationsMap';
import { V3_APP_FEED_PATH, V3_APP_NETWORK_PATH, V3_COMMUNITY_PARAM, V3_NETWORK_PATH, V3_PUBLIC_MAP_PATH, V3_SUB_COMMUNITY_PARAM } from '@/lib/v3/routes';
import { setUmamiScreenData, trackUmami as trackUmamiEvent, type UmamiEvent, type UmamiEventData } from '@/lib/v3/umami';
import { DISCOVER_API, discoverListCard, discoverMapEvent, sortBySize } from '@/lib/v3/discover';
import type { DiscoverCardsResponse } from '@/lib/types/discover';
import { useTabTime } from '@/hooks/useScreenVisit';
import { noteCommunitySheetOrigin } from '@/components/v3/community/CommunitySheet';
import { useV3Theme } from '@/components/v3/ThemeRoot';
import type { CameraRequest, MapAccountMark, MapFeedLink, MapMe, MapRelationPoints, MapSearch } from './MapCanvas';
import { CommunityList, type CommunityCardsState, type CommunityMosaicControls } from './CommunityList';
import { ActionDegreeSelector, ActionSwitchView, CommunityPill, FeedFollowControl, MapNotice, MapOptions, type MapScale } from './MapControls';
import { MapErrorPanel } from './MapErrorPanel';
import { RelationsMapModal, type RelationsModalCounts } from './RelationsMapModal';
import { MapSelectionBar, MapSelectionPanel, MapSelectionSheet, mapScreenFollowableIds, type MapSelectionState } from './MapSelectionSheet';
import { MeCardSheet, type MeCardCommunityFrom, type MeCardData } from './MeCardSheet';
import { useInvite } from '@/components/v3/invite/InviteProvider';
import { meCardFollowers, meCardFollowing } from '@/lib/v3/map/meCard';
import { useClusterShapes } from './useClusterShapes';
import { TIP_LIST_VIEW_EVENT } from '@/lib/v3/tips';
import { useMapSettings } from './MapSettingsProvider';
import { useMapExpert } from '@/hooks/useMapExpert';
import { degreeQuery as degreeQueryOf, mapFrameOf, nodeSizesOf } from '@/lib/v3/map/mapSettings';
import type { MapFrame } from '@/lib/v3/map/frame';

/** deck.gl ne tourne que dans le navigateur : import dynamique, sans SSR. */
const MapCanvas = dynamic(() => import('./MapCanvas').then((module) => module.MapCanvas), { ssr: false });

type MapState =
  | { status: 'loading' }
  | { status: 'ready'; communities: GraphMapCommunity[] }
  | { status: 'error'; code: ErrorCode }
  | { status: 'unsupported' };

/** Une demande de caméra, avant son jeton. */
type CameraAsk =
  | { kind: 'community'; community: number; show?: boolean }
  | { kind: 'point'; target: [number, number]; aboveFit: number }
  | { kind: 'level'; level: MapLevel }
  | { kind: 'cluster'; key: string; show?: boolean };

/** C5 : les sous-communautés, lues une fois la carte prête ; null : pas encore, ou illisibles. */
type ClustersState = { clusters: MapCluster[] } | null;

/** Ma position : en cours de lecture, lue (position ou null), ou illisible. */
/** `source` et `truncated` : ce que dit la carte « Vous êtes ici » (03/12), à côté de ce que dessine la carte. */
type MeState =
  | { status: 'loading' }
  | { status: 'ready'; me: MapMe; source: 'node' | 'median' | null; truncated: boolean; sub: string | null }
  | { status: 'error' };

/**
 * ⌖ et « Découvrir ma position » : l'échelle Réseau, un peu après la fin du fondu (3,2 en C2 ;
 * 4 depuis C5, le fondu vers Réseau ayant reculé de 0,8 : MAP_TO_NETWORK_END + 0,6).
 */
const LOCALIZE_ABOVE_FIT = MAP_TO_NETWORK_END + 0.6;
/** « Bientôt disponible » : le temps de le lire. */
const SOON_MS = 2500;
/**
 * La colonne de l'app (412px, centrée) par-dessus le canevas, qui prend toute la largeur d'un écran
 * large (19/10) : les contrôles y gardent leur place de la maquette. Elle ne prend pas les
 * gestes (chaque contrôle les reprend, `pointer-events-auto`).
 * Desktop (DK1) : la partie visible de la carte, à gauche du panneau de l'accueil (440px + 16px de
 * marge, `DESKTOP_MAP_RIGHT_INSET`) ; les contrôles s'y placent comme l'esquisse D2 v2 (20px des
 * bords, la bascule carte / liste en haut à droite, la date en haut à gauche).
 */
const MAP_COLUMN = 'pointer-events-none absolute inset-0 mx-auto max-w-[412px] desktop:mx-0 desktop:max-w-none';
/** Desktop : la place du panneau déplié (`DESKTOP_MAP_RIGHT_INSET`, `_WIDE` à partir de 1600px) ; replié, toute la largeur. */
const MAP_COLUMN_BESIDE_PANEL = 'desktop:mr-[456px] wide:mr-[516px]';
/** Le sélecteur d'échelle sous le panneau court : 20px du bord de l'écran, la colonne s'arrêtant 456px avant. */
const MAP_SCALE_UNDER_PANEL = 'desktop:right-[-436px] wide:right-[-496px]';

/** Une fenêtre du graphe dans l'URL du « @ » : six décimales, sans exposant (filtres d'URL). */
function screenUrl(versionId: number, window: GraphWindow): string {
  const n = (value: number) => Math.min(1.5, Math.max(-0.5, value)).toFixed(6);
  return `/api/graph/v3/map/screen?v=${versionId}&x0=${n(window.minX)}&x1=${n(window.maxX)}&y0=${n(window.minY)}&y1=${n(window.maxY)}`;
}

/** WebGL 2 disponible ? (deck.gl 9 n'a pas de repli WebGL 1.) */
function supportsWebGL2(): boolean {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
}

/**
 * Les événements de la carte. Sur `/discover` (la carte sans compte, mode `public` — seule carte de la
 * page), ceux qui ont un sens sans session partent sous le nom de la page (`discover_*`, 16/11) ; les
 * autres ne partent pas. Lu dans l'adresse au moment de l'envoi : la page publique ne monte pas d'autre carte,
 * l'app ne monte jamais la carte publique.
 */
const PUBLIC_MAP_PATH = new RegExp(`^/[a-z]{2,3}${V3_PUBLIC_MAP_PATH}(/|$)`);
function trackUmami(event: UmamiEvent, data?: UmamiEventData) {
  if (typeof window !== 'undefined' && PUBLIC_MAP_PATH.test(window.location.pathname)) {
    const named = discoverMapEvent(event);
    if (named) trackUmamiEvent(named, data);
    return;
  }
  trackUmamiEvent(event, data);
}

/** `map_expert_view` (Fanny, 18/12) : une fois par visite, la première carte dessinée en mode expert. */
let expertViewSent = false;

/** `/discover` : ce que la page fait d'un tap sur une bulle (sa fiche publique, tenue par la page). */
export type DiscoverMapControls = {
  onOpen: (community: number, sub: string | null) => void;
  /** Un nom ou la balise d'une personne morale : la carte de profil sans compte (16/11). */
  onOpenProfile: (name: GraphMapName) => void;
  /**
   * Change quand la page demande de MONTRER la communauté ou la sous-communauté ouverte (`openCommunity`,
   * `openSub`) même si c'est déjà elle : un résultat de la recherche, l'étiquette d'une carte de profil
   * (16/11) — la carte la montre à son échelle, en dézoomant depuis l'échelle Réseau.
   */
  showToken?: number;
  /** La vue Liste montrée ou retirée (24/11) : la page cache sa carte de chiffres et son champ de recherche sur la liste. */
  onListChange?: (list: boolean) => void;
};

/** « Suivre la lecture » (DK4) : retenu pour la visite, en mémoire seulement (un rechargement le rallume). */
let rememberedFollowFeed = true;

/**
 * La carte des communautés v3 — sur `/app` (sous l'overlay de position) et sur `/app/communaute`.
 * Remplit son conteneur, sur le fond uni de la page (canevas transparent).
 *
 * Échelle Carte (C1) :
 * - les communautés viennent de GET /api/graph/v3/communities?v=<version> (la version est donnée
 *   par la page) : toutes, quel que soit leur nombre ; nom et teinte du catalogue de la version
 *   (C6, `useCommunities`) ; centroïdes passés dans l'espace de la carte (tourné, view.ts) ;
 * - tap sur une bulle → `?community=<id>` sur la page courante (la page ouvre la fiche), la caméra
 *   glisse vers la bulle sans changer de zoom, `map_community_open` ; fermer la fiche ne bouge
 *   rien ; une communauté ouverte par l'URL est centrée au chargement ;
 * - la carte ne se recharge pas quand l'URL change : elle ne dépend que du numéro de version ;
 * - prête (useMapReady) au premier rendu deck.gl, ou dès qu'elle a fini en erreur ;
 * - WebGL 2 absent ou contexte perdu : la vue Liste prend la place, avec un bandeau (C4).
 *
 * Échelle Réseau (C2), lue une fois la carte affichée, sans la bloquer :
 * - le fond (GET /api/graph/v3/map/base), les noms (…/names) et ma position (…/me) ; les tuiles
 *   sont lues par le canevas ; un fond ou des noms illisibles laissent la carte sans eux ;
 * - le sélecteur (Carte · Cluster grisé « bientôt » · Réseau) suit le zoom et change d'échelle ;
 *   `map_level_<échelle> {source}` ;
 * - ⌖ Localiser et « Découvrir ma position » (overlay) : l'échelle Réseau sur ma position,
 *   `map_localize_click` (⌖) et `map_discover_position_click` (overlay) ; sans position (aucune relation dans le graphe, 14/10) : ⌖ grisé et
 *   « Votre réseau n'est pas encore sur la carte » ; le badge de ma communauté près de ⌖ ;
 * - tap sur un nom → la carte de profil (useAccountCard, quota existant) ; pas de bouton « i »
 *   (retiré le 15/10 : la carte ne montre qu'un type de point par compte).
 *
 * Le « @ » (C3, 15/10), à l'échelle Réseau : pas de tracé — ce qui est à l'écran. La
 * fenêtre (coordonnées du graphe) part à GET /api/graph/v3/map/screen (30 par jour) ; la sheet
 * liste jusqu'à 100 personnes suivables, toutes cochées, la carte de profil au tap d'une ligne ;
 * les comptes de la liste sont entourés sur la carte tant que la sheet est ouverte ; « Suivre
 * (n) » → le job de follow (`mapAccounts`), `map_lasso_follow_all_click` ou `map_lasso_follow_some_click` `{contacts, total}`, puis la sheet du
 * job (useAccountCard). Sans Bluesky ni Mastodon lié : « Connecter un réseau » (retour
 * `community`), sans appel.
 *
 * Umami, le reste (30/10) : le « @ » (`map_lasso_*`), carte et liste illisibles, ce que
 * l'on regarde (`viewing`, joint à tout événement de la page), le temps sur la carte et sur la
 * liste ; liste complète dans la règle `v3-umami`.
 *
 * La vue Liste (C4) : `ActionSwitchView` sous la loupe bascule entre la carte et la liste — soit
 * l'une, soit l'autre (15/10 : la carte n'est pas gardée sous la liste ; elle repart de la
 * vue d'ensemble) ; `map_view_<vue>_click`. Les cartes viennent de GET /api/communities/cards,
 * lue une fois en arrière-plan dès que la carte est dessinée (au chargement sans WebGL) : la
 * liste s'ouvre déjà remplie. « Voir sur la carte → » d'une carte : la carte, qui glisse vers la
 * bulle, sans ouvrir la fiche (15/10).
 *
 * L'échelle Clusters (C5, 19/10) : les sous-communautés (GET /api/graph/v3/map/clusters, lue avec
 * le fond) sortent de la bulle de leur communauté en zoomant, à sa couleur (le bruit ne se dessine
 * qu'à l'échelle Réseau, 19/10) ; noms du catalogue (une sous-communauté sans nom : sa bulle
 * seule) ; la communauté du centre de l'écran en pilule, en haut à gauche (19/10). Tap → `?community=<C>&sub=<C.k>` (la fiche de la sous-communauté). Le bouton
 * Cluster s'active quand la version a des sous-communautés (« bientôt » sinon).
 *
 * Un compte (`?account=<clé>`, 04/11 : « Voir sur la carte → » d'une carte de profil) : sa position
 * lue par GET /api/graph/v3/map/account (la route seule décide qui a une place, 118) une fois la
 * carte prête ; l'échelle Réseau centrée sur lui, une balise (le dessin de « Vous », à la couleur
 * de sa communauté) et son nom, `map_account_focus`. La balise reste jusqu'à ce qu'on quitte la page
 * (04/11), gestes et fiches compris ; un tap rouvre sa carte de profil,
 * `map_account_marker_open`. Une version changée entre-temps, un compte sans position : la vue
 * d'ensemble, sans erreur, `map_account_missing`.
 */
function CommunityMapView({
  version,
  mode = 'home',
  basePath,
  openCommunity: openCommunityFromPage,
  openSub: openSubFromPage,
  focusSub = null,
  focusAccount = null,
  linked,
  reconnect,
  mapStretch = 1,
  stretchInset = DESKTOP_RAIL_WIDTH,
  scaleSlot,
  showOpened = false,
  discover,
  expertStored,
}: {
  /** Version en cours du graphe ; null : illisible (071 pas appliquée, base injoignable). */
  version: GraphVersion | null;
  /**
   * Desktop, DK5 : la page dont la carte du layout est le fond — l'accueil (`home` : la communauté
   * choisie, le feed, le « @ », la vue Liste), Relations (`relations` : la part de mes relations par
   * bulle, la modale « Vos relations dans <nom> » et ses points), la Recherche (`search`, DK7 : les
   * balises des comptes trouvés, les anneaux des communautés trouvées, la ligne survolée), sinon la
   * carte seule (`plain`). Mobile : toujours `home` (la carte de la page, inchangée).
   */
  mode?: 'home' | 'relations' | 'search' | 'plain' | 'public';
  /** Chemin de la page qui porte la carte (V3_APP_PATH ou V3_APP_COMMUNITY_PATH). */
  basePath: string;
  /** Communauté ouverte par l'URL (`?community=`), recentrée au chargement. */
  openCommunity: number | null;
  /** Sous-communauté ouverte par l'URL (`&sub=`, C5), centrée au chargement (à l'échelle Clusters). */
  openSub: string | null;
  /**
   * Sous-communauté sur laquelle cadrer, sans fiche (`?focus=`, 03/11 : « Voir sur la carte → »
   * d'une carte de profil), comme `openSub`.
   */
  focusSub?: string | null;
  /** Compte sur lequel centrer la carte, avec sa balise (`?account=`, 04/11). */
  focusAccount?: string | null;
  /** Réseaux liés et cibles de reconnexion : la carte de profil d'un nom tapé. */
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  /**
   * `auto` : la carte du layout desktop (`DesktopMapStage`, `/discover` sur desktop) ; 1 : mobile. La disposition
   * réglée dans `/admin` (`mapFrameOf`) en tire la rotation et l'étirement — aujourd'hui, sur desktop, le facteur
   * qui fait remplir la largeur de l'écran au graphe (`autoMapStretch`), calculé une fois, à l'arrivée des
   * communautés, `?etirement=` l'emportant (pour comparer sur la beta). Toutes les positions reçues passent par
   * `graphToMap`.
   */
  mapStretch?: number | 'auto';
  /** `auto` : ce que la carte ne couvre pas à gauche de l'écran (la barre latérale ; le panneau de `/discover`). */
  stretchInset?: number;
  /**
   * `/discover`, mobile (22/12) : où poser le sélecteur d'échelle — dans le bloc du bas de la page, au-dessus de
   * « Calculer ma position → », dont la hauteur change avec la largeur de l'écran (le bouton et les liens passent à la
   * ligne). `null` : pas encore là, rien. Absent : le sélecteur est dans la carte.
   */
  scaleSlot?: HTMLElement | null;
  /**
   * Mobile (17/11) : la communauté ou la sous-communauté de l'adresse a été choisie ailleurs (une
   * carte de la Recherche, `&from=search`) — la carte la montre à son échelle, comme sur desktop, au lieu
   * de glisser au même zoom (le tap sur une bulle).
   */
  showOpened?: boolean;
  /**
   * `/discover` (mode `public`, 16/11 ; `docs/etat/ETAT_discover.md`) : la carte sans compte — les noms
   * par la route publique, ni « Vous », ni ⌖, ni « @ », ni carte de profil (un nom n'ouvre rien), la vue
   * Liste publique (triée par taille, sans feed), la position d'une personne morale par la route publique ;
   * un tap sur une bulle ouvre la fiche publique tenue par la page (`onOpen`). Aucune route connectée n'est
   * appelée. Le panneau desktop de l'app n'existe pas : la logique est celle du mobile, à toute largeur.
   */
  discover?: DiscoverMapControls;
  /** Le mode expert lu sur l'appareil (par `CommunityMap`, avant le montage : il décide de l'étirement). */
  expertStored: boolean | null;
}) {
  const isPublic = mode === 'public';
  const discoverRef = useRef(discover);
  discoverRef.current = discover;
  const t = useTranslations('v3Map');
  // `/admin` › Réglages › La carte (17/12 : la taille selon le degré, les comptes dès les sous-communautés ;
  // 21/12 : la disposition, rotation et étirement ; l'app et `/discover`).
  const mapSettings = useMapSettings();
  // La disposition de cette carte (mapSettings.ts, `mapFrameOf`) : tournée ou droite, l'étirement. `auto` = la
  // carte du layout desktop (et `/discover` sur desktop). Lue une fois : un changement obligerait à reconvertir
  // toutes les positions déjà reçues (le mode expert remonte la carte, `CommunityMap`).
  const [frameSpec] = useState(() =>
    mapFrameOf(mapSettings, { desktop: mapStretch === 'auto', expert: expertStored === true && mode !== 'public' }),
  );
  const turned = frameSpec.turned;
  // null : `auto`, pas encore calculé (il attend les communautés).
  const [stretch, setStretch] = useState<number | null>(() => {
    // Mode expert (Fanny, 18/12 : « l'aspect réel du graphe, sans le côté élargi ») : 1 (`mapFrameOf`).
    if (frameSpec.stretch !== 'auto') return frameSpec.stretch;
    if (typeof window === 'undefined') return null;
    // La disposition d'aujourd'hui sur desktop : `?etirement=` l'emporte (pour comparer sur la beta).
    const fromAddress = mapStretchFrom(window.location.search, Number.NaN);
    return Number.isFinite(fromAddress) ? fromAddress : null;
  });
  const stretchRef = useRef(stretch);
  stretchRef.current = stretch;
  const frame = useMemo<MapFrame>(() => ({ stretch: stretch ?? 1, turned }), [stretch, turned]);
  const graphToMap = useCallback((x: number, y: number) => toMapSpace(x, y, frame), [frame]);
  const catalog = useCommunities();
  // Inviter son réseau (10/12) : null hors de `/app` (`/discover`) — pas de « Partager ma position ».
  const invite = useInvite();
  const router = useRouter();
  const { theme } = useV3Theme();
  const reducedMotion = usePrefersReducedMotion();
  // Desktop (DK1) : le panneau de l'accueil couvre la droite du canevas ; la carte vise le centre de
  // ce qui reste visible (MapCanvas, `rightInset`).
  // `/discover` : ni le panneau de l'accueil ni la barre latérale de l'app — la logique du mobile, à toute
  // largeur ; sur desktop, la carte laisse seulement la place du panneau de la page, à droite comme dans
  // l'app (16/11), toujours déplié.
  const isDesktopScreen = useIsDesktop();
  const isDesktop = isDesktopScreen && !isPublic;
  // La place du panneau : 456px, 516px à partir de 1600px (20/11, le panneau élargi).
  const panelRightInset = useDesktopMapRightInset();
  // Le panneau replié (chevron) : la carte reprend toute la largeur.
  const home = useHomePanel();
  const panelCollapsed = isPublic ? false : home.collapsed;
  // DK5 : sur desktop, la carte du layout sert aussi Relations et la Recherche ; l'accueil seul a sa
  // communauté choisie, son feed, son « @ » et sa vue Liste.
  const onHome = !isDesktop || mode === 'home';
  const onRelations = isDesktop && mode === 'relations';
  // Le mode expert (Réglages, sur l'appareil) : ni sur `/discover`, ni sur la carte de Relations (ses bulles
  // portent la part de mes relations).
  const degreeQuery = degreeQueryOf(mapSettings);
  const nodeSizes = useMemo(
    () => nodeSizesOf({ minPx: mapSettings.minPx, maxPx: mapSettings.maxPx }),
    [mapSettings.minPx, mapSettings.maxPx],
  );
  const expert = expertStored === true && !isPublic && !onRelations;
  const onSearch = isDesktop && mode === 'search';
  const relationsMap = useRelationsMap();
  const pathname = usePathname();
  // Desktop (DK2) : la communauté choisie de l'accueil (bulle allumée, fiche et feed dans le panneau),
  // changée au clic sans attendre la page ; sur mobile, celle de l'adresse, qui ouvre la fiche.
  const openCommunity = isDesktop ? (onHome ? (home.selection?.community ?? null) : null) : openCommunityFromPage;
  const openSub = isDesktop ? (onHome ? (home.selection?.sub ?? null) : null) : openSubFromPage;
  const select = home.select;
  const mapColumn = clsx(MAP_COLUMN, !panelCollapsed && MAP_COLUMN_BESIDE_PANEL);
  // Le panneau court (la fiche seule, 09/11) : le sélecteur d'échelle passe dessous, dans le coin
  // de l'écran (le panneau s'arrête au-dessus de lui).
  const panelCompact =
    isDesktop && mode === 'home' && !panelCollapsed &&
    homePanelCompact({ selection: home.selection, feedOpen: home.feedOpen, listShown: home.listShown, profileOpen: home.profile !== null, covered: home.covered });
  const markReady = useReportMapReady();
  const [state, setState] = useState<MapState>({ status: 'loading' });
  const [reads, setReads] = useState(0);

  const versionId = version?.id ?? null;

  useEffect(() => {
    if (!supportsWebGL2()) {
      setState({ status: 'unsupported' });
      return;
    }
    if (versionId === null) {
      setState({ status: 'error', code: 'ERR_SRV_UNAVAILABLE' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    void apiRequest<GraphMapCommunitiesResponse>(`/api/graph/v3/communities?v=${versionId}&r=${MAP_COMMUNITIES_REVISION}`).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setState({ status: 'error', code: result.code });
        return;
      }
      const raw = result.data.communities ?? [];
      // `auto` : la partie visible au premier affichage — l'écran moins la barre latérale (le panneau
      // est replié à l'arrivée) ; une seule lecture, pas de suivi du redimensionnement.
      const factor = stretchRef.current ?? autoMapStretch(raw, window.innerWidth - stretchInset, window.innerHeight);
      setStretch(factor);
      setState({ status: 'ready', communities: communitiesInMapSpace(raw, { stretch: factor, turned }) });
    });
    return () => {
      cancelled = true;
    };
  }, [versionId, reads, stretchInset, turned]);

  // Une carte qui a fini en erreur est « prête » pour l'overlay : il n'attend pas ce qui ne viendra pas.
  useEffect(() => {
    if (state.status === 'error' || state.status === 'unsupported') markReady();
  }, [state.status, markReady]);

  const communities = state.status === 'ready' ? state.communities : null;
  const ready = communities !== null;

  // ── Échelle Réseau : fond, noms, ma position — lus une fois la carte prête ──
  const [clusterData, setClusterData] = useState<ClustersState>(null);
  // Essai des flaques à l'échelle Clusters, seulement avec `?forme=flaques` (21/10).
  const clusterShapes = useClusterShapes(versionId, ready);
  const [baseNodes, setBaseNodes] = useState<number[] | null>(null);
  const [names, setNames] = useState<GraphMapName[] | null>(null);
  const [namesStatus, setNamesStatus] = useState('…');
  const [meState, setMeState] = useState<MeState>({ status: 'loading' });
  useEffect(() => {
    if (!ready || versionId === null) return;
    let cancelled = false;
    void apiRequest<GraphMapClustersResponse>(`/api/graph/v3/map/clusters?v=${versionId}&r=${MAP_CLUSTERS_REVISION}`).then((result) => {
      // Illisibles : pas d'échelle Clusters (le bouton reste « bientôt »), le reste de la carte s'affiche.
      if (cancelled) return;
      if (!result.ok) {
        console.warn('[CommunityMap] sous-communautés illisibles :', result.code);
        setClusterData({ clusters: [] });
        return;
      }
      setClusterData({ clusters: clustersInMapSpace(result.data.clusters ?? [], undefined, frame) });
    });
    void apiRequest<GraphMapBaseResponse>(`/api/graph/v3/map/base?v=${versionId}&r=${MAP_NODES_REVISION}${degreeQuery}`).then((result) => {
      // Fond illisible : les tuiles suffisent (une carte vide au loin, pleine de près).
      if (!cancelled) setBaseNodes(result.ok ? result.data.nodes ?? [] : []);
    });
    void apiRequest<GraphMapNamesResponse>(isPublic ? DISCOVER_API.names(versionId) : `/api/graph/v3/map/names?v=${versionId}`).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setNames(result.data.names ?? []);
        return;
      }
      // Sans noms, la carte reste lisible ; le code va au journal et au compteur `?perf=1`.
      setNamesStatus(result.code);
      console.warn('[CommunityMap] noms de la carte illisibles :', result.code);
    });
    // `/discover` : pas de « Vous » sans session (aucun appel à map/me).
    if (!isPublic) void apiRequest<GraphMapMeResponse>(`/api/graph/v3/map/me?v=${versionId}`).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setMeState({ status: 'error' });
        return;
      }
      const position = result.data.position;
      setMeState({
        status: 'ready',
        me: {
          position: position ? graphToMap(position.x, position.y) : null,
          community: position?.community ?? null,
          relations: parseRelations(result.data.relations ?? [], graphToMap),
        },
        source: position?.source ?? null,
        truncated: Boolean(result.data.truncated),
        sub: result.data.sub ?? null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [ready, versionId, frame, graphToMap, isPublic, degreeQuery]);
  const me = meState.status === 'ready' ? meState.me : null;
  const hasPosition = Boolean(me?.position);

  // Nom et teinte : le catalogue de la version en cours (C6). `catalog` ne change qu'avec sa version.
  const labelFor = useCallback((community: number) => catalog.name(community) ?? '', [catalog]);
  const hueFor = useCallback((community: number) => catalog.hue(community), [catalog]);
  const bubbleLabelFor = useCallback((name: string) => t('openCommunity', { name }), [t]);
  const subLabelFor = useCallback((key: string) => catalog.subName(key), [catalog]);
  const hasClusters = Boolean(clusterData && clusterData.clusters.length > 0);
  const [centreCommunity, setCentreCommunity] = useState<number | null>(null);

  // Caméra : une demande par jeton (communauté ouverte, ma position, échelle).
  const [request, setRequest] = useState<CameraRequest | null>(null);
  const tokenRef = useRef(0);
  // Desktop (09/11, le même comportement dans toute l'app) : une communauté ou une sous-communauté
  // demandée — une bulle, une fiche ouverte d'où que ce soit (carte de profil, Recherche, feed, flèche
  // « ← », Relations, vue Liste) — se montre à l'échelle où elle se voit : Communautés pour une
  // communauté, Sous-communautés pour une sous-communauté, même depuis l'échelle Réseau ; déjà visible à
  // cette échelle, la carte glisse sans zoomer (DK2). Sur mobile, rien ne change.
  // `/discover` (16/11) : comme sur desktop, à toute largeur — depuis l'échelle Réseau, la carte dézoome.
  const askDesktopRef = useRef(isDesktop || isPublic);
  askDesktopRef.current = isDesktop || isPublic;
  // Mobile, une fiche choisie dans la Recherche (17/11) : à son échelle aussi.
  const showOpenedRef = useRef(showOpened);
  showOpenedRef.current = showOpened;
  const ask = useCallback((next: CameraAsk, show = false) => {
    tokenRef.current += 1;
    const shown = (askDesktopRef.current || show) && (next.kind === 'community' || next.kind === 'cluster') ? { ...next, show: true } : next;
    setRequest({ ...shown, token: tokenRef.current });
  }, []);
  const requestedRef = useRef<number | null>(null);
  const focus = useCallback(
    (community: number) => {
      if (!communities?.some((c) => c.id === community)) return;
      requestedRef.current = community;
      ask({ kind: 'community', community }, showOpenedRef.current);
    },
    [communities, ask],
  );
  // Desktop (09/11) : quitter une sous-communauté pour sa communauté (la pilule de la fiche, la
  // flèche « ← ») montre la communauté à son échelle — la même communauté, mais plus la même fiche.
  const previousSubRef = useRef(openSub);
  useEffect(() => {
    const leftSub = previousSubRef.current !== null && openSub === null;
    previousSubRef.current = openSub;
    // Une sous-communauté ouverte : c'est elle qu'on centre (ci-dessous), pas sa communauté.
    if (openCommunity === null || openSub !== null) {
      requestedRef.current = openCommunity;
      return;
    }
    if (openCommunity !== requestedRef.current || (isDesktop && leftSub)) focus(openCommunity);
  }, [openCommunity, openSub, focus, isDesktop]);
  // Desktop : la communauté déjà choisie, montrée de nouveau (son étiquette sur une carte de profil).
  const showToken = home.showToken;
  const shownTokenRef = useRef(showToken);
  useEffect(() => {
    if (showToken === shownTokenRef.current) return;
    shownTokenRef.current = showToken;
    if (openSub !== null) ask({ kind: 'cluster', key: openSub });
    else if (openCommunity !== null) ask({ kind: 'community', community: openCommunity });
  }, [showToken, openCommunity, openSub, ask]);
  // `/discover` : la communauté ou la sous-communauté ouverte, montrée de nouveau (une recherche, l'étiquette
  // d'une carte de profil), même quand c'est déjà elle.
  const publicShowToken = discover?.showToken ?? 0;
  const publicShownRef = useRef(publicShowToken);
  useEffect(() => {
    if (publicShowToken === publicShownRef.current) return;
    publicShownRef.current = publicShowToken;
    if (openSub !== null) ask({ kind: 'cluster', key: openSub });
    else if (openCommunity !== null) ask({ kind: 'community', community: openCommunity });
  }, [publicShowToken, openCommunity, openSub, ask]);
  const requestedSubRef = useRef<string | null>(null);
  // La sous-communauté de la fiche ouverte, sinon celle de `?focus=` (pas de fiche ouverte alors).
  const centredSub = openSub ?? focusSub;
  useEffect(() => {
    if (centredSub === null) {
      requestedSubRef.current = null;
      return;
    }
    // On attend les sous-communautés ; une clé inconnue de la version ne bouge rien.
    if (centredSub === requestedSubRef.current || !clusterData?.clusters.some((c) => c.key === centredSub)) return;
    requestedSubRef.current = centredSub;
    ask({ kind: 'cluster', key: centredSub }, showOpenedRef.current);
  }, [centredSub, clusterData, ask]);

  // Desktop (DK2) : un clic choisit la communauté (la fiche ne bloque pas la carte, un autre clic en
  // change) ; la carte glisse vers la bulle sans zoomer, comme sur mobile.
  const openRelationsModal = relationsMap.openModal;
  const onCommunityPress = useCallback(
    (community: number, screen?: [number, number]) => {
      // DK5 (Relations) : la modale « Vos relations dans <nom> », à côté du clic ; la carte ne bouge pas.
      if (onRelations) {
        trackUmami('relations_map_community_open', { community });
        openRelationsModal({ community, sub: null, anchor: screen ?? null });
        return;
      }
      trackUmami('map_community_open', { community });
      focus(community);
      // Desktop : la communauté choisie, sa fiche dans le panneau de l'accueil — aussi depuis la Recherche
      // ou une page du panneau (17/11 : la bulle s'allumait, la fiche ne s'ouvrait pas) ; depuis la
      // Recherche, sa flèche y ramène.
      if (isDesktop) {
        select({ community, sub: null }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);
        return;
      }
      // `/discover` : la fiche publique, tenue par la page.
      if (discoverRef.current) {
        discoverRef.current.onOpen(community, null);
        return;
      }
      noteCommunitySheetOrigin('map');
      router.replace(`${basePath}?${V3_COMMUNITY_PARAM}=${community}`, { scroll: false });
    },
    [focus, router, basePath, isDesktop, select, onRelations, onSearch, openRelationsModal],
  );
  // ── « Vous » touché (03/12) : la carte « Vous êtes ici » — ma communauté, comment je suis placé·e,
  // mes abonnements sur la carte et ceux retrouvés ; tout vient de `map/me`, déjà lu. ──
  const [meCardOpen, setMeCardOpen] = useState(false);
  // Les données de la carte, sans les followers (lus plus bas, avec ceux de Relations).
  const meCardBase = useMemo<Omit<MeCardData, 'followers'> | null>(() => {
    if (meState.status !== 'ready' || !meState.me.position || meState.source === null) return null;
    const { relations } = meState.me;
    return {
      community: meState.me.community,
      // Sur mon nœud X seulement (Fanny, 04/12) ; la route n'en rend pas autrement.
      sub: meState.source === 'node' ? meState.sub : null,
      source: meState.source,
      relations: relations.length,
      found: relations.filter((r) => r.found).length,
      truncated: meState.truncated,
      following: meCardFollowing(relations, (c) => catalog.name(c) !== null),
    };
  }, [meState, catalog]);
  const onMePress = useCallback(() => {
    trackUmami('map_me_open');
    setMeCardOpen(true);
  }, []);
  // Une communauté de la carte : sa fiche, comme une bulle touchée (desktop : dans le panneau ;
  // mobile : la sheet) ; un nom Umami par endroit.
  const openMyCommunity = useCallback(
    (community: number, from: MeCardCommunityFrom) => {
      trackUmami(from === 'mine' ? 'map_me_community_click' : from === 'following' ? 'map_me_following_community_click' : 'map_me_followers_community_click', { community });
      setMeCardOpen(false);
      focus(community);
      if (isDesktop) {
        select({ community, sub: null }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);
        return;
      }
      noteCommunitySheetOrigin('map');
      router.replace(`${basePath}?${V3_COMMUNITY_PARAM}=${community}`, { scroll: false });
    },
    [focus, isDesktop, select, onSearch, router, basePath],
  );
  // Ma sous-communauté : sa fiche, comme une bulle de sous-communauté touchée.
  const openMySub = useCallback(
    (community: number, key: string) => {
      trackUmami('map_me_sub_click', { community, sub: key });
      setMeCardOpen(false);
      requestedSubRef.current = key;
      ask({ kind: 'cluster', key });
      if (isDesktop) {
        select({ community, sub: key }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);
        return;
      }
      noteCommunitySheetOrigin('map');
      router.replace(`${basePath}?${V3_COMMUNITY_PARAM}=${community}&${V3_SUB_COMMUNITY_PARAM}=${key}`, { scroll: false });
    },
    [ask, isDesktop, select, onSearch, router, basePath],
  );
  const seeMyRelations = useCallback(() => {
    trackUmami('map_me_relations_click');
    setMeCardOpen(false);
    router.push(V3_APP_NETWORK_PATH);
  }, [router]);

  const onClusterPress = useCallback(
    (key: string, community: number, screen?: [number, number]) => {
      if (onRelations) {
        trackUmami('relations_map_sub_open', { community, sub: key });
        openRelationsModal({ community, sub: key, anchor: screen ?? null });
        return;
      }
      trackUmami('map_community_open', { community });
      requestedSubRef.current = key;
      ask({ kind: 'cluster', key });
      // Desktop : la fiche de la sous-communauté dans le panneau, d'où qu'on soit (17/11).
      if (isDesktop) {
        select({ community, sub: key }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);
        return;
      }
      if (discoverRef.current) {
        discoverRef.current.onOpen(community, key);
        return;
      }
      noteCommunitySheetOrigin('map');
      router.replace(`${basePath}?${V3_COMMUNITY_PARAM}=${community}&${V3_SUB_COMMUNITY_PARAM}=${key}`, { scroll: false });
    },
    [ask, router, basePath, isDesktop, select, onRelations, onSearch, openRelationsModal],
  );

  // Desktop (05/11) : un clic ailleurs sur la carte retire la communauté choisie (comme ✕).
  const chosen = isDesktop ? home.selection : null;
  const relationsModal = onRelations ? relationsMap.modal : null;
  const closeRelationsModal = relationsMap.closeModal;
  const onEmptyPress = useMemo(
    () =>
      relationsModal
        ? () => {
            trackUmami('relations_modal_close');
            closeRelationsModal();
          }
        : chosen && onHome
          ? () => {
              trackUmami('community_sheet_close', { community: chosen.community, ...(chosen.sub ? { sub: chosen.sub } : {}) });
              select(null);
            }
          : undefined,
    [chosen, select, onHome, relationsModal, closeRelationsModal],
  );

  // ── L'échelle : suit le zoom, se change au sélecteur ──
  const [level, setLevel] = useState<MapLevel>('map');
  const levelRef = useRef<MapLevel>('map');
  const buttonLevelRef = useRef<MapLevel | null>(null);
  const onLevelChange = useCallback((next: MapLevel) => {
    if (levelRef.current === next) return;
    levelRef.current = next;
    setLevel(next);
    // Un changement demandé par le bouton a déjà été compté.
    if (buttonLevelRef.current === next) buttonLevelRef.current = null;
    else trackUmami(`map_level_${next}`, { source: 'zoom' });
  }, []);
  const [soon, setSoon] = useState(false);
  useEffect(() => {
    if (!soon) return;
    const timer = window.setTimeout(() => setSoon(false), SOON_MS);
    return () => window.clearTimeout(timer);
  }, [soon]);
  const onScale = useCallback(
    (scale: MapScale) => {
      // Sans sous-communautés dans la version : « Bientôt disponible », comme avant C5.
      if (scale === 'cluster' && !hasClusters) {
        trackUmami('map_cluster_soon_click');
        setSoon(true);
        return;
      }
      if (scale === level) return;
      buttonLevelRef.current = scale;
      trackUmami(`map_level_${scale}`, { source: 'button' });
      ask({ kind: 'level', level: scale });
    },
    [level, ask, hasClusters],
  );

  // ── ⌖ Localiser, et « Découvrir ma position » de l'overlay ──
  const pendingLocalizeRef = useRef(false);
  const localize = useCallback(() => {
    if (meState.status === 'loading') {
      // L'overlay peut se fermer avant que ma position soit lue : on y va dès qu'elle arrive.
      pendingLocalizeRef.current = true;
      return;
    }
    if (me?.position) ask({ kind: 'point', target: me.position, aboveFit: LOCALIZE_ABOVE_FIT });
  }, [meState.status, me, ask]);
  useEffect(() => {
    if (meState.status !== 'loading' && pendingLocalizeRef.current) {
      pendingLocalizeRef.current = false;
      localize();
    }
  }, [meState.status, localize]);
  useProvideMapLocalize(() => {
    trackUmami('map_discover_position_click');
    localize();
  });

  // ── Le « @ » : les comptes suivables de l'écran ──
  const screenWindowRef = useRef<(() => GraphWindow | null) | null>(null);
  const [selectionOpen, setSelectionOpen] = useState(false);
  // ⌄ : la sheet baissée, la sélection gardée, pour regarder la carte (05/11).
  const [selectionCollapsed, setSelectionCollapsed] = useState(false);
  const [selection, setSelection] = useState<MapSelectionState>({ status: 'loading' });
  const [selectionVersion, setSelectionVersion] = useState<number | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const lastWindowRef = useRef<GraphWindow | null>(null);
  const selectionRequestRef = useRef(0);
  const readScreen = useCallback(
    (window: GraphWindow) => {
      if (versionId === null) return;
      lastWindowRef.current = window;
      const request = ++selectionRequestRef.current;
      setSelection({ status: 'loading' });
      setSelectionOpen(true);
      setSelectionCollapsed(false);
      void apiRequest<GraphMapScreenResponse>(screenUrl(versionId, window), { cache: 'no-store' }).then((result) => {
        if (request !== selectionRequestRef.current) return;
        if (!result.ok) {
          trackUmami('map_lasso_error', { code: result.code });
          setSelection({ status: 'error', code: result.code });
          return;
        }
        const accounts = result.data.accounts ?? [];
        if (accounts.length === 0) trackUmami('map_lasso_empty');
        setSelectionVersion(result.data.version?.id ?? null);
        setSelection({ status: 'ready', accounts, total: result.data.total ?? accounts.length });
        // Tous cochés par défaut (15/10) ; jamais une personne morale sans identité (181, 08/12).
        setSelected(new Set(mapScreenFollowableIds(accounts)));
      });
    },
    [versionId],
  );
  const setPanelCollapsed = home.setCollapsed;
  const onLasso = useCallback(() => {
    trackUmami('map_lasso_open');
    // Desktop : la liste s'ouvre dans le panneau, qu'on déplie s'il était replié.
    if (isDesktop && panelCollapsed) setPanelCollapsed(false);
    if (!linked.bluesky && !linked.mastodon) {
      trackUmami('map_lasso_no_network');
      selectionRequestRef.current += 1;
      setSelection({ status: 'noNetwork' });
      setSelectionOpen(true);
      setSelectionCollapsed(false);
      return;
    }
    const window = screenWindowRef.current?.();
    if (window) readScreen(window);
  }, [linked, readScreen, isDesktop, panelCollapsed, setPanelCollapsed]);
  const closeSelection = useCallback(() => {
    selectionRequestRef.current += 1;
    setSelectionOpen(false);
    setSelectionCollapsed(false);
  }, []);
  const collapseSelection = useCallback(() => {
    trackUmami('map_lasso_collapse');
    setSelectionCollapsed(true);
  }, []);
  const expandSelection = useCallback(() => {
    trackUmami('map_lasso_expand');
    setSelectionCollapsed(false);
  }, []);
  const selectionBar = selectionOpen && selectionCollapsed && selection.status === 'ready';
  // Desktop (DK2) : la liste du « @ » dans le panneau de l'accueil, à la place du feed (caché, gardé).
  const setCovered = home.setCovered;
  const selectionInPanel = isDesktop && selectionOpen && !selectionCollapsed;
  useEffect(() => {
    setCovered(selectionInPanel);
  }, [selectionInPanel, setCovered]);
  useEffect(() => () => setCovered(false), [setCovered]);
  // Fermée par la personne (croix de la sheet ou de la barre, « Fermer », hors de la sheet) sans suivre.
  const cancelSelection = useCallback(() => {
    trackUmami('map_lasso_cancel');
    closeSelection();
  }, [closeSelection]);
  // Desktop (05/11, vu sur la beta : la sélection restait et il fallait repasser par @ pour
  // l'enlever) : la sélection ne vit que tant que sa liste est dans le panneau — revenir à une fiche
  // de communauté (bulle, pastille, lien) l'efface, comme ✕ et « Fermer ».
  const selectionKey = home.selection ? `${home.selection.community}:${home.selection.sub ?? ''}` : '';
  const selectionKeyRef = useRef(selectionKey);
  useEffect(() => {
    if (selectionKeyRef.current === selectionKey) return;
    selectionKeyRef.current = selectionKey;
    if (isDesktop && selectionOpen) cancelSelection();
  }, [selectionKey, isDesktop, selectionOpen, cancelSelection]);
  // Les comptes de la liste, entourés sur la carte (la même version seulement : sinon leurs
  // positions ne sont plus celles de l'écran).
  const selectionAccounts = useMemo(
    () => (selectionOpen && selection.status === 'ready' && selectionVersion === versionId ? selection.accounts : null),
    [selectionOpen, selection, selectionVersion, versionId],
  );

  // ── Tap sur un nom : la carte de profil, comme une ligne de la recherche ──
  // Un suivi lancé depuis une carte ouverte de la liste ferme la liste : la sheet du job prend la place.
  const account = useAccountCard({ linked, reconnect, returnTo: 'community', source: 'map', onFollowClick: () => closeSelection(), enabled: !isPublic });
  const openAccount = account.open;
  const onNamePress = useCallback(
    (name: GraphMapName) => {
      // `/discover` : la carte de profil sans compte, tenue par la page (16/11).
      if (isPublic) {
        discoverRef.current?.onOpenProfile(name);
        return;
      }
      const identityId = name.key.startsWith('i:') ? name.key.slice(2) : null;
      openAccount({
        id: name.key,
        identityId,
        handle: null,
        handleNetwork: 'twitter',
        name: name.name,
        avatarUrl: name.avatarUrl ?? null,
        community: name.community,
        relation: null,
        level: identityId ? 'graph' : 'legal',
        networks: [],
      });
    },
    [openAccount, isPublic],
  );

  // Une ligne de la liste du « @ » (`map_lasso_account_open`), ou le nom d'un compte de la sélection
  // sur la carte (comme un autre nom de la carte : `profile_card_open` seul).
  const openSelectionAccount = useCallback(
    (a: GraphMapScreenAccount) => {
      openAccount({
        id: a.key,
        identityId: a.identityId,
        handle: a.handle,
        handleNetwork: a.handleNetwork,
        name: a.name,
        avatarUrl: a.avatarUrl,
        community: a.community,
        relation: null,
        // `legal` : la carte d'une personne morale, sans cible de suivi (08/12).
        level: a.level,
        networks: [a.handleNetwork],
      });
    },
    [openAccount],
  );
  const openScreenAccount = useCallback(
    (a: GraphMapScreenAccount) => {
      // Une ligne « Organisation » (Fanny, 08/12) : son propre nom, à la place de map_lasso_account_open.
      trackUmami(a.level === 'legal' ? 'map_lasso_organisation_open' : 'map_lasso_account_open');
      openSelectionAccount(a);
    },
    [openSelectionAccount],
  );
  const followMany = account.followMany;
  const followSelection = useCallback(() => {
    if (selection.status !== 'ready') return;
    const followable = mapScreenFollowableIds(selection.accounts);
    const ids = followable.filter((id) => selected.has(id));
    if (ids.length === 0) return;
    // Les comptes proposés au suivi : pas les personnes morales sans identité (181).
    const total = followable.length;
    trackUmami(ids.length === total ? 'map_lasso_follow_all_click' : 'map_lasso_follow_some_click', { contacts: ids.length, total });
    closeSelection();
    void followMany(ids);
  }, [selection, selected, closeSelection, followMany]);
  const toggleSelected = useCallback((identityId: string) => {
    trackUmami(selected.has(identityId) ? 'map_lasso_account_uncheck' : 'map_lasso_account_check');
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(identityId)) next.delete(identityId);
      else next.add(identityId);
      return next;
    });
  }, [selected]);
  const toggleAllSelected = useCallback(() => {
    if (selection.status !== 'ready') return;
    const followable = mapScreenFollowableIds(selection.accounts);
    const allSelected = followable.every((id) => selected.has(id));
    trackUmami(allSelected ? 'map_lasso_deselect_all' : 'map_lasso_select_all');
    setSelected(allSelected ? new Set() : new Set(followable));
  }, [selection, selected]);

  // ── La vue Liste (C4) : préchargée en un appel, dès que la carte est dessinée ──
  // Carte ou Liste, la dernière vue montrée sur Communauté (27/11) : elle reste d'un onglet à l'autre.
  // Mobile : la page remontée la reprend (`rememberMapViewMode`) ; une adresse qui vise un endroit de la
  // carte (communauté, sous-communauté, compte) ouvre la carte. Desktop : la carte du layout garde son
  // état ; hors de l'accueil (Relations, Recherche), elle se montre, et la liste revient avec l'accueil.
  const [view, setView] = useState<'map' | 'list'>(() =>
    !isPublic && openCommunityFromPage == null && openSubFromPage == null && focusSub == null && focusAccount == null
      ? rememberedMapViewMode()
      : 'map',
  );
  useEffect(() => {
    if (!isPublic) rememberMapViewMode(view);
  }, [view, isPublic]);
  const [drawn, setDrawn] = useState(false);
  const [cards, setCards] = useState<CommunityCardsState>({ status: 'idle' });
  const cardsRequestRef = useRef(0);
  const readCards = useCallback(() => {
    const request = ++cardsRequestRef.current;
    setCards({ status: 'loading' });
    if (isPublic) {
      // `/discover` : les cartes sans part de mon réseau ni post, triées par taille (la règle d'un membre sans réseau, C4).
      void apiRequest<DiscoverCardsResponse>(DISCOVER_API.cards).then((result) => {
        if (request !== cardsRequestRef.current) return;
        if (!result.ok) trackUmami('map_list_error', { code: result.code });
        setCards(result.ok ? { status: 'ready', cards: sortBySize(result.data.cards ?? []).map(discoverListCard), at: Date.now() } : { status: 'error', code: result.code });
      });
      return;
    }
    void apiRequest<CommunityCardsResponse>('/api/communities/cards', { cache: 'no-store' }).then((result) => {
      if (request !== cardsRequestRef.current) return;
      if (!result.ok) trackUmami('map_list_error', { code: result.code });
      setCards(result.ok ? { status: 'ready', cards: result.data.cards ?? [], at: Date.now() } : { status: 'error', code: result.code });
    });
  }, [isPublic]);
  const unsupported = state.status === 'unsupported';
  useEffect(() => {
    if ((drawn || unsupported || view === 'list') && cards.status === 'idle') readCards();
  }, [drawn, unsupported, view, cards.status, readCards]);
  const onFirstRender = useCallback(() => {
    markReady();
    setDrawn(true);
  }, [markReady]);
  // Umami (02/12) : le temps d'attente de la carte, de son ouverture au premier dessin (`perf_map_ready_*`) ;
  // pas sur `/discover`. Arrivée sur la liste : pas de dessin, rien ne part.
  useReadyTime('map', { ready: drawn, enabled: !isPublic });
  const showList = (view === 'list' && onHome) || unsupported;
  // Arrivée sur la liste (le choix gardé) : pas de canevas, rien à attendre pour l'overlay.
  useEffect(() => {
    if (showList) markReady();
  }, [showList, markReady]);
  const onDiscoverListChange = discover?.onListChange;
  useEffect(() => {
    onDiscoverListChange?.(showList);
  }, [showList, onDiscoverListChange]);

  // Soit la carte, soit la liste : la carte repart de la vue d'ensemble (le canevas est recréé),
  // sans rejouer une ancienne demande de caméra.
  // Desktop : la liste qui revient avec l'accueil (27/11) part de là aussi.
  useEffect(() => {
    if (!showList) return;
    setRequest(null);
    levelRef.current = 'map';
    buttonLevelRef.current = null;
    setLevel('map');
  }, [showList]);
  const applyView = useCallback(
    (next: 'map' | 'list') => {
      if (next === 'list') closeSelection();
      setView(next);
    },
    [closeSelection],
  );
  // Le tutoriel (11/12) : « La carte ou la liste » montre la liste — la bulle la demande en paraissant (pas un
  // geste de la personne : pas de `map_view_list_click`).
  useEffect(() => {
    if (isPublic) return;
    const showListForTip = () => applyView('list');
    window.addEventListener(TIP_LIST_VIEW_EVENT, showListForTip);
    return () => window.removeEventListener(TIP_LIST_VIEW_EVENT, showListForTip);
  }, [isPublic, applyView]);
  const switchView = useCallback(
    (next: 'map' | 'list') => {
      trackUmami(`map_view_${next}_click`);
      applyView(next);
    },
    [applyView],
  );
  const seeOnMap = useCallback(
    (community: number) => {
      trackUmami('map_list_see_map_click', { community });
      applyView('map');
      ask({ kind: 'community', community });
    },
    [applyView, ask],
  );
  const isDesktopRef = useRef(isDesktop);
  isDesktopRef.current = isDesktop;
  const openNameRef = useRef(onNamePress);
  openNameRef.current = onNamePress;
  // ── Un compte (`?account=`, « Voir sur la carte → » d'une carte de profil, 04/11) ──
  const [accountMark, setAccountMark] = useState<MapAccountMark | null>(null);
  const requestedAccountRef = useRef<string | null>(null);

  // La vue gardée de cette carte (17/11) : revenir sur l'onglet Communauté (mobile : la page
  // remontée) ou de la vue Liste retrouve le zoom et l'endroit laissés ; une autre version, un autre
  // étirement, une autre rotation ou l'autre mise en page repartent de la vue d'ensemble. Pas sur `/discover`.
  const viewMemoryKey = !isPublic && versionId !== null && stretch !== null ? `${versionId}:${stretch}:${turned ? 'turned' : 'straight'}:${isDesktop ? 'desktop' : 'mobile'}` : null;

  // ── Une entrée de la barre latérale desktop (13/11, « le changement d'onglet reset la vue ») ──
  // Le « @ », la modale de Relations et la balise d'un compte partent. **La caméra, elle, et le choix
  // Carte / Liste (27/11) restent** (17/11 : entre Feed, Communauté et Recherche, toute la vue reste, le zoom et l'endroit
  // regardé ; la carte ne bouge que sur un geste qui demande d'y aller) — la liste quittée recrée le
  // canevas, qui reprend la vue gardée (`viewMemoryKey`).
  const resetToken = home.resetToken;
  const lastResetRef = useRef(resetToken);
  useEffect(() => {
    if (resetToken === lastResetRef.current) return;
    lastResetRef.current = resetToken;
    closeSelection();
    closeRelationsModal();
    setAccountMark(null);
  }, [resetToken, closeSelection, closeRelationsModal]);
  useEffect(() => {
    // Un autre geste a retiré le paramètre (bulle tapée…) : la balise reste (jusqu'à la sortie). Sur
    // `/discover` (16/11), la page le retire en ouvrant une fiche (une bulle, la recherche,
    // l'étiquette d'une carte de profil) : la personne mise en avant ne l'est plus, sa balise part.
    if (focusAccount === null) {
      requestedAccountRef.current = null;
      if (isPublic) setAccountMark(null);
      return;
    }
    if (!ready || versionId === null || focusAccount === requestedAccountRef.current) return;
    requestedAccountRef.current = focusAccount;
    let cancelled = false;
    const key = focusAccount;
    void apiRequest<GraphMapAccountResponse>(isPublic ? DISCOVER_API.account(versionId, key) : mapAccountUrl(versionId, key), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      // La version de la carte seulement : une autre version, d'autres positions.
      const account = mapAccountFrom(result, versionId, key);
      if (!account) {
        if (!result.ok && result.code !== 'ERR_GRAPH_NODE_NOT_FOUND') console.warn('[CommunityMap] position du compte illisible :', result.code);
        trackUmami('map_account_missing');
        return;
      }
      const position = graphToMap(account.x, account.y);
      setAccountMark({ key: account.key, name: account.name, community: account.community, position });
      trackUmami('map_account_focus');
      applyView('map');
      ask({ kind: 'point', target: position, aboveFit: LOCALIZE_ABOVE_FIT });
      // Desktop (DK3, « Voir sur la carte → » de Recherche ou Relations) : sa carte de profil s'ouvre
      // aussi, dans le panneau.
      if (isDesktopRef.current) openNameRef.current(account);
    });
    return () => {
      cancelled = true;
      requestedAccountRef.current = null;
    };
  }, [focusAccount, ready, versionId, applyView, ask, graphToMap, isPublic]);
  // Desktop (DK3) : la balise de la carte de profil ouverte dans le panneau, posée sans bouger la
  // carte ; elle l'emporte sur celle de `?account=` tant que la carte de profil est ouverte.
  const profileMark = home.profileMark;
  const shownMark = useMemo<MapAccountMark | null>(
    () =>
      isDesktop && profileMark
        ? { key: profileMark.key, name: profileMark.name, community: profileMark.community, position: graphToMap(profileMark.x, profileMark.y) }
        : accountMark,
    [isDesktop, profileMark, accountMark, graphToMap],
  );
  // Desktop (DK4) : les auteurs du feed du panneau, tant que le feed est ce que montre le panneau
  // (ni carte de profil, ni liste du « @ » par-dessus, panneau déplié) ; la version de la carte seulement.
  const feedLinkFromPanel = useHomeFeedLink();
  // La fiche seule (le feed détaché, 09/11) cache le feed : rien d'allumé tant qu'on ne l'ouvre pas.
  const feedShown =
    isDesktop && onHome && !panelCollapsed && home.profile === null && !home.covered && (home.selection === null || home.feedOpen || home.listShown);
  // `/discover`, desktop (22/12) : le feed des organisations du panneau, le même lien ; la page ne dit rien quand une
  // fiche ou une carte de profil le couvre.
  const publicFeedShown = isPublic && isDesktopScreen;
  const feedLink = useMemo<MapFeedLink | null>(() => {
    if (!(feedShown || publicFeedShown) || !feedLinkFromPanel || feedLinkFromPanel.version !== versionId) return null;
    const toMap = (author: NonNullable<typeof feedLinkFromPanel.reading>) => ({
      key: author.key,
      label: author.label,
      community: author.community,
      position: graphToMap(author.x, author.y),
      // DK6 : sa sous-communauté (121), pour le poser dans sa bulle à l'échelle Clusters.
      sub: author.sub,
    });
    return {
      reading: feedLinkFromPanel.reading ? toMap(feedLinkFromPanel.reading) : null,
      labels: feedLinkFromPanel.labels,
    };
  }, [feedShown, publicFeedShown, feedLinkFromPanel, versionId, graphToMap]);

  // Desktop (DK7) : ce que la Recherche du panneau allume — les balises des comptes trouvés, la ligne
  // survolée, les communautés trouvées ; la version de la carte seulement.
  const searchFromPanel = useSearchMapLink();
  const searchLink = onSearch ? searchFromPanel.link : null;
  const search = useMemo<MapSearch | null>(() => {
    if (!searchLink || searchLink.version !== versionId) return null;
    const toMap = (mark: (typeof searchLink.marks)[number]) => ({
      key: mark.key,
      label: mark.label,
      community: mark.community,
      position: graphToMap(mark.x, mark.y),
    });
    return {
      marks: searchLink.marks.map(toMap),
      hovered: searchLink.hovered ? toMap(searchLink.hovered) : null,
      lit: searchLink.lit,
      rings: searchLink.rings,
    };
  }, [searchLink, versionId, graphToMap]);
  // La carte de profil ouverte depuis un résultat (sa ligne ou sa balise ; 09/11)
  // fait glisser la carte sur le compte, à l'échelle Réseau — l'arrivée de « Voir sur la carte → ». Le
  // compte ouvert est la ligne allumée (la Recherche la pose à l'ouverture), à sa place de 121 / 126 (mes
  // abonnés compris). Une fois par ouverture ; la carte se laisse ensuite bouger. Sur l'accueil et
  // Relations, la balise de la carte de profil se pose toujours sans bouger la carte (DK3).
  const openedOnSearch = onSearch && home.profile !== null ? (search?.hovered ?? null) : null;
  // Ailleurs sur desktop (09/11 : partout, la carte va sur lui) — l'accueil (auteur d'un post,
  // compte influent d'une fiche), Relations — à la balise de la carte de profil, dès qu'elle est lue ;
  // pas depuis la carte elle-même (un nom, une balise, la liste du « @ » : il est déjà à l'écran).
  const profileSource = home.profile?.source ?? null;
  const markToFocus = isDesktop && !onSearch && home.profile !== null && profileSource !== 'map' ? profileMark : null;
  const profileFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!markToFocus) {
      if (home.profile === null) profileFocusRef.current = null;
      return;
    }
    if (profileFocusRef.current === markToFocus.key) return;
    profileFocusRef.current = markToFocus.key;
    ask({ kind: 'point', target: graphToMap(markToFocus.x, markToFocus.y), aboveFit: LOCALIZE_ABOVE_FIT });
  }, [markToFocus, home.profile, ask, graphToMap]);
  const searchFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openedOnSearch) {
      searchFocusRef.current = null;
      return;
    }
    if (searchFocusRef.current === openedOnSearch.key) return;
    searchFocusRef.current = openedOnSearch.key;
    ask({ kind: 'point', target: openedOnSearch.position, aboveFit: LOCALIZE_ABOVE_FIT });
  }, [openedOnSearch, ask]);
  const pressSearchMark = searchFromPanel.pressMark;
  const onSearchMarkPress = useCallback(
    (key: string) => {
      trackUmami('search_map_marker_open');
      pressSearchMark(key);
    },
    [pressSearchMark],
  );

  // « Suivre la lecture » (DK4, 06/11) : allumé par défaut, retenu pour la visite (en mémoire
  // seulement, comme le chevron du panneau) ; Umami home_feed_follow_on / _off.
  const [followFeed, setFollowFeedState] = useState(() => rememberedFollowFeed);
  const setFollowFeed = useCallback((next: boolean) => {
    rememberedFollowFeed = next;
    setFollowFeedState(next);
    if (isPublic) trackUmami(next ? 'discover_feed_follow_on' : 'discover_feed_follow_off');
    else trackUmami(next ? 'home_feed_follow_on' : 'home_feed_follow_off');
  }, [isPublic]);

  const onAccountPress = useCallback(() => {
    if (!shownMark) return;
    // `/discover` : la balise d'une personne morale ouvre sa carte de profil sans compte.
    if (isPublic) {
      discoverRef.current?.onOpenProfile({ key: shownMark.key, name: shownMark.name, x: 0, y: 0, community: shownMark.community });
      return;
    }
    trackUmami('map_account_marker_open');
    onNamePress({ key: shownMark.key, name: shownMark.name, x: 0, y: 0, community: shownMark.community });
  }, [shownMark, onNamePress, isPublic]);

  // « Voir le feed → » d'une carte de la liste : sur desktop, la communauté choisie (sa fiche et son
  // feed dans le panneau, la liste reste à gauche) ; sur mobile, l'écran du feed.
  const seeFeed = useCallback(
    (community: number) => {
      trackUmami('community_feed_click', { community, from: 'list' });
      if (isDesktop) {
        select({ community, sub: null }, 'link');
        return;
      }
      router.push(`${V3_APP_FEED_PATH}?${V3_COMMUNITY_PARAM}=${community}`);
    },
    [router, isDesktop, select],
  );

  // ── DK10 : la vue Liste desktop en mosaïque (L1), puis une communauté au clic (L3) ──
  // La communauté choisie est celle de l'accueil (`select`, DK2) : son feed dans le panneau, qui se
  // déplie pour elle et se replie de nouveau au retour (09/11). Le panneau ne montre pas sa fiche : elle
  // est au centre (`setListShown`).
  const mosaicShown = isDesktop && onHome && showList;
  const setListShown = home.setListShown;
  useEffect(() => {
    setListShown(mosaicShown);
  }, [mosaicShown, setListShown]);
  useEffect(() => () => setListShown(false), [setListShown]);
  const mosaic = useMemo<CommunityMosaicControls | undefined>(
    () =>
      isDesktop && onHome
        ? {
            selected: chosen?.community ?? null,
            onOpenTile: (community) => {
              trackUmami('map_list_tile_open', { community });
              select({ community, sub: null }, 'link');
            },
            onSwitch: (community) => {
              trackUmami('map_list_band_switch', { community });
              select({ community, sub: null }, 'link');
            },
            onBack: () => {
              trackUmami('map_list_mosaic_back');
              select(null);
            },
            onOpenSub: (community, key) => select({ community, sub: key }),
          }
        : undefined,
    [isDesktop, onHome, chosen?.community, select],
  );

  // ── DK5 (Relations dans le panneau, esquisse D8) ──
  // Quitter l'accueil ferme la liste du « @ » (elle couvrait le feed) et montre la carte (la vue Liste
  // revient avec l'accueil, `showList`) ; quitter Relations ferme sa modale.
  useEffect(() => {
    if (onHome) return;
    if (selectionOpen) closeSelection();
  }, [onHome, selectionOpen, closeSelection]);
  useEffect(() => {
    if (!onRelations) closeRelationsModal();
  }, [onRelations, closeRelationsModal]);

  // L'onglet ouvert de Relations (06/11 et 09/11) : ses personnes allumées (123, 20 000 au plus ;
  // À suivre : 125) et les noms des plus influentes, pour l'infobulle au survol (124) — lus une fois par
  // onglet et par visite. Les pourcentages ne s'écrivent plus sous les bulles (09/11) : la part
  // de mes relations d'une bulle se lit dans sa modale (Vous suit : 046, 084, lus une fois).
  const format = useFormatter();
  const relationsTab: RelationsMapTab | null = onRelations ? relationsMap.tab : null;
  const [followerShares, setFollowerShares] = useState<GraphMapRelationsResponse | null>(null);
  const sharesReadRef = useRef<number | null>(null);
  useEffect(() => {
    // DK6 : aussi l'infobulle d'une sous-communauté (« n % de votre réseau », le chiffre de la fiche,
    // 084) — lue une fois, à la première arrivée à l'échelle Clusters ; pas une lecture par bulle.
    // La carte « Vous êtes ici » (04/12) : « Où sont vos followers », lue à sa première ouverture.
    const wanted = onRelations || (isDesktop && level === 'cluster') || meCardOpen;
    if (!wanted || !ready || versionId === null || sharesReadRef.current === versionId) return;
    sharesReadRef.current = versionId;
    void apiRequest<GraphMapRelationsResponse>(relationsSharesUrl(versionId, 'followers'), { cache: 'no-store' }).then((result) => {
      if (result.ok) setFollowerShares(result.data);
      else {
        sharesReadRef.current = null;
        console.warn('[CommunityMap] part de mes relations illisible :', result.code);
      }
    });
  }, [onRelations, isDesktop, level, ready, versionId, meCardOpen]);
  // La carte « Vous êtes ici » complète : les followers en plus, dès qu'ils sont lus.
  const meCard = useMemo<MeCardData | null>(() => {
    if (!meCardBase) return null;
    const followers = followerShares ? meCardFollowers(followerShares.communities, (c) => catalog.name(c) !== null) : null;
    return { ...meCardBase, followers };
  }, [meCardBase, followerShares, catalog]);
  // La part de l'onglet ouvert de Relations (10/11 : la modale et l'infobulle suivent l'onglet,
  // plus seulement Vous suit) — Suivi, Lien mutuel : 123 ; À suivre : 125 ; lue une fois par onglet et
  // par version (le serveur la garde 10 min). Vous suit : `followerShares` ci-dessus.
  const [tabSharesByTab, setTabSharesByTab] = useState<{ version: number; shares: Partial<Record<RelationsMapTab, GraphMapRelationsResponse>> }>({ version: -1, shares: {} });
  useEffect(() => {
    if (!relationsTab || relationsTab === 'followers' || !ready || versionId === null) return;
    if (tabSharesByTab.version === versionId && tabSharesByTab.shares[relationsTab]) return;
    const tab = relationsTab;
    const controller = new AbortController();
    void apiRequest<GraphMapRelationsResponse>(relationsSharesUrl(versionId, tab), { cache: 'no-store', signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.ok) {
        console.warn('[CommunityMap] part de l’onglet illisible :', tab, result.code);
        return;
      }
      setTabSharesByTab((previous) => ({
        version: versionId,
        shares: { ...(previous.version === versionId ? previous.shares : {}), [tab]: result.data },
      }));
    });
    return () => controller.abort();
  }, [relationsTab, ready, versionId, tabSharesByTab]);
  /** Les parts que montre Relations : celles de l'onglet ouvert (Vous suit par défaut). */
  const relationsShares: GraphMapRelationsResponse | null =
    relationsTab && relationsTab !== 'followers'
      ? (tabSharesByTab.version === versionId ? (tabSharesByTab.shares[relationsTab] ?? null) : null)
      : followerShares;
  /** L'onglet dont la modale d'une bulle montre les personnes (10/11). */
  const modalTab: RelationsMapTab = relationsTab ?? 'followers';

  // Desktop (DK6, esquisse D7) : la sous-communauté survolée, liée à la fiche du panneau, et son
  // infobulle — nom et taille tout de suite (catalogue, route des sous-communautés), la part de mon
  // réseau dès qu'elle est lue ; sur Relations, « n % de vos relations » (le chiffre de la modale ;
  // 09/11 : la part aussi au survol sur Relations).
  const hoveredSub = useHoveredSub();
  const setHoveredSub = useSetHoveredSub();
  const tCommunity = useTranslations('v3Community');
  const subSizes = useMemo(() => new Map((clusterData?.clusters ?? []).map((c) => [c.key, c.size])), [clusterData]);
  const subTooltipFor = useCallback(
    (key: string) => {
      const lines: string[] = [];
      const size = subSizes.get(key);
      if (size !== undefined) lines.push(t('subTooltip.accounts', { size: format.number(size, { notation: 'compact', maximumFractionDigits: 1 }), count: size }));
      // Sur Relations, la part de l'onglet ouvert ; ailleurs, celle de mon réseau (Vous suit, 084).
      const share = (onRelations ? relationsShares : followerShares)?.subs.find((c) => c.key === key)?.share;
      if (share !== undefined) {
        const percent = format.number(share / 100, { style: 'percent', maximumFractionDigits: share > 0 && share < 1 ? 1 : 0 });
        lines.push(onRelations ? t('relationsShare', { percent }) : t('subTooltip.share', { percent }));
      }
      return { title: catalog.subName(key) ?? tCommunity('subUnnamed'), lines };
    },
    [subSizes, onRelations, followerShares, relationsShares, format, t, tCommunity, catalog],
  );
  const [tabPointsByTab, setTabPointsByTab] = useState<Partial<Record<RelationsMapTab, MapRelation[]>>>({});
  const [tabNamesByTab, setTabNamesByTab] = useState<Partial<Record<RelationsMapTab, GraphMapName[]>>>({});
  const tabReadsRef = useRef(new Set<string>());
  useEffect(() => {
    if (relationsTab === null || !ready || versionId === null) return;
    const tab = relationsTab;
    const readKey = `${versionId}:${tab}`;
    if (tabReadsRef.current.has(readKey)) return;
    tabReadsRef.current.add(readKey);
    void apiRequest<GraphMapRelationTabPointsResponse>(relationsTabPointsUrl(versionId, tab), { cache: 'no-store' }).then((result) => {
      if (!result.ok) {
        tabReadsRef.current.delete(readKey);
        console.warn('[CommunityMap] personnes de l’onglet illisibles :', tab, result.code);
        return;
      }
      // La version de la carte seulement : une autre version, d'autres positions.
      if ((result.data.version?.id ?? null) !== versionId) return;
      setTabPointsByTab((previous) => ({ ...previous, [tab]: parseRelations(result.data.points ?? [], graphToMap) }));
      // Les noms des plus influentes (124 ; sans elle, aucun : les points restent).
      setTabNamesByTab((previous) => ({ ...previous, [tab]: result.data.names ?? [] }));
    });
  }, [relationsTab, ready, versionId, graphToMap]);
  // La modale ouverte prend la place : seuls ses points restent allumés.
  const tabRelations = relationsTab && !relationsModal ? (tabPointsByTab[relationsTab] ?? null) : null;
  const tabNames = relationsTab && !relationsModal ? (tabNamesByTab[relationsTab] ?? null) : null;
  // Sur Relations, mes abonnements de l'échelle Réseau (`map_me`) ne sont pas dessinés en plus : l'onglet dit qui s'allume.
  const shownMe = useMemo<MapMe | null>(() => (onRelations && me ? { ...me, relations: [] } : me), [onRelations, me]);
  // La part de mes relations de la bulle de la modale (09/11 : au clic, plus sur les bulles).
  const modalShare = useMemo<string | null>(() => {
    if (!relationsModal || !relationsShares) return null;
    const share = relationsModal.sub
      ? relationsShares.subs.find((c) => c.key === relationsModal.sub)?.share
      : relationsShares.communities.find((c) => c.community === relationsModal.community)?.share;
    if (share === undefined) return null;
    return t('relationsShare', { percent: format.number(share / 100, { style: 'percent', maximumFractionDigits: share > 0 && share < 1 ? 1 : 0 }) });
  }, [relationsModal, relationsShares, format, t]);

  // La modale : ses points et ses chiffres — toutes les personnes de l'onglet ouvert dans la bulle (Vous
  // suit : 122 ; les autres : 129 ; 10/11). Ouverte par une pastille (sans clic sur la carte), la
  // carte glisse vers sa bulle.
  const modalKey = relationsModalKey(relationsModal, modalTab);
  const [pointsRead, setPointsRead] = useState(0);
  const [modalPoints, setModalPoints] = useState<{ key: string; points: MapRelationPoints | null; counts: RelationsModalCounts } | null>(null);
  useEffect(() => {
    if (!relationsModal || versionId === null) {
      setModalPoints(null);
      return;
    }
    const key = relationsModalKey(relationsModal, modalTab);
    const { community, sub } = relationsModal;
    const tab = modalTab;
    setModalPoints({ key, points: null, counts: null });
    const controller = new AbortController();
    void apiRequest<GraphMapRelationPointsResponse>(relationsPointsUrl(versionId, community, sub, tab), { cache: 'no-store', signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.ok) {
        setModalPoints({ key, points: null, counts: { code: result.code } });
        return;
      }
      const { found, missing } = splitRelationPoints(result.data.points ?? [], frame);
      setModalPoints({
        key,
        // La version de la carte seulement : une autre version, d'autres positions.
        points: (result.data.version?.id ?? null) === versionId ? { key, community, found, missing } : null,
        counts: { total: result.data.total ?? 0, found: result.data.found ?? 0 },
      });
    });
    return () => controller.abort();
    // relationsModal change d'objet à chaque ouverture : la clé suffit (l'ancre ne relit rien).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalKey, versionId, pointsRead, frame]);
  const relationPoints = modalPoints && modalPoints.key === modalKey ? modalPoints.points : null;
  const anchorless = relationsModal !== null && relationsModal.anchor === null;
  useEffect(() => {
    if (!anchorless || !relationsModal) return;
    if (relationsModal.sub) ask({ kind: 'cluster', key: relationsModal.sub });
    else focus(relationsModal.community);
    // Une seule fois par ouverture sans clic sur la carte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalKey, anchorless]);
  const profileOpenRef = useRef(false);
  profileOpenRef.current = home.profile !== null;
  // Échap, et un clic ailleurs que la modale, la carte ou une pastille, la ferment (le panneau, la barre).
  useEffect(() => {
    if (!relationsModal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      // Une carte de profil du panneau se ferme d'abord (`HomePanelFrame`).
      if (profileOpenRef.current) return;
      trackUmami('relations_modal_close');
      closeRelationsModal();
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      // La carte (canevas et contrôles : changer d'échelle garde la modale) ; un clic dans le vide de
      // la carte la ferme par deck.gl (`onEmptyPress`).
      if (!target || target.closest('[data-relations-modal], [data-relations-pill], [data-desktop-map]')) return;
      // Une sheet ouverte par-dessus (carte de profil du bas, suivi) : elle ne compte pas comme ailleurs.
      if (target.closest('[role="dialog"]')) return;
      trackUmami('relations_modal_close');
      closeRelationsModal();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [relationsModal, closeRelationsModal]);
  const requestRelationsFilter = relationsMap.requestFilter;
  const openRelationsProfile = relationsMap.openProfile;

  const onError = useCallback(() => setState({ status: 'unsupported' }), []);
  const showNoPosition = meState.status === 'ready' && !hasPosition;
  const scale: MapScale = level;

  // Umami : ce que l'on regarde (l'échelle, ou la liste), joint à tout événement de la page — la
  // fiche et les cartes de profil comprises ; le temps passé sur la carte et sur la liste.
  // DK5 : la carte du layout desktop ne parle qu'au nom de l'accueil (Relations joint son onglet) ;
  // revenue sur l'accueil, elle repose son `viewing` (lié au chemin de la page).
  useEffect(() => {
    if (onHome) setUmamiScreenData({ viewing: showList ? 'list' : level });
  }, [showList, level, onHome, pathname]);
  useTabTime({ tabKey: showList ? 'list' : 'map', event: showList ? 'map_view_list_time' : 'map_view_map_time', enabled: onHome && !isPublic });
  // Umami (Fanny, 18/12) : la carte dessinée en mode expert, une fois par visite.
  useEffect(() => {
    if (!expert || !drawn || showList || expertViewSent) return;
    expertViewSent = true;
    trackUmami('map_expert_view');
  }, [expert, drawn, showList]);
  // La carte illisible : une fois par erreur affichée.
  const mapError = state.status === 'error' ? state.code : null;
  useEffect(() => {
    if (mapError) trackUmami('map_load_error', { code: mapError });
  }, [mapError]);
  const notices = useMemo(
    () => [soon ? t('controls.soon') : null, showNoPosition ? t('noPosition') : null].filter((n): n is string => n !== null),
    [soon, showNoPosition, t],
  );

  // Le contenu du « @ », le même dans la sheet (mobile) et dans le panneau (desktop).
  const selectionContent = {
    state: selection,
    selected,
    onToggle: toggleSelected,
    onToggleAll: toggleAllSelected,
    onOpen: openScreenAccount,
    onFollow: followSelection,
    onRetry: () => {
      trackUmami('map_lasso_retry');
      if (lastWindowRef.current) readScreen(lastWindowRef.current);
    },
    onConnect: () => {
      trackUmami('map_lasso_connect_click');
      markAppReturn('community');
      router.push(V3_NETWORK_PATH);
    },
    onClose: cancelSelection,
    // Desktop : pas de ⌄ — la carte reste visible à côté de la liste ; la quitter efface la sélection.
    onCollapse: isDesktop ? undefined : collapseSelection,
    following: account.sheets.followJob.starting,
  };

  // Le sélecteur d'échelle : dans la carte ; sur `/discover` mobile (maquette 93:10083), dans le bloc du bas de la
  // page, au-dessus de « Calculer ma position → » (`scaleSlot`).
  const scaleSelector = (
    <ActionDegreeSelector
      value={scale}
      onChange={onScale}
      clusterSoon={!hasClusters}
      namedOnDesktop
      className={clsx(
        'pointer-events-auto',
        scaleSlot === undefined && [
          'absolute right-3 z-10',
          // Sous le panneau court : au bord droit de l'écran (20px − 456px de la colonne de la carte).
          panelCompact ? MAP_SCALE_UNDER_PANEL : 'desktop:right-5',
          selectionBar && !isDesktop ? 'bottom-20' : 'bottom-7 desktop:bottom-5',
        ],
      )}
    />
  );

  return (
    <div aria-busy={state.status === 'loading'} className="absolute inset-0">
      {communities && versionId !== null && !showList ? (
        <MapCanvas
          communities={communities}
          clusters={clusterData?.clusters ?? null}
          clusterShapes={clusterShapes}
          subLabelFor={subLabelFor}
          onClusterPress={onClusterPress}
          onEmptyPress={onEmptyPress}
          onCentreCommunity={setCentreCommunity}
          versionId={versionId}
          baseNodes={baseNodes}
          names={names}
          namesStatus={namesStatus}
          me={shownMe}
          meLabel={t('me')}
          // Le tutoriel (10/12) : le repère de l'astuce « Ce point, c'est vous », sur l'accueil seulement.
          meTip={onHome && !isPublic}
          communityTip={isPublic}
          labelFor={labelFor}
          hueFor={hueFor}
          bubbleLabelFor={bubbleLabelFor}
          label={t('label')}
          request={request}
          rightInset={(isDesktop || (isPublic && isDesktopScreen)) && !panelCollapsed ? panelRightInset : 0}
          // Desktop (17/11 : changer d'onglet garde toute la vue) : les échelles se mesurent sur le
          // canevas entier, le panneau qui se déplie ne change ni le zoom ni l'échelle.
          fitInset={isDesktop ? 0 : undefined}
          viewMemoryKey={viewMemoryKey}
          // 17/11 : le texte de la carte plus gros sur desktop (l'app et `/discover`) ; mobile inchangé.
          textScale={isDesktopScreen ? MAP_TEXT_SCALE_DESKTOP : 1}
          stretch={frame}
          onLevelChange={onLevelChange}
          theme={theme}
          reducedMotion={reducedMotion}
          onCommunityPress={onCommunityPress}
          onNamePress={onNamePress}
          account={shownMark}
          onAccountPress={onAccountPress}
          // Pas sur la carte de Relations (desktop, DK5) : ses taps parlent de l'onglet ouvert.
          onMePress={meCard && !onRelations ? onMePress : undefined}
          accountArrow={isDesktop}
          onAccountArrowPress={() => trackUmami('map_profile_arrow_click')}
          feedLink={feedLink}
          followFeed={followFeed}
          onFeedArrowPress={() => trackUmami(isPublic ? 'discover_feed_author_arrow_click' : 'map_author_arrow_click')}
          search={search}
          onSearchMarkPress={onSearchMarkPress}
          onSearchArrowPress={() => trackUmami('search_map_arrow_click')}
          nameTooltips={isDesktop}
          hoveredSub={isDesktop ? hoveredSub : null}
          onSubHover={isDesktop ? setHoveredSub : undefined}
          subTooltipFor={isDesktop ? subTooltipFor : undefined}
          screenWindowRef={screenWindowRef}
          selection={selectionAccounts}
          onSelectionNamePress={openSelectionAccount}
          selectedCommunity={isDesktop ? (relationsModal ? relationsModal.community : openCommunity) : null}
          selectedSub={isDesktop ? (relationsModal ? relationsModal.sub : openSub) : null}
          relationPoints={relationPoints}
          tabRelations={tabRelations}
          relationNames={tabNames}
          nodeSizing={mapSettings.sizeDegree === 'none' ? 'flat' : 'degree'}
          nodeSizes={nodeSizes}
          accountsFrom={mapSettings.accountsFrom}
          degreeQuery={degreeQuery}
          expert={expert}
          onFirstRender={onFirstRender}
          onError={onError}
        />
      ) : null}
      {communities && !showList ? (
        // Les contrôles dans la colonne de 412px, centrée sur un écran large ; le canevas, lui, prend
        // toute la largeur (19/10). La colonne laisse passer les gestes vers la carte.
        <div className={mapColumn}>
          {notices.length > 0 ? (
            // Sous la bascule carte / liste (posée sous la loupe), pour ne pas la recouvrir.
            <div className="pointer-events-none absolute inset-x-0 top-[139px] z-10 flex flex-col items-center gap-2 px-4 desktop:top-20">
              {notices.map((notice) => (
                <MapNotice key={notice}>{notice}</MapNotice>
              ))}
            </div>
          ) : null}
          {/* Échelle Clusters (C5) : en haut à gauche, sur la ligne de la bascule carte / liste — la
              communauté du centre de l'écran (la pilule de la maquette 93:9902, 19/10). */}
          {level === 'cluster' ? (
            // `/discover` : sous la bascule « Carte / Feed », posée là par la page (22/12).
            <div className={clsx('pointer-events-none absolute left-6 z-10 flex flex-col items-start gap-2 desktop:top-12 desktop:left-5', isPublic ? 'top-[146px]' : 'top-[83px]')}>
              {centreCommunity !== null && labelFor(centreCommunity) ? (
                <CommunityPill hue={hueFor(centreCommunity)} name={labelFor(centreCommunity)} />
              ) : null}
            </div>
          ) : null}
          {/* Maquette Réseau 93:11041 : à gauche le badge et ⌖, à droite le sélecteur, au-dessus de la NavTab.
              Le bouton « i » de la maquette est retiré (15/10). */}
          {/* La sheet du « @ » baissée : la barre en bas, les contrôles remontent au-dessus d'elle. */}
          {selectionBar && !isDesktop ? (
            <MapSelectionBar
              count={mapScreenFollowableIds(selection.accounts).filter((id) => selected.has(id)).length}
              onExpand={expandSelection}
              onClose={cancelSelection}
              className="pointer-events-auto absolute inset-x-3 bottom-3 z-20"
            />
          ) : null}
          <div className={clsx('pointer-events-auto absolute left-3 z-10 flex flex-col items-start gap-4 desktop:left-4', selectionBar && !isDesktop ? 'bottom-20' : 'bottom-7 desktop:bottom-5')}>
            {/* Le badge de ma communauté (« ● Jeux », `Badge_Jeux` 93:9893) est retiré, mobile et desktop (13/11). */}
            {/* `/discover` : ni « @ », ni ⌖ (16/11 : retirés, pas grisés). */}
            {publicFeedShown && feedLink ? <FeedFollowControl checked={followFeed} onCheckedChange={setFollowFeed} /> : null}
            {isPublic ? null : <MapOptions
              follow={feedShown ? { checked: followFeed, onCheckedChange: setFollowFeed } : undefined}
              lasso={level === 'network' && onHome}
              onLasso={onLasso}
              onLocalize={() => {
                trackUmami('map_localize_click');
                localize();
              }}
              localizeDisabled={!hasPosition}
            />}
          </div>
          {/* Desktop (DK6, 09/11) : les mêmes boutons, avec le nom de chaque échelle à côté. */}
          {scaleSlot === undefined ? scaleSelector : scaleSlot ? createPortal(scaleSelector, scaleSlot) : null}
          {/* DK5 (Relations, D8) : « Vos relations dans <nom> », dans la partie visible, près de la bulle. */}
          {relationsModal ? (
            <RelationsMapModal
              key={modalKey}
              community={relationsModal.community}
              sub={relationsModal.sub}
              tab={modalTab}
              versionId={versionId}
              anchor={relationsModal.anchor}
              counts={modalPoints && modalPoints.key === modalKey ? modalPoints.counts : null}
              share={modalShare}
              onClose={() => {
                trackUmami('relations_modal_close');
                closeRelationsModal();
              }}
              onSeeAll={() => {
                trackUmami('relations_modal_see_all_click', { community: relationsModal.community, ...(relationsModal.sub ? { sub: relationsModal.sub } : {}) });
                // Une carte de profil ouverte dans le panneau (une ligne, un point de la carte) le
                // couvre : elle se ferme, la liste filtrée se voit (09/11, sur la beta).
                home.profile?.close();
                requestRelationsFilter({ community: relationsModal.community, sub: relationsModal.sub });
                closeRelationsModal();
              }}
              onOpenRow={openRelationsProfile}
              onRetryCounts={() => setPointsRead((value) => value + 1)}
            />
          ) : null}
        </div>
      ) : null}
      {state.status === 'error' ? (
        // Sans version (lue par la page), rejouer l'appel ne sert à rien : on relit la page.
        <MapErrorPanel
          code={state.code}
          publicPage={isPublic}
          onRetry={() => {
            trackUmami('map_load_retry');
            if (version) setReads((value) => value + 1);
            else router.refresh();
          }}
        />
      ) : null}
      {showList ? (
        <CommunityList
          state={cards}
          besidePanel={!panelCollapsed}
          unsupported={unsupported}
          onSeeMap={unsupported ? undefined : seeOnMap}
          onSeeFeed={isPublic ? undefined : seeFeed}
          onOpenInfluencer={isPublic ? undefined : openAccount}
          publicList={isPublic}
          mosaic={mosaic}
          onRetry={() => {
            trackUmami('map_list_retry');
            readCards();
          }}
        />
      ) : null}
      {/* ActionSwitchView (93:6852) sous la loupe de l'en-tête, comme la maquette (93:11040 : 28px
          sous l'en-tête, aligné à droite). Sans WebGL, pas de carte où basculer. */}
      {(communities || view === 'list') && !unsupported && onHome ? (
        <div className={mapColumn}>
          <ActionSwitchView view={view} onSwitch={() => switchView(view === 'map' ? 'list' : 'map')} className="pointer-events-auto absolute top-[83px] right-6 z-20 desktop:top-4 desktop:right-5" />
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {state.status === 'loading' ? t('loading') : state.status === 'ready' ? t('ready', { count: state.communities.length }) : ''}
      </p>
      <MapSelectionSheet
        open={selectionOpen && !selectionCollapsed && !isDesktop}
        onOpenChange={(open) => {
          if (!open) cancelSelection();
        }}
        {...selectionContent}
      />
      {/* Desktop (DK2) : la liste en haut du panneau, sa barre baissée en bas. */}
      {isDesktop && home.slot && selectionInPanel ? createPortal(<MapSelectionPanel {...selectionContent} />, home.slot) : null}
      {isDesktop && home.slot && selectionBar
        ? createPortal(
            <MapSelectionBar
              count={mapScreenFollowableIds(selection.accounts).filter((id) => selected.has(id)).length}
              onExpand={expandSelection}
              onClose={cancelSelection}
              className="mt-auto"
            />,
            home.slot,
          )
        : null}
      <AccountCardSheets sheets={account.sheets} />
      <MeCardSheet
        data={meCard}
        open={meCardOpen}
        onOpenChange={setMeCardOpen}
        onOpenCommunity={openMyCommunity}
        onOpenSub={openMySub}
        onSeeRelations={seeMyRelations}
        onShare={
          invite
            ? () => {
                // « Partager ma position » (10/12) : la sheet de l'invitation, sur ma sous-communauté si j'en ai une.
                trackUmami('invite_mecard_click');
                setMeCardOpen(false);
                invite.openInvite({ scope: meCard?.sub ? 'sub' : 'community', from: 'mecard' });
              }
            : undefined
        }
      />
    </div>
  );
}

/**
 * La carte des communautés. Le mode expert se lit sur l'appareil après le montage (`useMapExpert`, null
 * d'abord) : la carte attend cette lecture (un rendu), puis se remonte s'il change — l'étirement desktop n'est
 * lu qu'une fois, et en mode expert la carte garde l'aspect réel du graphe (Fanny, 18/12), sur toutes les pages
 * de l'app où elle s'affiche. `/discover` : ni attente ni mode expert.
 */
export function CommunityMap(props: Omit<Parameters<typeof CommunityMapView>[0], 'expertStored'>) {
  const expertStored = useMapExpert();
  const isPublic = props.mode === 'public';
  if (!isPublic && expertStored === null) return null;
  const unstretched = !isPublic && expertStored === true;
  return <CommunityMapView key={unstretched ? 'expert' : 'plain'} {...props} expertStored={isPublic ? false : expertStored} />;
}
