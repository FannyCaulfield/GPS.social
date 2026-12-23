'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import DeckGL from '@deck.gl/react';
import { LinearInterpolator, OrthographicView, type Layer, type PickingInfo } from '@deck.gl/core';
import { IconLayer, LineLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { GraphMapCommunity, GraphMapName, GraphMapScreenAccount } from '@/lib/types/graphMap';
import {
  BUBBLE_DOT_ALPHA,
  BUBBLE_FILL_ALPHA,
  BUBBLE_STROKE_ALPHA,
  BUBBLE_STROKE_PX,
  bubbleAt,
  bubbleDots,
  layoutBubbles,
  type MapBubble,
  SELECTED_BUBBLE_STYLE,
  selectionRingSegments,
} from '@/lib/v3/map/bubbles';
import { FALLBACK_RGB, hueRgb, parseCssColor, type RGB } from '@/lib/v3/map/colors';
import { SubTooltip } from './MapControls';
import {
  burstRadius,
  CLUSTER_OVER_ACCOUNTS,
  CLUSTER_STYLE,
  clusterAt,
  HOVERED_CLUSTER_STYLE,
  pullInsideCluster,
  clusterGroups,
  groupAt,
  type ClusterGroup,
  type MapCluster,
} from '@/lib/v3/map/clusters';
import { shapeAt, type ClusterShapes, type Polygon } from '@/lib/v3/map/shapes';
import { accountNamesFade, accountsArrivalAboveFit, accountsFade, accountsRetreat, clampZoom, CLUSTER_LEVEL_ABOVE_FIT, lodAt, MAP_TO_NETWORK_END, MINOR_CLUSTERS_END, nodesOnlyLod, showingAboveFit, withoutBubbles, zoomBoundsBeside, type MapLevel } from '@/lib/v3/map/lod';
import type { MapAccountsFrom } from '@/lib/v3/map/mapSettings';
import {
  bubbleGlide,
  glidedMe,
  graphWindow,
  glidedPosition,
  LABEL_PLACEMENT,
  lodStep,
  mapCharacterSet,
  ME_MAP,
  ME_NETWORK,
  meLabelOffsetPx,
  nearLinesFade,
  NETWORK_MAX_ZOOM_ABOVE_FIT,
  NETWORK_STYLE,
  nodeGrowth,
  sizedNodeAlpha,
  sizedNodeRadius,
  degreeRankScale,
  DEGREE_SIZING,
  PRELOAD_TILE_Z,
  sizedRelationGrowthPx,
  TILE_FAR_MIN_Z,
  positionKey,
  type NodeSizes,
  type NodeSizing,
  SELECTION_STYLE,
  selectionFirst,
  type GraphWindow,
  type MapRelation,
  type MeSpec,
} from '@/lib/v3/map/network';
import { FEED_FOLLOW_DWELL_MS, FEED_FOLLOW_GESTURE_PAUSE_MS, FEED_READING_STYLE, isInFollowZone } from '@/lib/v3/map/feedLink';
import { boundsCenter, cameraOnLayoutChange, cameraTargetFor, fitZoom, focusOfCamera, freshInitialView, interpolateAroundFocus, mapBounds, projectToScreen, rememberedMapView, rememberMapView, toMapSpace, type MapBounds , type MapStretch } from '@/lib/v3/map/view';
import { readTipsState, tipAnchor, TIPS_CHANGE_EVENT } from '@/lib/v3/tips';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { MapController } from './MapController';
import { useEdgeArrow } from './useEdgeArrow';
import { nodesFromFlat, useNetworkTiles, type NodeDatum } from './useNetworkTiles';
import { useVisibleLabels } from './useVisibleLabels';
import { useVisibleRelations } from './useVisibleRelations';

/**
 * Le canevas deck.gl de la carte v3 — port de `DemoCanvas` (branche `enhancement/linkedin_network`,
 * demo-ia), sans le bandeau ni `h-screen` : il remplit son conteneur, et sa taille vient de deck.gl
 * (`onResize`), jamais de `window`. Chargé par `CommunityMap` en import dynamique, sans SSR.
 *
 * La caméra appartient à deck.gl (mode non contrôlé, `initialViewState`) : gestes, élan, bornes du
 * zoom, tout est à lui (14/10 : en mode contrôlé, le zoom devenait chaotique, puis restait
 * bloqué au plus loin — deck.gl 9.4 tient le zoom par axe, `zoomX` / `zoomY`, et la recopie de son
 * état à chaque image se désaccordait). L'app ne lui donne qu'un nouvel état de départ : le cadrage
 * d'ensemble, et les demandes (`request`, une fois par jeton, coupées par prefers-reduced-motion) —
 * glisser vers une bulle tapée (450 ms, même zoom), aller à un point (ma position, ⌖), changer
 * d'échelle (bouton du sélecteur). Elle suit la caméra dans une référence.
 *
 * Pendant un geste, presque rien ne change côté React : les noms, mes relations et « Vous » ont des
 * tailles en pixels ou bornées en pixels (deck.gl les recalcule seul) ; les noms à afficher (sans
 * chevauchement), les tuiles et les traits de près sont choisis hors de React, trois fois par seconde
 * au plus (le filtre de deck.gl masquait tous les noms, 15/10). Deux paliers seulement suivent la caméra :
 * le demi-cran de zoom (anneaux des bulles plus grandes que l'écran) et, entre Δfit 0,6 et 3,5, le
 * dixième de Δfit qui fait glisser les bulles vers leur centroïde, sortir les sous-communautés (C5)
 * puis passer aux comptes.
 *
 * Échelle Carte : une bulle par communauté, le dessin de l'écran Cluster (bubbles.ts) ; un tap dans
 * une bulle ouvre sa communauté. Échelle Réseau (C2, dessin choisi le 15/10, network.ts) :
 * les comptes en poussière — le fond (les plus gros degrés) et les tuiles de la vue
 * (useNetworkTiles) —, les noms (tap → carte de profil), mes relations (disque cerclé si retrouvée,
 * anneau gris sinon), de près les traits de « Vous » vers mes relations retrouvées à l'écran, et
 * « Vous ». Des bulles aux comptes
 * (14/10) : en zoomant, chaque bulle glisse vers le vrai centre de sa communauté, puis
 * s'efface quand les comptes apparaissent ; l'inverse au dézoom.
 *
 * Échelle Clusters (C5, entre les deux, clusters.ts) : en s'effaçant, la bulle d'une communauté
 * laisse sortir ses sous-communautés, qui naissent à son centre et glissent à leur place (le disque
 * où le calcul a posé leurs comptes : le passage aux comptes se fait sans saut) ; à sa couleur ; la
 * communauté du centre de l'écran est nommée en pilule par l'écran
 * (19/10) ; un tap ouvre la fiche de la sous-communauté.
 *
 * Toute position du graphe passe par `toMapSpace` (la carte est tournée d'un quart de tour).
 */

export type CameraRequest =
  /** `show` (desktop, toujours) : à l'échelle qui la montre (`showingAboveFit`) ; sans (mobile) : au même zoom. */
  | { kind: 'community'; community: number; token: number; show?: boolean }
  | { kind: 'point'; target: [number, number]; aboveFit: number; token: number }
  | { kind: 'level'; level: MapLevel; token: number }
  /** C5 : une sous-communauté (fiche ouverte par l'URL, tap) — au moins l'échelle Clusters. */
  | { kind: 'cluster'; key: string; token: number; show?: boolean };

/** Ma position (espace de la carte) et mes relations placées. */
export type MapMe = {
  position: [number, number] | null;
  community: number | null;
  relations: MapRelation[];
};

/**
 * Le compte de `?account=` (« Voir sur la carte → » d'une carte de profil, 04/11), dans l'espace
 * de la carte : sa balise et son nom.
 */
export type MapAccountMark = { key: string; name: string; community: number; position: [number, number] };

/** Desktop (DK4) : un auteur du feed du panneau, dans l'espace de la carte. */
export type MapFeedAuthor = { key: string; label: string; community: number; position: [number, number]; sub?: string | null };
/**
 * Desktop (DK4) : ce que le feed du panneau allume — l'auteur du post lu (halo, point, étiquette,
 * flèche au bord hors de l'écran quand la carte ne le suit pas) ; `labels` : toutes les étiquettes de
 * la page (la planche de lettres ne change qu'avec elle).
 */
export type MapFeedLink = { reading: MapFeedAuthor | null; labels: string[] };

/**
 * Desktop, DK5 : les points des relations de la modale « Vos relations dans <nom> » (coordonnées de
 * la carte, à plat [x0, y0, x1, y1…]) — retrouvées (pleines, à la couleur de la communauté) et à
 * retrouver (anneau gris), le dessin de mes relations à l'échelle Réseau.
 */
export type MapRelationPoints = { key: string; community: number; found: Float32Array; missing: Float32Array };
/** DK7 : la balise d'un compte trouvé par la Recherche (espace de la carte). */
export type MapSearchMark = { key: string; label: string; community: number; position: [number, number] };
/** DK7 : ce que la Recherche du panneau allume (`src/lib/v3/searchMap.ts`). */
export type MapSearch = {
  marks: MapSearchMark[];
  hovered: MapSearchMark | null;
  /** Les communautés allumées, les autres effacées ; [] : rien d'effacé. */
  lit: number[];
  /** Les communautés trouvées : l'anneau pointillé de DK2. */
  rings: number[];
};

/** L'état de départ donné à deck.gl : cadrage, bornes du zoom, et l'animation pour y aller. */
type InitialView = {
  target: [number, number, number];
  zoom: number;
  minZoom: number;
  maxZoom: number;
  transitionDuration?: number;
  transitionInterpolator?: LinearInterpolator;
  transitionEasing?: (t: number) => number;
};

type Size = { width: number; height: number };
type Dot = { position: [number, number]; px: number; id: number };
type Label = { id: number; position: [number, number]; text: string };

/** Les noms des communautés (échelle Carte ; à tous les zooms en mode expert, où ils se touchent). */
const BUBBLE_LABEL_LAYER_ID = 'v3-map-bubble-labels';
type NameDatum = GraphMapName & { p: [number, number]; x: number; y: number; text: string };
/** L'infobulle d'un nom survolé (desktop, DK3) : un nom de la carte ou de la sélection « @ ». */
type TooltipName = { key: string; name: string; avatarUrl?: string | null; community: number | null };
/** Un compte de la sélection « @ » (espace de la carte), son nom à côté de son anneau. */
type SelectionName = { account: GraphMapScreenAccount; key: string; p: [number, number]; x: number; y: number; text: string };
/** DK7 : une balise de la Recherche, à sa place glissée (espace de la carte). */
type SearchPoint = { key: string; community: number; p: [number, number]; x: number; y: number; text: string };
/** Un nom de sous-communauté à placer (C5) : au centre de sa bulle, à sa place finale. */
type ClusterLabel = { key: string; community: number; x: number; y: number; text: string };
/** Une bulle de sous-communauté telle qu'elle est dessinée au palier courant (sortie comprise). */
type DrawnCluster = MapCluster;
/** Essai des flaques : un morceau de flaque, à la couleur de sa communauté. */
type ClusterShape = { community: number; polygon: Polygon };

const VIEW_ID = 'v3-map';
/** Glissement vers une bulle tapée : court, sans zoom (14/10 : moins d'effet). */
const TRANSITION_MS = 450;
/** Aller à ma position ou changer d'échelle : un peu plus long, le zoom change. */
const ZOOM_TRANSITION_MS = 700;
/** L'échelle Réseau choisie au bouton : juste après la fin du fondu. */
const NETWORK_LEVEL_ABOVE_FIT = MAP_TO_NETWORK_END + 0.4;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const alpha = (share: number) => Math.round(share * 255);
/** Taille des noms des bulles, en pixels (Fragment Mono 16 px, `--text-body`). */
const LABEL_PX = 16;
/** Résolution plafonnée : au-delà de 2×, des aplats de couleur ne gagnent rien et coûtent cher. */
const MAX_DEVICE_PIXELS = 2;
const zoomStep = (zoom: number) => Math.floor(zoom * 2);
/**
 * Noms et « Vous » : couleur pleine du texte (`--color-text-on-bg` : bleu nuit en light, blanc en
 * dark) et un contour de la couleur du fond qui les détache des points (15/10 : plus de
 * contraste, light et dark ; avant : `--color-text-on-bg-muted` à 75 %).
 */
const NAME_OUTLINE = 4;
const NAMES_LAYER_ID = 'v3-map-names';
/** Les noms des comptes de la sélection « @ » (06/11) : gardés au dézoom, comme leurs anneaux. */
const SELECTION_NAMES_LAYER_ID = 'v3-map-selection-names';
/** DK5 : les points des personnes de l'onglet ouvert de Relations (survol : infobulle ; tap : carte de profil). */
const TAB_LAYER_PREFIX = 'v3-map-tab-';
/** Les couches de la balise d'un compte (`?account=`, 04/11) : un tap rouvre sa carte de profil. */
const ACCOUNT_LAYER_PREFIX = 'v3-map-account-';
/** « Vous » (03/12) : son point et son nom ouvrent la carte « Vous êtes ici ». */
const ME_LAYER_PREFIX = 'v3-map-me-';
/**
 * La flèche au bord vers la balise hors de l'écran (desktop, DK3) : un disque à la couleur de sa
 * communauté, la flèche `ArrowRight` (Phosphor, bold) dedans, à la couleur du fond.
 */
const ARROW_LAYER_PREFIX = 'v3-map-edge-arrow-';
/** La flèche vers l'auteur du post lu (desktop, DK4) : le même dessin, à la couleur de sa communauté. */
const FEED_ARROW_LAYER_PREFIX = 'v3-map-feed-arrow-';
/** Les couches des auteurs du feed (DK4) : non touchables (un clic passe à la bulle dessous). */
const FEED_LAYER_PREFIX = 'v3-map-feed-';
/** Les balises des comptes trouvés par la Recherche du panneau (DK7) : un clic ouvre la carte de profil. */
const SEARCH_LAYER_PREFIX = 'v3-map-search-';
/** La flèche vers la balise de la ligne survolée de la Recherche (DK7), hors de l'écran. */
const SEARCH_ARROW_LAYER_PREFIX = 'v3-map-search-arrow-';
/** Le halo de la balise de la ligne survolée (DK7, D9) : plus large que celui de « Vous ». */
const SEARCH_HOVER_HALO = { px: 30, alpha: 0.3 };
const ARROW_DISC_PX = 16;
const ARROW_ICON_PX = 18;
const ARROW_OUTLINE_PX = 2;
/** Le glissement de la flèche entre deux lectures de la caméra (300 ms) : sur le GPU, sans React. */
const ARROW_TRANSITION_MS = 300;
const ARROW_ICON = {
  id: 'arrow-right',
  url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="64" height="64"><path fill="#fff" d="M224.49,136.49l-72,72a12,12,0,0,1-17-17L187,140H40a12,12,0,0,1,0-24H187L135.51,64.48a12,12,0,0,1,17-17l72,72A12,12,0,0,1,224.49,136.49Z"/></svg>',
  )}`,
  width: 64,
  height: 64,
  mask: true,
};
/** L'infobulle d'un nom survolé (desktop, DK3) : à droite et au-dessus du pointeur. */
const TOOLTIP_OFFSET_PX = 14;
/** Lettres des noms et de « Vous » : 32 px suffisent pour du texte de 16 à 24 px (planche 4 fois plus petite qu'à 64). */
const NAME_FONT = { sdf: true, fontSize: 32, buffer: 6 };
const CLUSTER_LABELS_LAYER_ID = 'v3-map-cluster-labels';
/** Contour des noms de sous-communauté : ils passent sur le voile du bruit et les traits. */
const CLUSTER_LABEL_OUTLINE = 3;
/** La communauté du centre de l'écran (dessin `pilule`) : relue trois fois par seconde au plus. */
const CENTRE_POLL_MS = 300;
/** Le nom commence à droite du point. */
const NAME_OFFSET_PX = 10;
/** Losanges de mes relations (looks `poussiere`, `hexagones`) : SVG blancs coloriés par deck.gl. */

export type MapCanvasProps = {
  communities: GraphMapCommunity[];
  /** `graph.versions.id` : URL des tuiles. */
  versionId: number;
  /** Le fond (GET /api/graph/v3/map/base), à plat, coordonnées du graphe ; null : pas encore lu. */
  baseNodes: number[] | null;
  /** Les noms consentis, coordonnées du graphe ; null : pas encore lus ou en échec. */
  names: GraphMapName[] | null;
  /** Où en est la lecture des noms (compteur `?perf=1`) : « … », ou le code d'erreur. */
  namesStatus: string;
  /**
   * C5 — les sous-communautés de la version (espace de la carte), lues après le premier dessin ;
   * null : pas encore lues ou illisibles ; vide : la version n'en a pas (pas d'échelle Clusters).
   */
  clusters: MapCluster[] | null;
  /**
   * Essai des flaques (`?forme=flaques`, 21/10) : à l'échelle Clusters, ces formes à la place
   * des disques (mêmes fondus, noms dans la flaque, tap dans la flaque) ; null : les disques.
   */
  clusterShapes?: ClusterShapes | null;
  /** Nom d'une sous-communauté (catalogue) ; null : sans nom, la bulle s'affiche sans nom. */
  subLabelFor: (key: string) => string | null;
  /** Tap sur une bulle de sous-communauté. */
  /** `screen` : où l'on a cliqué, en pixels du canevas (la modale de Relations se pose à côté, DK5). */
  onClusterPress: (key: string, community: number, screen?: [number, number]) => void;
  /** Desktop (DK2, 05/11) : un clic ailleurs sur la carte, aux échelles Carte et Clusters (ni bulle, ni nom, ni balise). */
  onEmptyPress?: () => void;
  /** La communauté au centre de l'écran à l'échelle Clusters (null : aucune) : sa pilule. */
  onCentreCommunity?: (community: number | null) => void;
  me: MapMe | null;
  /** « Vous ». */
  meLabel: string;
  /**
   * Le tutoriel (10/12) : poser sur « Vous » le repère de l'astuce
   * `map_you` (un point invisible qui suit la caméra), tant que l'astuce n'a pas été vue.
   */
  meTip?: boolean;
  /** `/discover` (22/12) : le repère de l'astuce `discover_map` sur une communauté de la carte, tant qu'elle n'a pas été vue. */
  communityTip?: boolean;
  /** Nom affiché d'une communauté (catalogue de la version, C6). */
  labelFor: (community: number) => string;
  /** Teinte d'une communauté (catalogue, C6) ; null : couleur neutre. */
  hueFor: (community: number) => number | null;
  /** Libellé accessible du bouton d'une communauté. */
  bubbleLabelFor: (name: string) => string;
  /** Libellé accessible de la carte. */
  label: string;
  request: CameraRequest | null;
  /**
   * Desktop (DK1) : la largeur, en pixels, couverte à droite par le panneau de l'accueil (0 sur
   * mobile). Le cadrage tient dans ce qui reste visible ; les glissements, le centre de l'écran
   * (`groupAt`) et la fenêtre du « @ » visent le centre de cette partie (`cameraTargetFor`).
   */
  rightInset?: number;
  /**
   * Desktop (17/11) : la largeur à droite que le calcul des échelles retire du canevas — fixe (0 :
   * le canevas entier), pour que le panneau qui se déplie ou se replie (changer d'onglet) ne change ni le
   * zoom, ni l'échelle, ni l'endroit regardé. Absent : `rightInset` (mobile, `/discover`).
   */
  fitInset?: number;
  /**
   * La clé sous laquelle la vue est gardée en mémoire (17/11 : revenir sur l'onglet retrouve la vue
   * laissée ; `rememberMapView`) ; null : pas de mémoire, la vue d'ensemble à chaque montage.
   */
  viewMemoryKey?: string | null;
  /**
   * Le texte de la carte agrandi (17/11, surtout sur desktop) : les noms des
   * communautés, des sous-communautés et des comptes, « Vous » et les balises, multipliés par ce facteur —
   * leur placement sans chevauchement (`useVisibleLabels`) mesure la même taille. 1 : les tailles d'avant.
   */
  textScale?: number;
  /**
   * La rotation et l'étirement de la carte (frame.ts ; un facteur seul = tournée, étirée en largeur) : les données
   * reçues sont déjà converties (CommunityMap), la carte convertit pareil ce qu'elle lit elle-même (fond, tuiles,
   * noms) et défait la conversion pour la fenêtre du « @ ». Par défaut : tournée, sans étirement.
   */
  stretch?: MapStretch;
  /** L'échelle change (au zoom ou par une demande). */
  onLevelChange?: (level: MapLevel) => void;
  /** Thème appliqué : couleurs et police se relisent quand il change. */
  theme: string | null;
  reducedMotion: boolean;
  onCommunityPress: (community: number, screen?: [number, number]) => void;
  /** Tap sur un nom de compte. */
  onNamePress: (name: GraphMapName) => void;
  /**
   * Le compte de `?account=` (04/11) : une balise à sa place, le dessin de « Vous » à la couleur de
   * sa communauté, et son nom (retiré des autres noms) ; null : aucun.
   */
  account?: MapAccountMark | null;
  /** Tap sur la balise du compte (ou son nom). */
  onAccountPress?: () => void;
  /** Tap sur « Vous » (son point ou son nom, 03/12) : la carte « Vous êtes ici » ; absent, « Vous » ne se touche pas. */
  onMePress?: () => void;
  /**
   * Desktop (DK3) : la balise hors de la partie visible a sa flèche au bord, dans sa direction ; un
   * clic fait glisser la carte vers elle, à la même échelle. La carte ne bouge jamais d'elle-même.
   */
  accountArrow?: boolean;
  /** Un clic sur la flèche (Umami), avant le glissement. */
  onAccountArrowPress?: () => void;
  /** Desktop (DK4) : les auteurs du feed du panneau ; null : rien d'allumé. */
  feedLink?: MapFeedLink | null;
  /**
   * Desktop (DK4, « Suivre la lecture », 06/11) : la carte glisse vers l'auteur du post lu, à
   * la même échelle, quand il reste lu `FEED_FOLLOW_DWELL_MS` ; pas juste après un geste sur la
   * carte. Éteint : la carte ne bouge pas, la flèche au bord dit où il est.
   */
  followFeed?: boolean;
  /** Un clic sur la flèche vers l'auteur du post lu (Umami), avant le glissement. */
  onFeedArrowPress?: () => void;
  /**
   * Desktop (DK3) : à l'échelle Réseau, survoler un nom montre une infobulle (photo, nom), qui part
   * dès que la carte bouge ; un clic ouvre sa carte de profil (`onNamePress`).
   */
  nameTooltips?: boolean;
  /**
   * Le « @ » (C3) : la carte y range une fonction qui rend ce qui est à l'écran, en coordonnées du
   * GRAPHE (rotation inverse : `graphWindow`), lue au moment de l'appui ; null avant la taille.
   */
  screenWindowRef?: MutableRefObject<(() => GraphWindow | null) | null>;
  /**
   * Les comptes de la sélection « @ » (coordonnées du graphe), entourés tant que la sheet est ouverte,
   * leur nom à côté jusqu'à l'échelle Clusters (06/11 : ceux qui ont la place, les autres en
   * zoomant) ; à l'échelle Réseau, leurs noms passent avant les autres.
   */
  selection?: readonly GraphMapScreenAccount[] | null;
  /** Un tap sur le nom d'un compte de la sélection : sa carte de profil, comme une ligne de la liste. */
  onSelectionNamePress?: (account: GraphMapScreenAccount) => void;
  /**
   * Desktop (DK2) : la communauté choisie sur l'accueil (`?community=`) — sa bulle allumée, un anneau
   * pointillé, les autres effacées (`SELECTED_BUBBLE_STYLE`) ; à l'échelle Clusters, les
   * sous-communautés des autres communautés effacées. null (mobile, ou rien de choisi) : le dessin
   * d'aujourd'hui.
   */
  selectedCommunity?: number | null;
  /** Desktop (DK2) : la sous-communauté choisie (`&sub=`), allumée et cerclée à l'échelle Clusters. */
  selectedSub?: string | null;
  /**
   * Desktop (DK6, esquisse D7) : la sous-communauté survolée — sa pilule dans la fiche du panneau, ou
   * sa bulle sur la carte — contour clair, fond plus franc (`HOVERED_CLUSTER_STYLE`), à l'échelle
   * Clusters seulement (à l'échelle Carte, ses bulles ne se voient pas).
   */
  hoveredSub?: string | null;
  /** Desktop (DK6) : la bulle de sous-communauté sous le pointeur (null en sortant, ou dès que la carte bouge). */
  onSubHover?: (key: string | null) => void;
  /**
   * Desktop (DK6) : l'infobulle d'une bulle de sous-communauté survolée (nom, taille, part de mon réseau
   * quand elle est lue) ; null : pas d'infobulle pour cette clé. Absent : aucune.
   */
  subTooltipFor?: (key: string) => { title: string; lines: string[] } | null;
  /** Desktop, DK5 : les points des relations de la modale ouverte ; null : aucun. */
  relationPoints?: MapRelationPoints | null;
  /**
   * Desktop, DK7 (esquisse D9) : la Recherche du panneau — les balises des comptes trouvés (le dessin
   * de « Vous » à la couleur de leur communauté, leur nom placé sans chevauchement), celle de la ligne
   * survolée avec un halo et sa flèche au bord hors de l'écran, l'anneau des communautés trouvées, les
   * autres bulles effacées. null : rien.
   */
  search?: MapSearch | null;
  /** Un clic sur la balise d'un compte trouvé (sa clé) : sa carte de profil dans le panneau. */
  onSearchMarkPress?: (key: string) => void;
  /** Un clic sur la flèche vers la ligne survolée (Umami), avant le glissement. */
  onSearchArrowPress?: () => void;
  /**
   * Desktop, DK5 (06/11) : les personnes de l'onglet ouvert de Relations (Suivi, Vous suit, Lien
   * mutuel ; 20 000 au plus), dans l'espace de la carte ; le dessin de mes relations, à toutes les
   * échelles, chacune décalée comme sa bulle à l'échelle Carte. null : aucune.
   */
  tabRelations?: MapRelation[] | null;
  /**
   * Desktop, DK5 (06/11 et 09/11) : les noms des relations de l'onglet (les plus influentes,
   * 1 000 au plus ; coordonnées du graphe) — rien n'est écrit sur la carte : au survol d'un de leurs
   * points, l'infobulle (photo, nom) ; un tap ouvre la carte de profil.
   */
  relationNames?: GraphMapName[] | null;
  /**
   * `/admin` (13/11) : les nœuds seulement, à tous les zooms — l'échelle Réseau sans les
   * bulles des communautés ni des sous-communautés ; les balises (`search`) à leur vraie place.
   * Absent : la carte de l'app, inchangée.
   */
  nodesOnly?: boolean;
  /**
   * `/admin` › Réglages › La carte (réunion du 17/12, `mapSettings.ts`) : la taille des comptes selon le
   * degré (`degree` ; absent : `flat`, la carte d'avant), l'échelle où ils apparaissent (`clusters` : dès
   * les sous-communautés, par-dessus leurs bulles ; absent : `network`), le degré demandé aux tuiles
   * (`&deg=bm` ; absent : le degré Twitter).
   */
  nodeSizing?: NodeSizing;
  /** Les rayons des plus petits et des plus gros comptes à l'arrivée (`/admin` › La carte, 18/12). */
  nodeSizes?: NodeSizes;
  accountsFrom?: MapAccountsFrom;
  degreeQuery?: string;
  /**
   * Le mode expert (réunion du 17/12, Réglages, sur l'appareil) : la carte sans bulles, les comptes à tous
   * les zooms, les noms des communautés au milieu de leurs points (un tap sur un nom ouvre sa fiche).
   */
  expert?: boolean;
  /** Premier rendu deck.gl avec les bulles posées. */
  onFirstRender: () => void;
  /** WebGL refusé ou contexte perdu. */
  onError: () => void;
};

/**
 * L'interpolateur des glissements avec zoom. deck.gl 9.4 range le zoom d'une `OrthographicView` dans
 * `zoomX` / `zoomY` et ignore `zoom` dès qu'ils sont là (le contrôleur les pose à chaque `setProps`) :
 * un interpolateur sur `zoom` laissait le zoom sauter d'un coup à sa valeur d'arrivée, et seule la
 * caméra glissait — de côté sur desktop (05/11, sur la beta, à partir du 2e changement
 * d'échelle : le 1er saute sans transition). On interpole donc `zoomX` / `zoomY` ensemble, et l'étape
 * est calculée autour du centre de la partie visible (`interpolateAroundFocus`) ; sans panneau
 * (mobile), une interpolation linéaire.
 */
function zoomOf(props: Record<string, unknown>): number | null {
  const value = props.zoomX ?? props.zoom;
  if (typeof value === 'number') return value;
  return Array.isArray(value) && typeof value[0] === 'number' ? value[0] : null;
}

class FocusInterpolator extends LinearInterpolator {
  constructor(private readonly rightInset: number) {
    super({ transitionProps: ['target', 'zoomX', 'zoomY'] });
  }

  interpolateProps(startProps: Record<string, unknown>, endProps: Record<string, unknown>, t: number): Record<string, unknown> {
    const startZoom = zoomOf(startProps);
    const endZoom = zoomOf(endProps);
    if (!Array.isArray(startProps.target) || !Array.isArray(endProps.target) || startZoom === null || endZoom === null) {
      return super.interpolateProps(startProps, endProps, t);
    }
    const step = interpolateAroundFocus(
      { target: startProps.target as number[], zoom: startZoom },
      { target: endProps.target as number[], zoom: endZoom },
      t,
      this.rightInset,
    );
    return { target: step.target, zoomX: step.zoom, zoomY: step.zoom, zoom: step.zoom };
  }
}

export function MapCanvas({
  communities,
  versionId,
  baseNodes,
  names,
  namesStatus,
  clusters,
  clusterShapes = null,
  subLabelFor,
  onClusterPress,
  onEmptyPress,
  onCentreCommunity,
  me,
  meLabel,
  meTip = false,
  communityTip = false,
  labelFor,
  hueFor,
  bubbleLabelFor,
  label,
  request,
  rightInset = 0,
  fitInset,
  viewMemoryKey = null,
  textScale = 1,
  stretch = 1,
  onLevelChange,
  theme,
  reducedMotion,
  onCommunityPress,
  onNamePress,
  account = null,
  onAccountPress,
  onMePress,
  accountArrow = false,
  onAccountArrowPress,
  feedLink = null,
  followFeed = false,
  onFeedArrowPress,
  nameTooltips = false,
  screenWindowRef,
  selection = null,
  onSelectionNamePress,
  selectedCommunity = null,
  selectedSub = null,
  hoveredSub = null,
  onSubHover,
  subTooltipFor,
  relationPoints = null,
  search = null,
  onSearchMarkPress,
  onSearchArrowPress,
  tabRelations = null,
  relationNames = null,
  nodesOnly = false,
  nodeSizing = 'flat',
  nodeSizes = DEGREE_SIZING,
  accountsFrom = 'network',
  degreeQuery = '',
  expert = false,
  onFirstRender,
  onError,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  // La caméra appartient à deck.gl (mode non contrôlé) : l'app ne lui donne qu'un état de départ
  // et lit où elle en est, sans état React.
  const [initialView, setInitialView] = useState<InitialView | null>(null);
  const viewRef = useRef<{ target: [number, number, number]; zoom: number } | null>(null);
  const userMovedRef = useRef(false);
  /** Le dernier geste sur la carte (DK4 : « Suivre la lecture » ne la reprend pas juste après). */
  const lastGestureAtRef = useRef(0);
  /**
   * Le pointeur est sur la carte (DK4, 06/11 : en défilant, la carte qui suit bougeait sous la
   * souris, on ne pouvait plus cliquer sur un autre point) : la carte ne suit pas la lecture tant
   * qu'on y est ; elle reprend au post lu suivant, pas en la quittant.
   */
  const pointerOnMapRef = useRef(false);
  /** La carte déplacée à la main depuis le post lu (DK4) : elle ne le suit plus, la flèche dit où il est. */
  const followTakenOverRef = useRef(false);
  const reportedRef = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  /**
   * Un shader refusé par le pilote graphique (vieille tablette Android, 10/11) : luma.gl le dit à
   * l'appareil, jamais à deck.gl, dont `onError` ne voit que le contexte perdu. Sans ce relais, la
   * carte restait vide sous la fenêtre de débogage de luma.gl, plein écran. La vue Liste prend la
   * place, comme sans WebGL 2. Lu une fois, à la création de l'appareil.
   */
  const deviceProps = useMemo(
    () => ({
      debugShaders: 'never' as const,
      onError: (error: Error) => {
        console.error('[map] WebGL :', error.message);
        onErrorRef.current();
        return true;
      },
    }),
    [],
  );

  // Desktop : le rayon des bulles ne suit pas l'étirement (bubbles.ts, `centroidSpan`).
  const bubbles = useMemo(() => layoutBubbles(communities, stretch), [communities, stretch]);
  const bounds = useMemo(() => mapBounds(bubbles), [bubbles]);
  // La taille du texte de la carte (desktop : agrandie, `textScale`), en pixels.
  const textPx = useCallback((px: number) => Math.round(px * textScale), [textScale]);
  // `fit` : la référence des échelles (Δfit, le LOD), sur une largeur fixe ; `viewFit` : la vue d'ensemble
  // de la partie visible (le panneau de droite retiré). Égaux sur mobile et sur `/discover`.
  const scaleInset = fitInset ?? rightInset;
  const fit = useMemo(() => (bounds && size ? fitZoom(bounds, Math.max(size.width - scaleInset, 1), size.height) : null), [bounds, size, scaleInset]);
  const viewFit = useMemo(() => (bounds && size ? fitZoom(bounds, Math.max(size.width - rightInset, 1), size.height) : null), [bounds, size, rightInset]);
  // C2 : le plafond de C1 (8 fois) est levé, l'échelle Réseau va jusqu'à 128 fois.
  const limits = useMemo(
    () => (fit === null || viewFit === null ? null : zoomBoundsBeside(fit, viewFit, NETWORK_MAX_ZOOM_ABOVE_FIT)),
    [fit, viewFit],
  );
  const interpolator = useMemo(() => new LinearInterpolator({ transitionProps: ['target'] }), []);
  // Glissement avec zoom : le centre de la partie visible est interpolé, pas la caméra (desktop :
  // sinon la carte partait de côté en changeant d'échelle ; `interpolateAroundFocus`).
  const zoomInterpolator = useMemo(() => new FocusInterpolator(rightInset), [rightInset]);
  const views = useMemo(() => [new OrthographicView({ id: VIEW_ID })], []);

  // Vue d'ensemble au premier cadrage — ou la vue gardée de cette carte (17/11 : revenir sur
  // l'onglet la retrouve). Ensuite (`cameraOnLayoutChange`) : la fenêtre redimensionnée recadre tant que
  // la personne n'a pas bougé la carte ; le panneau de droite qui se déplie ou se replie ne recadre
  // jamais — la vue reste (le zoom, l'endroit regardé), seules les bornes du zoom sont réajustées.
  const framedRef = useRef<{ width: number; height: number; bounds: MapBounds } | null>(null);
  useEffect(() => {
    if (!bounds || !size || viewFit === null || !limits) return;
    const layout = { width: size.width, height: size.height, bounds };
    const remembered = framedRef.current === null ? rememberedMapView(viewMemoryKey) : null;
    if (remembered) {
      // Une vue gardée : posée comme si la personne venait de la quitter (deck.gl ne la rapporte pas).
      framedRef.current = layout;
      userMovedRef.current = true;
      const zoom = clampZoom(remembered.zoom, limits);
      viewRef.current = { target: remembered.target, zoom };
      setInitialView({ target: remembered.target, zoom, ...limits });
      followCamera(zoom);
      return;
    }
    setInitialView((previous) => {
      const current = viewRef.current ?? (previous ? { target: previous.target, zoom: previous.zoom } : null);
      if (cameraOnLayoutChange(framedRef.current, layout, current !== null, userMovedRef.current) === 'frame') {
        framedRef.current = layout;
        const [x, y] = cameraTargetFor(boundsCenter(bounds), viewFit, rightInset);
        return { target: [x, y, 0], zoom: viewFit, ...limits };
      }
      return { target: current!.target, zoom: clampZoom(current!.zoom, limits), ...limits };
    });
    // `followCamera` change avec `fit` : il n'est lu que pour la vue gardée, au premier cadrage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, size, viewFit, limits, rightInset, viewMemoryKey]);
  // La vue de cette carte, gardée pour le prochain montage (l'onglet quitté, la vue Liste).
  useEffect(() => {
    if (!viewMemoryKey) return;
    return () => {
      if (viewRef.current) rememberMapView(viewMemoryKey, viewRef.current);
    };
  }, [viewMemoryKey]);

  // Paliers qui suivent la caméra (les seuls états React qui changent pendant un geste) : le
  // demi-cran de zoom (anneaux), et le dixième de Δfit dans la bande glissement + fondu.
  const [step, setStep] = useState<number | null>(null);
  const stepRef = useRef<number | null>(null);
  const [lod, setLod] = useState<number>(lodStep(0));
  const lodRef = useRef<number>(lod);
  // L'échelle (Carte, Clusters, Réseau) : prévenir d'un changement, lu ici dans le suivi de la
  // caméra — aussi après un saut sans transition, que deck.gl ne rapporte pas (le premier appui
  // sur le sélecteur avant tout geste : le zoom changeait, le bouton allumé restait « Carte »).
  // Sans sous-communautés, pas d'échelle Clusters (lod.ts).
  const hasClusters = Boolean(clusters && clusters.length > 0);
  const levelRef = useRef<MapLevel | null>(null);
  const onLevelChangeRef = useRef(onLevelChange);
  onLevelChangeRef.current = onLevelChange;
  const followCamera = useCallback(
    (zoom: number) => {
      const nextStep = zoomStep(zoom);
      if (nextStep !== stepRef.current) {
        stepRef.current = nextStep;
        setStep(nextStep);
      }
      if (fit !== null) {
        const nextLod = lodStep(zoom - fit);
        if (nextLod !== lodRef.current) {
          lodRef.current = nextLod;
          setLod(nextLod);
        }
        const nextLevel = (nodesOnly ? nodesOnlyLod(zoom - fit) : lodAt(zoom - fit, hasClusters)).level;
        if (nextLevel !== levelRef.current) {
          levelRef.current = nextLevel;
          onLevelChangeRef.current?.(nextLevel);
        }
      }
    },
    [fit, hasClusters, nodesOnly],
  );
  useEffect(() => {
    if (initialView && !viewRef.current) followCamera(initialView.zoom);
  }, [initialView, followCamera]);

  // Le « @ » : ce qui est à l'écran, lu dans la caméra au moment de l'appui (aucun état React).
  useEffect(() => {
    if (!screenWindowRef) return;
    screenWindowRef.current = () => {
      // Sans geste depuis le dernier état de départ, deck.gl n'a rien rapporté : c'est cet état.
      // Desktop : ce qui est visible à gauche du panneau seulement.
      const view = viewRef.current ?? initialView;
      return view && size
        ? graphWindow(focusOfCamera(view.target, view.zoom, rightInset), view.zoom, Math.max(size.width - rightInset, 1), size.height, stretch)
        : null;
    };
    return () => {
      screenWindowRef.current = null;
    };
  }, [screenWindowRef, size, initialView, rightInset, stretch]);

  // Niveau de détail quantifié : glissement des bulles, sortie des sous-communautés (C5), puis
  // fondu vers Réseau (`hasClusters` : plus haut, avec le suivi de la caméra).
  const aboveFit = lod / 10;
  // Mode expert : les bulles à leur vraie place (les noms des communautés au milieu de leurs points).
  const glide = expert ? 1 : bubbleGlide(aboveFit);
  const lodNow = nodesOnly ? nodesOnlyLod(aboveFit) : expert ? withoutBubbles(lodAt(aboveFit, hasClusters)) : lodAt(aboveFit, hasClusters);
  const { mapFade, clusterFade, clusterBurst, minorFade, networkFade } = lodNow;
  const networkActive = networkFade > 0.01;
  // Les comptes (17/12) : avec l'échelle Réseau, dès les sous-communautés (`/admin`), ou toujours (expert).
  const accountsOptions = { accountsFrom, expert: expert && !nodesOnly, hasClusters };
  const nodesFade = nodesOnly ? networkFade : accountsFade(lodNow, accountsOptions);
  const nodesActive = nodesFade > 0.01;
  const nodesArrival = accountsArrivalAboveFit(accountsOptions);
  // Les noms des comptes (Fanny, 18/12) : en même temps que les comptes quand ceux-ci paraissent dès les
  // sous-communautés ; sinon (et en mode expert) avec l'échelle Réseau, comme avant.
  const namesFade = nodesOnly ? networkFade : accountNamesFade(lodNow, accountsOptions);
  const namesActive = namesFade > 0.01;
  // Par-dessus les bulles des sous-communautés quand ils les rejoignent (pas en mode expert : sans bulles,
  // les comptes restent sous les noms des communautés).
  const nodesOverBubbles = accountsFrom === 'clusters' && !expert && !nodesOnly;
  // … et en retrait par-dessus elles, à moitié pâles jusqu'à l'échelle Réseau (Fanny, 18/12).
  const nodesRetreat = nodesOnly ? 1 : accountsRetreat(lodNow, accountsOptions);
  // Vus de loin (sous-communautés, expert) : les tuiles du niveau 2, qui couvrent l'écran.
  const tileMinZ = nodesOverBubbles || (expert && !nodesOnly) ? TILE_FAR_MIN_Z : undefined;
  const clusterActive = clusterFade > 0.01;

  // Demandes de caméra : une fois par jeton.
  const lastTokenRef = useRef<number | null>(null);
  useEffect(() => {
    if (!request || !limits || fit === null || !bounds || request.token === lastTokenRef.current) return;
    // `focus` : le point à mettre au centre de la partie visible (le centre du canevas sur mobile).
    let focus: [number, number];
    let zoom: number;
    let zooms = false;
    if (request.kind === 'cluster') {
      const cluster = clusters?.find((c) => c.key === request.key);
      if (!cluster) return;
      // Vers la sous-communauté à sa place, à l'échelle Clusters au moins (plus près : on reste) ;
      // une petite (sous le seuil) n'apparaît qu'en zoomant : assez près pour qu'elle se voie.
      focus = [cluster.x, cluster.y];
      const current = viewRef.current?.zoom ?? fit;
      const needed = cluster.minor ? MINOR_CLUSTERS_END + 0.1 : CLUSTER_LEVEL_ABOVE_FIT;
      // Desktop (`show`) : l'échelle Clusters, même si l'on était plus près (à l'échelle Réseau).
      const shown = request.show ? showingAboveFit(cluster.minor ? 'minor-cluster' : 'cluster', current - fit, hasClusters) : null;
      zoom = clampZoom(shown !== null ? fit + shown : Math.max(current, fit + needed), limits);
      zooms = zoom !== current;
    } else if (request.kind === 'community') {
      const bubble = bubbles.find((b) => b.id === request.community);
      if (!bubble) return;
      // Vers la bulle telle qu'elle est dessinée à ce zoom (écartée ou déjà sur son centroïde) ;
      // essai des flaques : vers sa flaque (le point de son nom).
      // Desktop (`show`) : l'échelle où ses bulles se voient (la bulle à sa place de ce zoom-là).
      const current = viewRef.current?.zoom ?? fit;
      const shown = request.show ? showingAboveFit('community', current - fit, hasClusters) : null;
      zoom = clampZoom(shown !== null ? fit + shown : current, limits);
      zooms = zoom !== current;
      const [x, y] = clusterShapes?.communityLabelAt.get(request.community)
        ?? glidedPosition(bubble, bubbleGlide(zoom - fit));
      focus = [x, y];
    } else if (request.kind === 'point') {
      focus = [request.target[0], request.target[1]];
      zoom = clampZoom(fit + request.aboveFit, limits);
      zooms = true;
    } else if (request.level === 'cluster') {
      // Zoom sur ce qui est au centre de la partie visible.
      focus = viewRef.current ? focusOfCamera(viewRef.current.target, viewRef.current.zoom, rightInset) : boundsCenter(bounds);
      zoom = clampZoom(fit + CLUSTER_LEVEL_ABOVE_FIT, limits);
      zooms = true;
    } else if (request.level === 'map') {
      // La vue d'ensemble de ce qui est visible (desktop : à gauche du panneau déplié).
      focus = boundsCenter(bounds);
      zoom = viewFit ?? fit;
      zooms = true;
    } else {
      focus = viewRef.current ? focusOfCamera(viewRef.current.target, viewRef.current.zoom, rightInset) : boundsCenter(bounds);
      zoom = clampZoom(fit + NETWORK_LEVEL_ABOVE_FIT, limits);
      zooms = true;
    }
    const target: [number, number, number] = [...cameraTargetFor(focus, zoom, rightInset), 0];
    lastTokenRef.current = request.token;
    userMovedRef.current = true;
    // `freshInitialView` : la même vue redemandée (la vue d'ensemble deux fois) passe quand même.
    const nextView: InitialView = reducedMotion || !viewRef.current
      ? { target, zoom, ...limits }
      : {
          target,
          zoom,
          ...limits,
          transitionDuration: zooms ? ZOOM_TRANSITION_MS : TRANSITION_MS,
          transitionInterpolator: zooms ? zoomInterpolator : interpolator,
          transitionEasing: easeInOutCubic,
        };
    setInitialView((previous) => freshInitialView(previous, nextView));
    // Un saut sans transition (carte qui vient de se monter, `?focus=` ou `&sub=` à l'arrivée ;
    // mouvement réduit) : deck.gl prend la vue sans rien rapporter (pas d'onViewStateChange). La
    // caméra suivie est donc posée ici, sinon les noms des sous-communautés, les tuiles et les noms
    // de la carte, qui la lisent dans `viewRef`, attendaient le premier geste.
    if (reducedMotion || !viewRef.current) {
      viewRef.current = { target, zoom };
      followCamera(zoom);
    }
  }, [request, limits, fit, viewFit, bounds, bubbles, clusters, clusterShapes, hasClusters, reducedMotion, interpolator, zoomInterpolator, followCamera, rightInset]);



  // Le fond (une fois par version) et les tuiles de la vue.
  const base = useMemo(() => {
    const keys = new Set<string>();
    if (!baseNodes) return { nodes: [] as NodeDatum[], keys };
    for (let i = 0; i + 3 < baseNodes.length; i += 4) keys.add(positionKey(baseNodes[i], baseNodes[i + 1]));
    return { nodes: nodesFromFlat(baseNodes, undefined, stretch), keys };
  }, [baseNodes, stretch]);
  // Mode expert (Fanny, 18/12) : toute la vue d'ensemble préchargée, les comptes dessinés d'un coup quand elle est là.
  const { tiles, ready: tilesReady } = useNetworkTiles({
    versionId, active: nodesActive && baseNodes !== null, viewRef, size, baseKeys: base.keys, stretch, degreeQuery, minZ: tileMinZ,
    preload: expert,
  });
  const nodesShown = nodesActive && (!expert || tilesReady);
  // Mode expert, taille selon le degré : le rang parmi les comptes préchargés (Fanny, 18/12 : la différence des
  // tailles dès la vue d'ensemble) ; calculé une fois les préchargées là, stable ensuite.
  const preloadedKey = useMemo(
    () => (expert && tilesReady ? tiles.filter((t) => t.tile.z === PRELOAD_TILE_Z).map((t) => t.key).sort().join('|') : ''),
    [expert, tilesReady, tiles],
  );
  const expertDegreeScale = useMemo(() => {
    if (!preloadedKey || nodeSizing !== 'degree') return null;
    const degrees = base.nodes.map((n) => n.d);
    for (const t of tiles) if (t.tile.z === PRELOAD_TILE_Z) for (const n of t.nodes) degrees.push(n.d);
    return degreeRankScale(degrees);
    // `tiles` est lu à travers `preloadedKey` : une tuile de détail n'y change rien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadedKey, nodeSizing, base.nodes]);

  // Les noms arrivés (compteur `?perf=1`).
  // Compteur de performance (`?perf=1` dans l'adresse) : images par seconde, zoom et nœuds,
  // affichés sur la carte, mis à jour hors de React (quatre fois par seconde).
  const perfRef = useRef<HTMLDivElement>(null);
  const [perf] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('perf') === '1');
  const framesRef = useRef<number[]>([]);
  const perfShownRef = useRef(0);
  const tileNodeCount = useMemo(() => tiles.reduce((sum, t) => sum + t.count, 0), [tiles]);
  const showPerf = useCallback(() => {
    const element = perfRef.current;
    if (!element) return;
    const now = performance.now();
    const frames = framesRef.current;
    frames.push(now);
    while (frames.length > 0 && now - frames[0] > 1000) frames.shift();
    if (now - perfShownRef.current < 250) return;
    perfShownRef.current = now;
    const zoom = viewRef.current?.zoom ?? fit ?? 0;
    const factor = fit === null ? 1 : 2 ** (zoom - fit);
    const atLimit = limits && (zoom >= limits.maxZoom - 0.01 || zoom <= limits.minZoom + 0.01);
    element.textContent =
      `${frames.length} img/s · zoom ×${factor.toFixed(2)}${atLimit ? ' (limite)' : ''} · bulles ${bubbles.length}` +
      ` · sous-com. ${clusters === null ? '…' : clusters.length}` +
      ` · nœuds ${networkActive ? base.nodes.length + tileNodeCount : 0} (${tiles.length} tuiles)` +
      ` · noms ${names === null ? namesStatus : names.length}`;
  }, [fit, limits, bubbles.length, clusters, networkActive, base.nodes.length, tileNodeCount, tiles.length, names, namesStatus]);

  // Couleurs et police : lues dans les tokens sur l'élément de la carte (son thème), relues quand
  // le thème change. La police attend d'être chargée : deck.gl en fait une texture une fois.
  const [colors, setColors] = useState<{
    byId: Map<number, RGB>;
    accent: RGB;
    muted: RGB;
    missing: RGB;
    outline: RGB;
    text: RGB;
    /** L'étiquette de l'auteur du post lu (DK4) : sombre dans les deux thèmes, texte clair. */
    labelBackground: RGB;
    labelText: RGB;
    version: number;
  }>({
    byId: new Map(),
    accent: FALLBACK_RGB,
    muted: FALLBACK_RGB,
    missing: FALLBACK_RGB,
    outline: FALLBACK_RGB,
    text: FALLBACK_RGB,
    labelBackground: FALLBACK_RGB,
    labelText: FALLBACK_RGB,
    version: 0,
  });
  const [fontFamily, setFontFamily] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const read = (name: string) => style.getPropertyValue(name);
    // Toutes les communautés vues : celles des bulles, et celles des comptes (une communauté sans
    // bulle n'existe pas dans une version, mais un numéro inconnu reste neutre). La couleur est
    // celle de la TEINTE de la communauté (catalogue, C6), jamais de son numéro.
    const byId = new Map(communities.map((c) => [c.id, hueRgb(hueFor(c.id), read)]));
    setColors((previous) => ({
      byId,
      accent: parseCssColor(read('--color-brand')) ?? FALLBACK_RGB,
      muted: parseCssColor(read('--color-text-on-bg-muted')) ?? FALLBACK_RGB,
      missing: parseCssColor(read('--color-map-relation-missing')) ?? FALLBACK_RGB,
      // Cerclage du point « Vous » : la couleur du fond de la page, pour le détacher des comptes.
      outline: parseCssColor(read('--color-bg')) ?? FALLBACK_RGB,
      text: parseCssColor(read('--color-text-on-bg')) ?? FALLBACK_RGB,
      labelBackground: parseCssColor(read('--color-surface-inverse')) ?? FALLBACK_RGB,
      labelText: parseCssColor(read('--color-text-on-inverse')) ?? FALLBACK_RGB,
      version: previous.version + 1,
    }));
  }, [communities, hueFor, theme]);
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let cancelled = false;
    const family = getComputedStyle(element).getPropertyValue('--font-display').trim() || 'monospace';
    void document.fonts.ready.then(() => {
      if (!cancelled) setFontFamily(family);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Bulles au palier de glissement.
  const glided = useMemo<MapBubble[]>(
    () => bubbles.map((b) => {
      const [x, y] = glidedPosition(b, glide);
      return { ...b, x, y };
    }),
    [bubbles, glide],
  );
  const dots = useMemo<Dot[]>(
    () => glided.flatMap((b) => bubbleDots(b).map((dot) => ({ id: b.id, px: dot.px, position: [b.x + dot.dx * b.r, b.y + dot.dy * b.r] as [number, number] }))),
    [glided],
  );
  const labels = useMemo<Label[]>(() => glided.map((b) => ({ id: b.id, position: [b.x, b.y], text: labelFor(b.id) })), [glided, labelFor]);
  const characterSet = useMemo(() => [...new Set(bubbles.flatMap((b) => [...labelFor(b.id)]))].join(''), [bubbles, labelFor]);
  // Essai des flaques : les morceaux des flaques des communautés et leurs noms, calculés une fois.
  const communityShapeData = useMemo<ClusterShape[] | null>(
    () => (clusterShapes
      ? communities.flatMap((c) => (clusterShapes.communities.get(c.id) ?? []).map((polygon) => ({ community: c.id, polygon })))
      : null),
    [clusterShapes, communities],
  );
  const communityShapeLabels = useMemo<Label[]>(
    () => (clusterShapes
      ? communities.flatMap((c) => {
          const at = clusterShapes.communityLabelAt.get(c.id);
          return at ? [{ id: c.id, position: [at[0], at[1]] as [number, number], text: labelFor(c.id) }] : [];
        })
      : []),
    [clusterShapes, communities, labelFor],
  );

  // ── Échelle Clusters (C5) : les sous-communautés sortent du centre de leur communauté ──
  // Le centre d'une communauté = son centroïde, là où sa bulle arrive en fin de glissement.
  const groups = useMemo<ClusterGroup[]>(
    () => (clusters && clusters.length > 0 ? clusterGroups(clusters, new Map(bubbles.map((b) => [b.id, [b.cx, b.cy] as const]))) : []),
    [clusters, bubbles],
  );
  const drawnClusters = useMemo<DrawnCluster[]>(
    () =>
      (clusters ?? []).map((c) => {
        // À leur place (19/10 : plus de sortie depuis le centre de la communauté, dont la
        // bulle s'efface avant) ; elles grandissent un peu en apparaissant.
        return { ...c, r: burstRadius(c.r, clusterBurst) };
      }),
    [clusters, clusterBurst],
  );
  // Les grosses sous-communautés dès l'entrée de l'échelle, les petites en zoomant (clusters.ts,
  // CLUSTER_MIN_SHARE ; 19/10).
  const majorClusters = useMemo(() => drawnClusters.filter((c) => !c.minor), [drawnClusters]);
  const minorClusters = useMemo(() => drawnClusters.filter((c) => c.minor), [drawnClusters]);
  const minorShown = minorFade >= 0.5;
  // Essai des flaques : les morceaux, calculés une fois (pas à chaque palier de zoom, sinon deck.gl
  // retriangule tout pendant le geste).
  const shapeData = useMemo(() => {
    if (!clusterShapes || !clusters) return null;
    const pieces = (list: readonly MapCluster[]): ClusterShape[] =>
      list.flatMap((c) => (clusterShapes.byKey.get(c.key) ?? []).map((polygon) => ({ community: c.community, polygon })));
    return { major: pieces(clusters.filter((c) => !c.minor)), minor: pieces(clusters.filter((c) => c.minor)) };
  }, [clusterShapes, clusters]);
  // Les noms des sous-communautés, placés par l'app (les plus grosses d'abord), à leur place finale :
  // ils n'apparaissent qu'une fois la sortie finie. Une sous-communauté sans nom : sa bulle seule.
  // 19/10, sur la beta : toujours des noms — ils suivent leur bulle pendant la sortie (avant,
  // ils n'apparaissaient qu'à la fin, et des bulles sans nom restaient entre les deux zooms).
  const clusterLabelCandidates = useMemo<ClusterLabel[]>(
    () =>
      (minorShown ? drawnClusters : majorClusters)
        .slice()
        .sort((a, b) => b.size - a.size)
        .flatMap((c) => {
          const text = subLabelFor(c.key);
          // Essai des flaques : le nom dans la flaque (la case la plus peuplée), pas au centre du disque.
          const [x, y] = clusterShapes?.labelAt.get(c.key) ?? [c.x, c.y];
          return text ? [{ key: c.key, community: c.community, x, y, text }] : [];
        }),
    [drawnClusters, majorClusters, minorShown, subLabelFor, clusterShapes],
  );
  const placedLabelKeys = useVisibleLabels({
    active: clusterActive,
    viewRef,
    size,
    candidates: clusterLabelCandidates,
    fontPx: textPx(CLUSTER_STYLE.labelPx),
    offsetPx: 0,
    max: CLUSTER_STYLE.maxLabels,
    anchor: 'middle',
  });
  // Le choix des noms est refait trois fois par seconde au plus ; leur place suit la bulle à chaque
  // palier (sinon, pendant la sortie, un nom traînerait derrière sa bulle).
  const placedClusterLabels = useMemo(() => {
    const keys = new Set(placedLabelKeys.map((l) => l.key));
    return clusterLabelCandidates.filter((l) => keys.has(l.key));
  }, [placedLabelKeys, clusterLabelCandidates]);
  // Les comptes dès les sous-communautés (Fanny, 18/12) : un nom de compte ne cache jamais le nom d'une
  // sous-communauté — leur place est réservée dans le placement des noms des comptes.
  const accountNameReserve = useMemo(
    () =>
      nodesOverBubbles && clusterActive && placedClusterLabels.length > 0
        ? { candidates: placedClusterLabels, fontPx: textPx(CLUSTER_STYLE.labelPx), anchor: 'middle' as const }
        : undefined,
    [nodesOverBubbles, clusterActive, placedClusterLabels, textPx],
  );
  const clusterCharacters = useMemo(
    () => mapCharacterSet(clusterLabelCandidates.map((l) => l.text)),
    [clusterLabelCandidates],
  );

  // La pilule : la communauté au centre de l'écran, lue dans la caméra hors de React ; on ne
  // prévient que quand elle change.
  const centreRef = useRef<number | null>(null);
  const onCentreRef = useRef(onCentreCommunity);
  onCentreRef.current = onCentreCommunity;
  const centreActive = clusterFade > 0.5;
  useEffect(() => {
    const report = (community: number | null) => {
      if (community === centreRef.current) return;
      centreRef.current = community;
      onCentreRef.current?.(community);
    };
    if (!centreActive || groups.length === 0) {
      report(null);
      return;
    }
    const tick = () => {
      const view = viewRef.current;
      // Desktop : le centre de la partie visible, à gauche du panneau.
      if (view && !document.hidden) report(groupAt(focusOfCamera(view.target, view.zoom, rightInset), groups));
    };
    tick();
    const interval = window.setInterval(tick, CENTRE_POLL_MS);
    return () => window.clearInterval(interval);
  }, [centreActive, groups, rightInset]);

  const accountKey = account?.key ?? null;
  const nameData = useMemo<NameDatum[]>(() => {
    if (!names) return [];
    // Rangés du plus gros degré au plus petit (la route) ; x, y : position sur la carte (tournée).
    // Le compte de `?account=` a son nom à côté de sa balise : pas une deuxième fois.
    return names
      .filter((n) => n.key !== accountKey)
      .map((n) => {
        const p = toMapSpace(n.x, n.y, stretch);
        return { ...n, p, x: p[0], y: p[1], text: n.name };
      });
  }, [names, accountKey, stretch]);
  // Le « @ » : les noms des comptes sélectionnés, tant que leurs anneaux se voient (jusqu'à l'échelle
  // Clusters) ; seul un nom qui en chevaucherait un autre est masqué, il revient en zoomant (06/11).
  const selectionNames = useMemo<SelectionName[]>(
    () =>
      (selection ?? []).map((a) => {
        const p = toMapSpace(a.x, a.y, stretch);
        return { account: a, key: a.key, p, x: p[0], y: p[1], text: a.name };
      }),
    [selection, stretch],
  );
  const selectionShown = selectionNames.length > 0 && clusterFade + networkFade > 0.01;
  // DK5 : le nom d'un point de l'onglet ouvert de Relations, par sa place sur la carte (les points et
  // les noms arrivent de la même route, aux mêmes coordonnées arrondies).
  const relationNameAt = useMemo(() => {
    const byPlace = new Map<string, GraphMapName>();
    for (const r of relationNames ?? []) {
      const [x, y] = toMapSpace(r.x, r.y, stretch);
      byPlace.set(`${x}|${y}`, r);
    }
    return byPlace;
  }, [relationNames, stretch]);
  const placedSelectionNames = useVisibleLabels({
    active: selectionShown,
    viewRef,
    size,
    candidates: selectionNames,
    fontPx: textPx(NETWORK_STYLE.namePx),
    offsetPx: NAME_OFFSET_PX,
    max: selectionNames.length,
  });
  // Les noms placés sans chevauchement (placeLabels), trois fois par seconde au plus. Les comptes de la
  // sélection passent en premier (même placement que ci-dessus) : les autres noms s'écartent des leurs,
  // et ne les répètent pas.
  const nameCandidates = useMemo(() => selectionFirst(selectionNames, nameData), [selectionNames, nameData]);
  const placedCandidates = useVisibleLabels({
    active: namesActive,
    viewRef,
    size,
    candidates: nameCandidates,
    fontPx: textPx(NETWORK_STYLE.namePx),
    offsetPx: NAME_OFFSET_PX,
    max: LABEL_PLACEMENT.max + selectionNames.length,
    reserve: accountNameReserve,
  });
  const placedNames = useMemo(() => placedCandidates.filter((n): n is NameDatum => !('account' in n)), [placedCandidates]);
  // Une planche de lettres bornée (mapCharacterSet) : trop haute, elle ne s'affiche pas sur téléphone.
  const accountName = account?.name ?? null;
  const feedLabels = feedLink?.labels ?? null;
  // DK7 : les noms des balises de la Recherche (la page, et la ligne survolée).
  const searchLabelsKey = [...(search?.marks ?? []).map((m) => m.label), search?.hovered?.label ?? ''].join('\n');
  const nameCharacters = useMemo(
    () =>
      mapCharacterSet([
        meLabel,
        ...(accountName ? [accountName] : []),
        ...(feedLabels ?? []),
        ...searchLabelsKey.split('\n'),
        ...selectionNames.map((n) => n.text),
        ...nameData.map((n) => n.name),
      ]),
    [nameData, selectionNames, meLabel, accountName, feedLabels, searchLabelsKey],
  );

  // Mes relations : les retrouvées dessinées en dernier (au-dessus).
  const relations = useMemo(() => [...(me?.relations ?? [])].sort((a, b) => Number(a.found) - Number(b.found)), [me]);
  const myBubble = useMemo(() => bubbles.find((b) => b.id === me?.community), [bubbles, me]);
  const mePoint = useMemo<[number, number] | null>(
    // Avec les sous-communautés, « Vous » rejoint sa vraie place quand la bulle de sa communauté s'efface.
    // Essai des flaques : les flaques sont à leur vraie place, « Vous » aussi.
    () => (me?.position ? glidedMe(me.position, myBubble, clusterShapes ? 1 : hasClusters ? Math.max(glide, 1 - mapFade) : glide) : null),
    [me, myBubble, glide, hasClusters, mapFade, clusterShapes],
  );
  // La balise du compte suit le même glissement que « Vous », sur la bulle de sa communauté.
  const accountBubble = useMemo(() => bubbles.find((b) => b.id === account?.community), [bubbles, account]);
  const accountPoint = useMemo<[number, number] | null>(
    () => (account ? glidedMe(account.position, accountBubble, clusterShapes ? 1 : hasClusters ? Math.max(glide, 1 - mapFade) : glide) : null),
    [account, accountBubble, glide, hasClusters, mapFade, clusterShapes],
  );
  // Desktop (DK3) : la flèche au bord quand la balise est hors de la partie visible.
  const edge = useEdgeArrow({ active: accountArrow && account !== null, point: accountPoint, viewRef, size, rightInset });

  // Desktop (DK4) : les auteurs du feed suivent le glissement de leur bulle, comme « Vous » et la balise.
  const glideShare = nodesOnly || clusterShapes ? 1 : hasClusters ? Math.max(glide, 1 - mapFade) : glide;
  const feedReading = feedLink?.reading ?? null;
  // DK6 (09/11, A) : à l'échelle Clusters, ramené dans la bulle de sa sous-communauté (121 la
  // donne) ; il glisse vers sa vraie place avec le fondu vers Réseau.
  const feedReadingDisc = useMemo(
    () => (feedReading?.sub ? drawnClusters.find((c) => c.key === feedReading.sub) : undefined),
    [feedReading, drawnClusters],
  );
  const feedReadingPoint = useMemo<[number, number] | null>(
    () =>
      feedReading
        ? pullInsideCluster(glidedMe(feedReading.position, bubbles.find((b) => b.id === feedReading.community), glideShare), feedReadingDisc, clusterFade)
        : null,
    [feedReading, bubbles, glideShare, feedReadingDisc, clusterFade],
  );
  // Hors de la partie visible, quand la carte ne suit pas l'auteur du post lu : la flèche au bord (le
  // composant de DK3) — « Suivre la lecture » éteint, le pointeur sur la carte, ou la carte reprise à la
  // main depuis ce post (06/11). Lu à chaque lecture de la caméra, hors de React.
  const feedFollowingNow = useCallback(
    () => followFeed && !pointerOnMapRef.current && !followTakenOverRef.current,
    [followFeed],
  );
  const feedEdge = useEdgeArrow({ active: feedReadingPoint !== null, point: feedReadingPoint, viewRef, size, rightInset, hidden: feedFollowingNow });

  // Desktop (DK7) : les balises de la Recherche suivent le glissement de leur bulle, comme « Vous ».
  const searchMarks = search?.marks;
  const searchPoints = useMemo<SearchPoint[]>(
    () =>
      (searchMarks ?? []).map((m) => {
        const p = glidedMe(m.position, bubbles.find((b) => b.id === m.community), glideShare);
        return { key: m.key, community: m.community, p, x: p[0], y: p[1], text: m.label };
      }),
    [searchMarks, bubbles, glideShare],
  );
  const searchHovered = search?.hovered ?? null;
  const searchHoveredPoint = useMemo<[number, number] | null>(
    () => (searchHovered ? glidedMe(searchHovered.position, bubbles.find((b) => b.id === searchHovered.community), glideShare) : null),
    [searchHovered, bubbles, glideShare],
  );
  // Leurs noms, placés sans chevauchement (trois fois par seconde au plus, hors de React pendant un
  // geste) ; celui de la ligne survolée est toujours écrit.
  const placedSearchLabels = useVisibleLabels({
    active: searchPoints.length > 0,
    viewRef,
    size,
    candidates: searchPoints,
    fontPx: textPx(ME_MAP.labelPx),
    offsetPx: meLabelOffsetPx(ME_MAP),
    max: searchPoints.length,
  });
  // Hors de la partie visible, la ligne survolée a sa flèche au bord (le composant de DK3).
  const searchEdge = useEdgeArrow({ active: searchHoveredPoint !== null, point: searchHoveredPoint, viewRef, size, rightInset });

  // Les traits de près : au demi-cran de zoom, vers les relations retrouvées à l'écran.
  const foundRelations = useMemo(() => relations.filter((r) => r.found), [relations]);
  const tabFound = useMemo(() => (tabRelations ?? []).filter((r) => r.found), [tabRelations]);
  const tabMissing = useMemo(() => (tabRelations ?? []).filter((r) => !r.found), [tabRelations]);
  const missingRelations = useMemo(() => relations.filter((r) => !r.found), [relations]);
  const approxAboveFit = step === null || fit === null ? 0 : (step + 0.5) / 2 - fit;
  const linesFade = nearLinesFade(approxAboveFit);
  const visibleLines = useVisibleRelations({
    active: networkActive && linesFade > 0.01 && Boolean(me?.position),
    viewRef,
    size,
    relations,
  });

  // Desktop (DK2) : l'anneau pointillé de la bulle choisie, au palier de zoom (le demi-cran : pas
  // pendant un geste) ; la bulle d'une communauté au palier de glissement, comme son disque.
  // DK7 : les communautés trouvées par la Recherche ont le même anneau, et le même dessin de bulle
  // choisie ; les bulles allumées (trouvées, et celles des balises) gardent leur couleur, les autres
  // s'effacent. Une communauté choisie (l'accueil) l'emporte : la Recherche n'en a jamais.
  const chosenKey = [...(selectedCommunity !== null ? [selectedCommunity] : []), ...(search?.rings ?? [])].join(',');
  const litKey = (selectedCommunity !== null ? [selectedCommunity] : (search?.lit ?? [])).join(',');
  const chosenSet = useMemo(() => new Set(chosenKey === '' ? [] : chosenKey.split(',').map(Number)), [chosenKey]);
  const litSet = useMemo(() => new Set(litKey === '' ? [] : litKey.split(',').map(Number)), [litKey]);
  const selectedRings = useMemo(() => {
    const zoom = step === null ? null : (step + 0.5) / 2;
    // L'essai des flaques (`?forme=flaques`) n'a pas de disques : pas d'anneau.
    if (zoom === null || chosenSet.size === 0 || clusterShapes) return { map: [], cluster: [] };
    const sub = selectedSub === null ? undefined : drawnClusters.find((c) => c.key === selectedSub);
    return {
      map: glided.filter((b) => chosenSet.has(b.id)).flatMap((b) => selectionRingSegments(b.x, b.y, b.r, zoom)),
      cluster: sub ? selectionRingSegments(sub.x, sub.y, sub.r, zoom) : [],
    };
  }, [step, chosenSet, selectedSub, glided, drawnClusters, clusterShapes]);

  // « Vous » touchable seulement quand l'écran sait quoi en faire (pas sur la carte de Relations).
  const meTouchable = Boolean(onMePress);
  const layers = useMemo<Layer[]>(() => {
    const rgb = (id: number): RGB => colors.byId.get(id) ?? colors.muted;
    const colorTriggers = { getFillColor: colors.version, getLineColor: colors.version, getColor: colors.version };
    // Desktop (DK2) : la communauté choisie allumée, les autres effacées (1 : rien de choisi).
    const dimFor = (community: number) => (litSet.size === 0 || litSet.has(community) ? 1 : SELECTED_BUBBLE_STYLE.dimmed);
    const chosen = (community: number) => chosenSet.has(community);
    const selectedTriggers = {
      getFillColor: [colors.version, litKey, chosenKey, selectedSub, hoveredSub],
      getLineColor: [colors.version, litKey, chosenKey, selectedSub, hoveredSub],
      getColor: [colors.version, litKey],
      getLineWidth: [chosenKey, selectedSub, hoveredSub],
    };
    // DK6 : la bulle survolée (pilule de la fiche ou bulle de la carte), puis la bulle choisie, puis les autres.
    const clusterLineWidth = (c: DrawnCluster) =>
      c.key === selectedSub ? SELECTED_BUBBLE_STYLE.strokePx : c.key === hoveredSub ? HOVERED_CLUSTER_STYLE.strokePx : CLUSTER_STYLE.strokePx;
    const clusterFill = (c: DrawnCluster): [number, number, number, number] =>
      c.key === hoveredSub
        ? [...rgb(c.community), alpha(Math.max(HOVERED_CLUSTER_STYLE.fillAlpha, c.key === selectedSub ? SELECTED_BUBBLE_STYLE.fillAlpha : 0))]
        : [...rgb(c.community), alpha(dimFor(c.community) * (c.key === selectedSub ? SELECTED_BUBBLE_STYLE.fillAlpha : CLUSTER_STYLE.fillAlpha))];
    const clusterLine = (c: DrawnCluster): [number, number, number, number] =>
      c.key === hoveredSub && c.key !== selectedSub
        ? [...colors.text, alpha(HOVERED_CLUSTER_STYLE.strokeAlpha)]
        : [...rgb(c.community), alpha(dimFor(c.community) * (c.key === selectedSub ? SELECTED_BUBBLE_STYLE.strokeAlpha : CLUSTER_STYLE.strokeAlpha))];
    // Les comptes dès les sous-communautés (Fanny, 18/12) : une sous-communauté a la teinte de ses comptes ;
    // son contour et son nom passent par-dessus eux dans une teinte plus franche (vers la couleur du texte :
    // plus foncée en clair, plus claire en sombre).
    const deeper = (community: number): RGB => {
      const base = rgb(community);
      return [0, 1, 2].map((i) => Math.round(base[i] + (colors.text[i] - base[i]) * CLUSTER_OVER_ACCOUNTS.deeper)) as unknown as RGB;
    };
    const list: (Layer | null)[] = [];

    // ── Échelle Réseau (15/10) : les comptes en poussière, sous les bulles qui s'effacent ;
    // 4 px à l'arrivée, ils grossissent en zoomant jusqu'à 8 px au zoom maximal (12/11), au demi-cran de zoom.
    // Le haut du demi-cran (le palier arrondit vers le bas) : au zoom maximal, 8 px pile. ──
    // Taille selon le degré (17/12, `/admin`) : 4 → 8 px selon le degré à l'arrivée, le zoom double tout.
    const nodeGrowthNow = step === null || fit === null ? 0 : nodeGrowth((step + 1) / 2 - fit, nodesArrival);
    // Mes relations (disque, anneau gris) grossissent d'autant : elles restent plus larges que les comptes.
    const missingRadius = NETWORK_STYLE.missingRadiusPx + sizedRelationGrowthPx(nodeGrowthNow, nodeSizing, nodeSizes);
    const relationRadius = NETWORK_STYLE.relationRadiusPx + sizedRelationGrowthPx(nodeGrowthNow, nodeSizing, nodeSizes);
    const nodeLayer = (id: string, data: NodeDatum[]) =>
      new ScatterplotLayer<NodeDatum>({
        id,
        data,
        visible: nodesShown,
        opacity: nodesFade * nodesRetreat,
        getPosition: (d) => d.p,
        getRadius: (d) => sizedNodeRadius(expertDegreeScale ? expertDegreeScale(d.d) : d.d, nodeGrowthNow, nodeSizing, nodeSizes),
        radiusUnits: 'pixels',
        getFillColor: (d) => [...rgb(d.c), alpha(sizedNodeAlpha(d.d, nodeSizing))],
        updateTriggers: { ...colorTriggers, getRadius: [nodeGrowthNow, nodeSizing, expertDegreeScale, nodeSizes], getFillColor: [colorTriggers.getFillColor, nodeSizing] },
      });
    const nodeLayers = [nodeLayer('v3-map-base', base.nodes), ...tiles.map((tile) => nodeLayer(`v3-map-tile-${tile.key}`, tile.nodes))];
    // Sous les bulles qui s'effacent (l'arrivée de l'échelle Réseau) ; par-dessus celles des
    // sous-communautés quand ils les rejoignent (plus bas, après elles).
    if (!nodesOverBubbles) list.push(...nodeLayers);

    // De près, un trait rose de « Vous » vers chacune de mes relations retrouvées à l'écran.
    const lineOpacity = networkFade * linesFade;
    if (visibleLines.length > 0 && me?.position && lineOpacity > 0.01) {
      const from = me.position;
      list.push(
        new LineLayer<MapRelation>({
          id: 'v3-map-relation-lines',
          data: visibleLines,
          visible: networkActive,
          opacity: lineOpacity,
          getSourcePosition: () => from,
          getTargetPosition: (r) => [r.x, r.y],
          getColor: [...colors.accent, alpha(NETWORK_STYLE.lineAlpha)],
          getWidth: NETWORK_STYLE.lineWidthPx,
          widthUnits: 'pixels',
          updateTriggers: { getColor: colors.version, getSourcePosition: from },
        }),
      );
    }

    // Mes relations : retrouvée = disque plus large que les comptes, à la couleur de sa communauté,
    // cerclé du fond ; pas encore retrouvée = anneau gris.
    if (relations.length > 0) {
      list.push(
        new ScatterplotLayer<MapRelation>({
          id: 'v3-map-relation-missing',
          data: missingRelations,
          visible: networkActive,
          opacity: networkFade,
          getPosition: (r) => [r.x, r.y],
          getRadius: missingRadius,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.missingStrokePx,
          getLineColor: [...colors.missing, 255],
          updateTriggers: colorTriggers,
        }),
        new ScatterplotLayer<MapRelation>({
          id: 'v3-map-relation-found',
          data: foundRelations,
          visible: networkActive,
          opacity: networkFade,
          getPosition: (r) => [r.x, r.y],
          getRadius: relationRadius,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.relationOutlinePx,
          getFillColor: (r) => [...rgb(r.community), 255],
          getLineColor: [...colors.outline, 255],
          updateTriggers: colorTriggers,
        }),
      );
    }

    // ── Échelle Carte : les bulles, qui glissent vers leur centroïde puis s'effacent ──
    const bubbleVisible = mapFade > 0.01;
    const position = (b: MapBubble): [number, number] => [b.x, b.y];
    const positionTriggers = { ...colorTriggers, getPosition: glide };
    if (communityShapeData && clusterShapes) {
      // Essai des flaques (`?forme=flaques`) : les flaques des communautés à leur vraie place, sans
      // glissement ; noms à la couleur du texte (lisibles sur la flaque remplie).
      list.push(
        new PolygonLayer<ClusterShape>({
          id: 'v3-map-community-shapes',
          data: communityShapeData,
          visible: bubbleVisible,
          opacity: mapFade,
          getPolygon: (d) => d.polygon,
          filled: true,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: BUBBLE_STROKE_PX,
          getFillColor: (d) => [...rgb(d.community), alpha(clusterShapes.fillAlpha)],
          getLineColor: (d) => [...rgb(d.community), alpha(BUBBLE_STROKE_ALPHA)],
          updateTriggers: colorTriggers,
        }),
      );
      if (fontFamily) {
        list.push(
          new TextLayer<Label>({
            id: 'v3-map-community-shape-labels',
            data: communityShapeLabels,
            visible: bubbleVisible,
            opacity: mapFade,
            getPosition: (l) => l.position,
            getText: (l) => l.text,
            getColor: [...colors.text, 255],
            outlineWidth: CLUSTER_LABEL_OUTLINE,
            outlineColor: [...colors.outline, 255],
            getSize: textPx(LABEL_PX),
            sizeUnits: 'pixels',
            fontFamily,
            fontWeight: 400,
            characterSet,
            getTextAnchor: 'middle',
            getAlignmentBaseline: 'center',
            fontSettings: NAME_FONT,
            updateTriggers: colorTriggers,
          }),
        );
      }
    } else {
      list.push(
        new ScatterplotLayer<MapBubble>({
          id: 'v3-map-bubble',
          data: glided,
          visible: bubbleVisible,
          opacity: mapFade,
          getPosition: position,
          getRadius: (b) => b.r,
          radiusUnits: 'common',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (b) => (chosen(b.id) ? SELECTED_BUBBLE_STYLE.strokePx : BUBBLE_STROKE_PX),
          getFillColor: (b) => [...rgb(b.id), alpha(dimFor(b.id) * (chosen(b.id) ? SELECTED_BUBBLE_STYLE.fillAlpha : BUBBLE_FILL_ALPHA))],
          getLineColor: (b) => [...rgb(b.id), alpha(dimFor(b.id) * (chosen(b.id) ? SELECTED_BUBBLE_STYLE.strokeAlpha : BUBBLE_STROKE_ALPHA))],
          updateTriggers: { ...positionTriggers, ...selectedTriggers },
        }),
        new ScatterplotLayer<Dot>({
          id: 'v3-map-bubble-dots',
          data: dots,
          visible: bubbleVisible,
          opacity: mapFade,
          getPosition: (d) => d.position,
          getRadius: (d) => d.px,
          radiusUnits: 'pixels',
          getFillColor: (d) => [...rgb(d.id), alpha(dimFor(d.id) * BUBBLE_DOT_ALPHA)],
          updateTriggers: { ...colorTriggers, ...selectedTriggers },
        }),
      );
      if (fontFamily) {
        // Le nom, sur une ligne, au centre de la bulle ; il peut en dépasser (14/10).
        list.push(
          new TextLayer<Label>({
            id: BUBBLE_LABEL_LAYER_ID,
            data: labels,
            // Mode expert (17/12) : les noms seuls, à tous les zooms, au milieu des points de leur
            // communauté, cerclés du fond pour se lire sur eux ; un tap ouvre la fiche.
            visible: expert || bubbleVisible,
            opacity: expert ? 1 : mapFade,
            pickable: expert,
            getPosition: (l) => l.position,
            getText: (l) => l.text,
            getColor: (l) => [...rgb(l.id), alpha(dimFor(l.id))],
            ...(expert ? { outlineWidth: CLUSTER_LABEL_OUTLINE, outlineColor: [...colors.outline, 255] as [number, number, number, number] } : {}),
            getSize: textPx(LABEL_PX),
            sizeUnits: 'pixels',
            fontFamily,
            fontWeight: 400,
            characterSet,
            getTextAnchor: 'middle',
            getAlignmentBaseline: 'center',
            fontSettings: { sdf: true, fontSize: 64, buffer: 6 },
            updateTriggers: { ...positionTriggers, ...selectedTriggers },
          }),
        );
      }
    }

    // ── Échelle Clusters (C5) : les bulles des sous-communautés à la couleur de leur communauté,
    // leurs noms (la communauté du centre de l'écran : sa pilule, posée par CommunityMap). ──
    if (hasClusters && clusterShapes && shapeData) {
      // Essai des flaques (`?forme=flaques`) : mêmes fondus que les disques, remplissage de l'essai.
      const shapeLayer = (id: string, data: ClusterShape[], fade: number) =>
        new PolygonLayer<ClusterShape>({
          id,
          data,
          visible: fade > 0.01,
          opacity: fade,
          getPolygon: (d) => d.polygon,
          filled: true,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: CLUSTER_STYLE.strokePx,
          getFillColor: (d) => [...rgb(d.community), alpha(clusterShapes.fillAlpha)],
          getLineColor: (d) => [...rgb(d.community), alpha(CLUSTER_STYLE.strokeAlpha)],
          updateTriggers: colorTriggers,
        });
      list.push(shapeLayer('v3-map-cluster-shapes', shapeData.major, clusterFade), shapeLayer('v3-map-cluster-shapes-minor', shapeData.minor, minorFade));
    } else if (hasClusters) {
      list.push(
        new ScatterplotLayer<DrawnCluster>({
          id: 'v3-map-cluster',
          data: majorClusters,
          visible: clusterActive,
          opacity: clusterFade,
          getPosition: (c) => [c.x, c.y],
          getRadius: (c) => c.r,
          radiusUnits: 'common',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: clusterLineWidth,
          getFillColor: clusterFill,
          getLineColor: clusterLine,
          updateTriggers: { ...colorTriggers, ...selectedTriggers, getPosition: clusterBurst, getRadius: clusterBurst },
        }),
        new ScatterplotLayer<DrawnCluster>({
          id: 'v3-map-cluster-minor',
          data: minorClusters,
          visible: minorFade > 0.01,
          opacity: minorFade,
          getPosition: (c) => [c.x, c.y],
          getRadius: (c) => c.r,
          radiusUnits: 'common',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: clusterLineWidth,
          getFillColor: clusterFill,
          getLineColor: clusterLine,
          updateTriggers: { ...colorTriggers, ...selectedTriggers, getPosition: clusterBurst, getRadius: clusterBurst },
        }),
      );
    }
    // Les comptes dès les sous-communautés (17/12) : par-dessus leurs bulles, sous leurs noms ; le contour
    // des bulles repasse par-dessus eux, plus franc (Fanny, 18/12).
    if (nodesOverBubbles) {
      list.push(...nodeLayers);
      if (hasClusters && !clusterShapes) {
        const contourLayer = (id: string, data: DrawnCluster[], fade: number) =>
          new ScatterplotLayer<DrawnCluster>({
            id,
            data,
            visible: fade > 0.01,
            opacity: fade,
            getPosition: (c) => [c.x, c.y],
            getRadius: (c) => c.r,
            radiusUnits: 'common',
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (c) => Math.max(clusterLineWidth(c), CLUSTER_OVER_ACCOUNTS.strokePx),
            getLineColor: (c) =>
              c.key === hoveredSub || c.key === selectedSub
                ? clusterLine(c)
                : [...deeper(c.community), alpha(dimFor(c.community) * CLUSTER_OVER_ACCOUNTS.strokeAlpha)],
            updateTriggers: { ...colorTriggers, ...selectedTriggers, getPosition: clusterBurst, getRadius: clusterBurst },
          });
        list.push(contourLayer('v3-map-cluster-contour', majorClusters, clusterFade), contourLayer('v3-map-cluster-contour-minor', minorClusters, minorFade));
      }
    }
    // ── Desktop (DK2) : l'anneau pointillé de la bulle choisie — celle de la communauté à l'échelle
    // Carte (avec elle, en fondu), celle de la sous-communauté à l'échelle Clusters. ──
    if (selectedRings.map.length > 0 && bubbleVisible) {
      list.push(
        new LineLayer<[[number, number], [number, number]]>({
          id: 'v3-map-selected-ring',
          data: selectedRings.map,
          opacity: mapFade,
          getSourcePosition: (d) => d[0],
          getTargetPosition: (d) => d[1],
          getColor: [...colors.text, alpha(SELECTED_BUBBLE_STYLE.ringAlpha)],
          getWidth: SELECTED_BUBBLE_STYLE.ringPx,
          widthUnits: 'pixels',
          updateTriggers: { getColor: colors.version },
        }),
      );
    }
    if (selectedRings.cluster.length > 0 && clusterActive) {
      list.push(
        new LineLayer<[[number, number], [number, number]]>({
          id: 'v3-map-selected-sub-ring',
          data: selectedRings.cluster,
          opacity: clusterFade,
          getSourcePosition: (d) => d[0],
          getTargetPosition: (d) => d[1],
          getColor: [...colors.text, alpha(SELECTED_BUBBLE_STYLE.ringAlpha)],
          getWidth: SELECTED_BUBBLE_STYLE.ringPx,
          widthUnits: 'pixels',
          updateTriggers: { getColor: colors.version },
        }),
      );
    }

    // ── Le « @ » (C3) : un anneau rose autour de chaque compte de la sélection, au-dessus des
    // comptes, de mes relations et des sous-communautés, sous les noms. Gardé au dézoom jusqu'à
    // l'échelle Clusters (05/11), où les disques sont à leur vraie place comme les comptes ;
    // pas à l'échelle Carte : les bulles y sont écartées de leur centre, les anneaux tomberaient à côté. ──
    if (selectionNames.length > 0) {
      list.push(
        new ScatterplotLayer<SelectionName>({
          id: 'v3-map-selection',
          data: selectionNames,
          visible: clusterFade + networkFade > 0.01,
          opacity: clusterFade + networkFade,
          getPosition: (n) => n.p,
          getRadius: SELECTION_STYLE.radiusPx,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: SELECTION_STYLE.strokePx,
          getLineColor: [...colors.accent, 255],
          updateTriggers: colorTriggers,
        }),
      );
    }

    let clusterLabelLayer: TextLayer<ClusterLabel> | null = null;
    // Les noms des sous-communautés, disques ou flaques. Sur une flaque remplie à la teinte de sa
    // communauté, un nom de la même teinte disparaît : en essai, la couleur du texte de la page.
    if (hasClusters) {
      if (fontFamily && placedClusterLabels.length > 0) {
        clusterLabelLayer = (
          new TextLayer<ClusterLabel>({
            id: CLUSTER_LABELS_LAYER_ID,
            data: placedClusterLabels,
            visible: clusterActive,
            opacity: clusterFade,
            getPosition: (l) => [l.x, l.y],
            getText: (l) => l.text,
            getColor: (l) =>
              clusterShapes
                ? [...colors.text, alpha(dimFor(l.community))]
                : [...(nodesOverBubbles ? deeper(l.community) : rgb(l.community)), alpha(dimFor(l.community))],
            outlineWidth: nodesOverBubbles ? NAME_OUTLINE : CLUSTER_LABEL_OUTLINE,
            outlineColor: [...colors.outline, 255],
            getSize: textPx(CLUSTER_STYLE.labelPx),
            sizeUnits: 'pixels',
            fontFamily,
            fontWeight: 400,
            characterSet: clusterCharacters,
            getTextAnchor: 'middle',
            getAlignmentBaseline: 'center',
            fontSettings: NAME_FONT,
            updateTriggers: { ...colorTriggers, getColor: [colors.version, clusterShapes !== null, litKey, nodesOverBubbles] },
          })
        );
        // Par-dessus les noms des comptes quand les comptes paraissent dès les sous-communautés (18/12).
        if (!nodesOverBubbles) list.push(clusterLabelLayer);
      }
    }

    // ── DK5 (06/11) : les personnes de l'onglet ouvert de Relations, à toutes les échelles ;
    // à l'échelle Carte, chacune suit le glissement de sa bulle (un décalage par communauté). ──
    if (tabRelations && tabRelations.length > 0) {
      const offsets = new Map<number, [number, number]>();
      const offsetOf = (community: number): [number, number] => {
        let offset = offsets.get(community);
        if (!offset) {
          offset = glidedMe([0, 0], bubbles.find((b) => b.id === community), glideShare);
          offsets.set(community, offset);
        }
        return offset;
      };
      const at = (r: MapRelation): [number, number] => {
        const [dx, dy] = offsetOf(r.community);
        return [r.x + dx, r.y + dy];
      };
      list.push(
        new ScatterplotLayer<MapRelation>({
          id: `${TAB_LAYER_PREFIX}missing`,
          data: tabMissing,
          pickable: true,
          getPosition: at,
          getRadius: missingRadius,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.missingStrokePx,
          getLineColor: [...colors.missing, 255],
          updateTriggers: { ...colorTriggers, getPosition: glideShare },
        }),
        new ScatterplotLayer<MapRelation>({
          id: `${TAB_LAYER_PREFIX}found`,
          data: tabFound,
          pickable: true,
          getPosition: at,
          getRadius: relationRadius,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.relationOutlinePx,
          getFillColor: (r) => [...rgb(r.community), 255],
          getLineColor: [...colors.outline, 255],
          updateTriggers: { ...colorTriggers, getPosition: glideShare },
        }),
      );
    }

    // ── DK5 (Relations, D8) : les points des relations de la modale ouverte, à toutes les échelles.
    // À l'échelle Carte, ils suivent le glissement de leur bulle (le décalage de « Vous » et des
    // balises : un seul pour toute la communauté, posé par la matrice du calque, sans recalcul des
    // dizaines de milliers de points). ──
    if (relationPoints) {
      const [dx, dy] = glidedMe([0, 0], bubbles.find((b) => b.id === relationPoints.community), glideShare);
      // Une translation (colonne par colonne, comme deck.gl) ; le type de deck.gl attend une Matrix4 de
      // math.gl, qui n'est pas une dépendance de l'app : le tableau de 16 nombres suffit au calque.
      const modelMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, dx, dy, 0, 1]) as unknown as number[] & Float32Array;
      const binary = (values: Float32Array) => ({ length: values.length / 2, attributes: { getPosition: { value: values, size: 2 } } });
      list.push(
        new ScatterplotLayer({
          id: 'v3-map-relations-missing',
          data: binary(relationPoints.missing) as unknown as [number, number][],
          modelMatrix,
          getRadius: missingRadius,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.missingStrokePx,
          getLineColor: [...colors.missing, 255],
          updateTriggers: colorTriggers,
        }),
        new ScatterplotLayer({
          id: 'v3-map-relations-found',
          data: binary(relationPoints.found) as unknown as [number, number][],
          modelMatrix,
          getRadius: relationRadius,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: NETWORK_STYLE.relationOutlinePx,
          getFillColor: [...rgb(relationPoints.community), 255],
          getLineColor: [...colors.outline, 255],
          updateTriggers: { getFillColor: [colors.version, relationPoints.community], getLineColor: colors.version },
        }),
      );
    }

    // ── Les noms (échelle Réseau) : placés par l'app sans chevauchement, les plus gros degrés
    // d'abord ; un tap ouvre la carte de profil. ──
    if (fontFamily && nameData.length > 0) {
      list.push(
        new TextLayer<NameDatum>({
          id: NAMES_LAYER_ID,
          data: placedNames,
          visible: namesActive,
          opacity: namesFade,
          pickable: true,
          getPosition: (n) => n.p,
          getText: (n) => n.name,
          getColor: [...colors.text, 255],
          outlineWidth: NAME_OUTLINE,
          outlineColor: [...colors.outline, 255],
          getSize: textPx(NETWORK_STYLE.namePx),
          sizeUnits: 'pixels',
          fontFamily,
          fontWeight: 400,
          characterSet: nameCharacters,
          getTextAnchor: 'start',
          getAlignmentBaseline: 'center',
          getPixelOffset: [NAME_OFFSET_PX, 0],
          fontSettings: NAME_FONT,
          updateTriggers: colorTriggers,
        }),
      );
    }
    if (clusterLabelLayer && nodesOverBubbles) list.push(clusterLabelLayer);
    // Les noms des comptes de la sélection « @ » : le dessin des noms, au fondu de leurs anneaux.
    if (fontFamily && placedSelectionNames.length > 0) {
      list.push(
        new TextLayer<SelectionName>({
          id: SELECTION_NAMES_LAYER_ID,
          data: placedSelectionNames,
          visible: selectionShown,
          opacity: clusterFade + networkFade,
          pickable: true,
          getPosition: (n) => n.p,
          getText: (n) => n.text,
          getColor: [...colors.text, 255],
          outlineWidth: NAME_OUTLINE,
          outlineColor: [...colors.outline, 255],
          getSize: textPx(NETWORK_STYLE.namePx),
          sizeUnits: 'pixels',
          fontFamily,
          fontWeight: 400,
          characterSet: nameCharacters,
          getTextAnchor: 'start',
          getAlignmentBaseline: 'center',
          getPixelOffset: [NAME_OFFSET_PX, 0],
          fontSettings: NAME_FONT,
          updateTriggers: colorTriggers,
        }),
      );
    }

    // ── « Vous » : à toutes les échelles, sur sa bulle à l'échelle Carte ; petit à l'échelle Carte,
    // en balise à l'échelle Réseau, en fondu avec les bulles (15/10) ; touchable (03/12 : la carte
    // « Vous êtes ici »). Le compte de `?account=` (04/11) : le même dessin, à la couleur de sa
    // communauté, au-dessus de « Vous », et touchable (sa carte de profil). ──
    const markers: { prefix: string; point: [number, number]; text: string; color: RGB; pickable: boolean }[] = [];
    if (mePoint) markers.push({ prefix: ME_LAYER_PREFIX.slice(0, -1), point: mePoint, text: meLabel, color: colors.accent, pickable: meTouchable });
    if (accountPoint && account) {
      markers.push({ prefix: ACCOUNT_LAYER_PREFIX.slice(0, -1), point: accountPoint, text: account.name, color: rgb(account.community), pickable: true });
    }
    for (const marker of markers) {
      const { point: markerPoint, color: markerColor, text: markerText, pickable: markerPickable } = marker;
      const sets: { key: string; spec: MeSpec; opacity: number }[] = [
        // Compact aux échelles Carte et Clusters (C5), en balise à l'échelle Réseau.
        { key: 'map', spec: ME_MAP, opacity: 1 - networkFade },
        { key: 'network', spec: ME_NETWORK, opacity: networkFade },
      ];
      for (const { key, spec, opacity } of sets) {
        const visible = opacity > 0.01;
        if (spec.haloPx > 0) {
          list.push(
            new ScatterplotLayer<[number, number]>({
              id: `${marker.prefix}-halo-${key}`,
              data: [markerPoint],
              visible,
              opacity,
              getPosition: (p) => p,
              getRadius: spec.haloPx,
              radiusUnits: 'pixels',
              getFillColor: [...markerColor, alpha(spec.haloAlpha)],
              updateTriggers: colorTriggers,
            }),
          );
        }
        const rings = [{ radius: spec.ringPx, alpha: spec.ringAlpha }];
        if (rings.length > 0) {
          list.push(
            new ScatterplotLayer<{ radius: number; alpha: number }>({
              id: `${marker.prefix}-rings-${key}`,
              data: rings,
              visible,
              opacity,
              getPosition: () => markerPoint,
              getRadius: (r) => r.radius,
              radiusUnits: 'pixels',
              filled: false,
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: NETWORK_STYLE.ringStrokePx,
              getLineColor: (r) => [...markerColor, alpha(r.alpha)],
              updateTriggers: { ...colorTriggers, getPosition: markerPoint },
            }),
          );
        }
        list.push(
          new ScatterplotLayer<[number, number]>({
            id: `${marker.prefix}-${key}`,
            data: [markerPoint],
            visible,
            opacity,
            getPosition: (p) => p,
            getRadius: spec.discPx,
            radiusUnits: 'pixels',
            pickable: markerPickable,
            stroked: spec.outlinePx > 0,
            lineWidthUnits: 'pixels',
            getLineWidth: spec.outlinePx,
            getLineColor: [...colors.outline, 255],
            getFillColor: [...markerColor, 255],
            updateTriggers: colorTriggers,
          }),
        );
        if (fontFamily) {
          list.push(
            new TextLayer<[number, number]>({
              id: `${marker.prefix}-label-${key}`,
              data: [markerPoint],
              visible,
              opacity,
              pickable: markerPickable,
              getPosition: (p) => p,
              getText: () => markerText,
              getColor: [...colors.text, 255],
              outlineWidth: NAME_OUTLINE,
              outlineColor: [...colors.outline, 255],
              getSize: textPx(spec.labelPx),
              sizeUnits: 'pixels',
              fontFamily,
              fontWeight: 400,
              characterSet: nameCharacters,
              getTextAnchor: 'start',
              getAlignmentBaseline: 'center',
              getPixelOffset: [meLabelOffsetPx(spec), 0],
              fontSettings: NAME_FONT,
              updateTriggers: { ...colorTriggers, getText: markerText },
            }),
          );
        }
      }
    }
    // ── La flèche au bord (desktop, DK3) : vers la balise hors de l'écran ; un clic y fait glisser la carte. ──
    if (edge && account) {
      const arrowColor = rgb(account.community);
      list.push(
        new ScatterplotLayer<typeof edge>({
          id: `${ARROW_LAYER_PREFIX}disc`,
          data: [edge],
          pickable: true,
          getPosition: (a) => a.position,
          getRadius: ARROW_DISC_PX,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: ARROW_OUTLINE_PX,
          getLineColor: [...colors.outline, 255],
          getFillColor: [...arrowColor, 255],
          transitions: { getPosition: ARROW_TRANSITION_MS },
          updateTriggers: colorTriggers,
        }),
        new IconLayer<typeof edge>({
          id: `${ARROW_LAYER_PREFIX}icon`,
          data: [edge],
          pickable: true,
          getPosition: (a) => a.position,
          getIcon: () => ARROW_ICON,
          getSize: ARROW_ICON_PX,
          sizeUnits: 'pixels',
          getAngle: (a) => a.angle,
          getColor: [...colors.outline, 255],
          transitions: { getPosition: ARROW_TRANSITION_MS },
          updateTriggers: colorTriggers,
        }),
      );
    }
    // ── Desktop (DK7, esquisse D9) : la Recherche du panneau — une balise par compte trouvé (le dessin
    // de « Vous » à la couleur de sa communauté, compact aux échelles Carte et Clusters, en balise à
    // l'échelle Réseau), son nom quand il a la place ; la ligne survolée par-dessus, avec un halo et
    // son nom toujours écrit ; touchables (la carte de profil dans le panneau). ──
    if (searchPoints.length > 0 || searchHoveredPoint) {
      const hoveredItem: SearchPoint | null =
        searchHovered && searchHoveredPoint
          ? { key: searchHovered.key, community: searchHovered.community, p: searchHoveredPoint, x: searchHoveredPoint[0], y: searchHoveredPoint[1], text: searchHovered.label }
          : null;
      const rest = hoveredItem ? searchPoints.filter((d) => d.key !== hoveredItem.key) : searchPoints;
      const drawn = hoveredItem ? [...rest, hoveredItem] : rest;
      const labelled = hoveredItem ? [...placedSearchLabels.filter((d) => d.key !== hoveredItem.key), hoveredItem] : placedSearchLabels;
      const searchTriggers = { ...colorTriggers, getPosition: drawn, getText: labelled };
      if (hoveredItem) {
        list.push(
          new ScatterplotLayer<SearchPoint>({
            id: `${SEARCH_LAYER_PREFIX}hover-halo`,
            data: [hoveredItem],
            getPosition: (d) => d.p,
            getRadius: SEARCH_HOVER_HALO.px,
            radiusUnits: 'pixels',
            getFillColor: (d) => [...rgb(d.community), alpha(SEARCH_HOVER_HALO.alpha)],
            updateTriggers: searchTriggers,
          }),
        );
      }
      const sets: { key: string; spec: MeSpec; opacity: number }[] = [
        { key: 'map', spec: ME_MAP, opacity: 1 - networkFade },
        { key: 'network', spec: ME_NETWORK, opacity: networkFade },
      ];
      for (const { key, spec, opacity } of sets) {
        const visible = opacity > 0.01;
        list.push(
          new ScatterplotLayer<SearchPoint>({
            id: `${SEARCH_LAYER_PREFIX}rings-${key}`,
            data: drawn,
            visible,
            opacity,
            getPosition: (d) => d.p,
            getRadius: spec.ringPx,
            radiusUnits: 'pixels',
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: NETWORK_STYLE.ringStrokePx,
            getLineColor: (d) => [...rgb(d.community), alpha(spec.ringAlpha)],
            updateTriggers: searchTriggers,
          }),
          new ScatterplotLayer<SearchPoint>({
            id: `${SEARCH_LAYER_PREFIX}disc-${key}`,
            data: drawn,
            visible,
            opacity,
            pickable: true,
            getPosition: (d) => d.p,
            getRadius: spec.discPx,
            radiusUnits: 'pixels',
            stroked: spec.outlinePx > 0,
            lineWidthUnits: 'pixels',
            getLineWidth: spec.outlinePx,
            getLineColor: [...colors.outline, 255],
            getFillColor: (d) => [...rgb(d.community), 255],
            updateTriggers: searchTriggers,
          }),
        );
        if (fontFamily && labelled.length > 0) {
          list.push(
            new TextLayer<SearchPoint>({
              id: `${SEARCH_LAYER_PREFIX}label-${key}`,
              data: labelled,
              visible,
              opacity,
              pickable: true,
              getPosition: (d) => d.p,
              getText: (d) => d.text,
              getColor: [...colors.text, 255],
              outlineWidth: NAME_OUTLINE,
              outlineColor: [...colors.outline, 255],
              getSize: textPx(spec.labelPx),
              sizeUnits: 'pixels',
              fontFamily,
              fontWeight: 400,
              characterSet: nameCharacters,
              getTextAnchor: 'start',
              getAlignmentBaseline: 'center',
              getPixelOffset: [meLabelOffsetPx(spec), 0],
              fontSettings: NAME_FONT,
              updateTriggers: searchTriggers,
            }),
          );
        }
      }
    }
    // ── La flèche au bord vers la ligne survolée de la Recherche (DK7), hors de l'écran ; un clic y fait
    // glisser la carte, à la même échelle. ──
    if (searchEdge && searchHovered) {
      const arrowColor = rgb(searchHovered.community);
      list.push(
        new ScatterplotLayer<typeof searchEdge>({
          id: `${SEARCH_ARROW_LAYER_PREFIX}disc`,
          data: [searchEdge],
          pickable: true,
          getPosition: (a) => a.position,
          getRadius: ARROW_DISC_PX,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: ARROW_OUTLINE_PX,
          getLineColor: [...colors.outline, 255],
          getFillColor: [...arrowColor, 255],
          transitions: { getPosition: ARROW_TRANSITION_MS },
          updateTriggers: colorTriggers,
        }),
        new IconLayer<typeof searchEdge>({
          id: `${SEARCH_ARROW_LAYER_PREFIX}icon`,
          data: [searchEdge],
          pickable: true,
          getPosition: (a) => a.position,
          getIcon: () => ARROW_ICON,
          getSize: ARROW_ICON_PX,
          sizeUnits: 'pixels',
          getAngle: (a) => a.angle,
          getColor: [...colors.outline, 255],
          transitions: { getPosition: ARROW_TRANSITION_MS },
          updateTriggers: colorTriggers,
        }),
      );
    }
    // ── Desktop (DK4) : les auteurs du feed du panneau (esquisse D3 v2, `FEED_*_STYLE`). ──
    if (feedReading && feedReadingPoint) {
      const readingColor = rgb(feedReading.community);
      list.push(
        new ScatterplotLayer<[number, number]>({
          id: `${FEED_LAYER_PREFIX}reading-halo`,
          data: [feedReadingPoint],
          getPosition: (p) => p,
          getRadius: FEED_READING_STYLE.haloPx,
          radiusUnits: 'pixels',
          getFillColor: [...colors.accent, alpha(FEED_READING_STYLE.haloAlpha)],
          updateTriggers: { getFillColor: colors.version },
        }),
        new ScatterplotLayer<[number, number]>({
          id: `${FEED_LAYER_PREFIX}reading-ring`,
          data: [feedReadingPoint],
          getPosition: (p) => p,
          getRadius: FEED_READING_STYLE.ringPx,
          radiusUnits: 'pixels',
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: FEED_READING_STYLE.ringStrokePx,
          getLineColor: [...colors.accent, alpha(FEED_READING_STYLE.ringAlpha)],
          updateTriggers: { getLineColor: colors.version },
        }),
        new ScatterplotLayer<[number, number]>({
          id: `${FEED_LAYER_PREFIX}reading-point`,
          data: [feedReadingPoint],
          getPosition: (p) => p,
          getRadius: FEED_READING_STYLE.pointPx,
          radiusUnits: 'pixels',
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: FEED_READING_STYLE.pointOutlinePx,
          getLineColor: [...colors.labelText, 255],
          getFillColor: [...readingColor, 255],
          updateTriggers: colorTriggers,
        }),
      );
      if (fontFamily && feedReading.label) {
        list.push(
          new TextLayer<[number, number]>({
            id: `${FEED_LAYER_PREFIX}reading-label`,
            data: [feedReadingPoint],
            getPosition: (p) => p,
            getText: () => feedReading.label,
            getColor: [...colors.labelText, 255],
            getSize: textPx(FEED_READING_STYLE.labelPx),
            sizeUnits: 'pixels',
            fontFamily,
            fontWeight: 400,
            characterSet: nameCharacters,
            getTextAnchor: 'middle',
            getAlignmentBaseline: 'top',
            getPixelOffset: [0, FEED_READING_STYLE.labelOffsetPx + FEED_READING_STYLE.labelPadding[1]],
            background: true,
            backgroundPadding: [...FEED_READING_STYLE.labelPadding],
            backgroundBorderRadius: FEED_READING_STYLE.labelRadius,
            getBackgroundColor: [...colors.labelBackground, alpha(FEED_READING_STYLE.labelBackgroundAlpha)],
            getBorderColor: [...colors.accent, alpha(FEED_READING_STYLE.labelBorderAlpha)],
            getBorderWidth: FEED_READING_STYLE.labelBorderPx,
            fontSettings: NAME_FONT,
            updateTriggers: { getText: feedReading.label, getColor: colors.version, getBackgroundColor: colors.version, getBorderColor: colors.version },
          }),
        );
      }
      if (feedEdge) {
        list.push(
          new ScatterplotLayer<typeof feedEdge>({
            id: `${FEED_ARROW_LAYER_PREFIX}disc`,
            data: [feedEdge],
            pickable: true,
            getPosition: (a) => a.position,
            getRadius: ARROW_DISC_PX,
            radiusUnits: 'pixels',
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: ARROW_OUTLINE_PX,
            getLineColor: [...colors.outline, 255],
            getFillColor: [...readingColor, 255],
            transitions: { getPosition: ARROW_TRANSITION_MS },
            updateTriggers: colorTriggers,
          }),
          new IconLayer<typeof feedEdge>({
            id: `${FEED_ARROW_LAYER_PREFIX}icon`,
            data: [feedEdge],
            pickable: true,
            getPosition: (a) => a.position,
            getIcon: () => ARROW_ICON,
            getSize: ARROW_ICON_PX,
            sizeUnits: 'pixels',
            getAngle: (a) => a.angle,
            getColor: [...colors.outline, 255],
            transitions: { getPosition: ARROW_TRANSITION_MS },
            updateTriggers: colorTriggers,
          }),
        );
      }
    }
    return list.filter((layer): layer is Layer => layer !== null);
  }, [
    feedReading, feedReadingPoint, feedEdge,
    searchPoints, searchHovered, searchHoveredPoint, placedSearchLabels, searchEdge,
    colors, me, relations, foundRelations, missingRelations, visibleLines, selectionNames, placedSelectionNames, selectionShown, clusterFade, linesFade, networkFade, networkActive, base.nodes, tiles, mapFade, glide,
    nodesFade, nodesActive, nodesShown, nodesArrival, nodesOverBubbles, nodesRetreat, expertDegreeScale, nodeSizes, nodeSizing, expert, namesFade, namesActive,
    glided, dots, labels, characterSet, fontFamily, placedNames, nameCharacters, mePoint, meLabel, meTouchable, account, accountPoint,
    hasClusters, clusterActive, clusterFade, clusterBurst, minorFade, majorClusters, minorClusters,
    placedClusterLabels, clusterCharacters, clusterShapes, shapeData, communityShapeData, communityShapeLabels,
    litSet, chosenSet, litKey, chosenKey, selectedSub, hoveredSub, selectedRings, edge,
    relationPoints, bubbles, glideShare, tabRelations, tabFound, tabMissing,
    step, fit, textPx,
  ]);

  // Avant la taille du canevas, une vue neutre ; deck.gl repart de `initialView` à chaque nouvel objet.
  const deckInitialView = useMemo(() => ({ [VIEW_ID]: initialView ?? { target: [0, 0, 0] as [number, number, number], zoom: 0 } }), [initialView]);

  // Glisser la carte vers un point, à la même échelle (la flèche au bord, DK3).
  const glideTo = useCallback(
    (point: [number, number] | null) => {
      const current = viewRef.current ?? initialView;
      if (!point || !current || !limits) return;
      const zoom = clampZoom(current.zoom, limits);
      const target: [number, number, number] = [...cameraTargetFor(point, zoom, rightInset), 0];
      userMovedRef.current = true;
      const nextView: InitialView = reducedMotion || !viewRef.current
        ? { target, zoom, ...limits }
        : { target, zoom, ...limits, transitionDuration: ZOOM_TRANSITION_MS, transitionInterpolator: interpolator, transitionEasing: easeInOutCubic };
      setInitialView((previous) => freshInitialView(previous, nextView));
      if (reducedMotion || !viewRef.current) {
        viewRef.current = { target, zoom };
        followCamera(zoom);
      }
    },
    [initialView, limits, rightInset, reducedMotion, interpolator, followCamera],
  );

  const handleClick = useCallback(
    (info: PickingInfo) => {
      if (info.layer?.id === NAMES_LAYER_ID && info.object) {
        onNamePress(info.object as NameDatum);
        return;
      }
      if (info.layer?.id === SELECTION_NAMES_LAYER_ID && info.object) {
        onSelectionNamePress?.((info.object as SelectionName).account);
        return;
      }
      // DK5 : un point nommé de l'onglet de Relations → sa carte de profil ; un point sans nom laisse
      // passer le clic à la bulle dessous (la modale), comme s'il n'y était pas.
      if (info.layer?.id.startsWith(TAB_LAYER_PREFIX) && info.object) {
        const r = info.object as MapRelation;
        const named = relationNameAt.get(`${r.x}|${r.y}`);
        if (named) {
          onNamePress(named);
          return;
        }
      }
      if (info.layer?.id.startsWith(ACCOUNT_LAYER_PREFIX) && info.picked) {
        onAccountPress?.();
        return;
      }
      if (info.layer?.id.startsWith(ME_LAYER_PREFIX) && info.picked) {
        onMePress?.();
        return;
      }
      // Desktop (DK7) : la flèche vers la ligne survolée de la Recherche ; puis une balise de la
      // Recherche → la carte de profil du compte dans le panneau.
      if (info.layer?.id.startsWith(SEARCH_ARROW_LAYER_PREFIX) && info.picked) {
        onSearchArrowPress?.();
        glideTo(searchHoveredPoint);
        return;
      }
      if (info.layer?.id.startsWith(SEARCH_LAYER_PREFIX) && info.object) {
        onSearchMarkPress?.((info.object as SearchPoint).key);
        return;
      }
      // La flèche au bord (DK3) : la carte glisse vers la balise, à la même échelle.
      if (info.layer?.id.startsWith(ARROW_LAYER_PREFIX) && info.picked) {
        onAccountArrowPress?.();
        glideTo(accountPoint);
        return;
      }
      // Desktop (DK4) : la flèche vers l'auteur du post lu ; la carte glisse vers lui, à la même échelle.
      if (info.layer?.id.startsWith(FEED_ARROW_LAYER_PREFIX) && info.picked) {
        onFeedArrowPress?.();
        glideTo(feedReadingPoint);
        return;
      }
      // Mode expert (17/12) : le nom d'une communauté ouvre sa fiche, comme sa bulle.
      if (info.layer?.id === BUBBLE_LABEL_LAYER_ID && info.object) {
        onCommunityPress((info.object as Label).id, [info.x, info.y]);
        return;
      }
      if (!info.coordinate) return;
      const point: [number, number] = [info.coordinate[0], info.coordinate[1]];
      // À l'échelle Clusters, une sous-communauté (à sa place finale) ; sinon une bulle, tant qu'elle se voit.
      if (clusterFade >= 0.5 && clusters) {
        const shown = minorShown ? clusters : clusters.filter((c) => !c.minor);
        // Essai des flaques : la flaque touchée, les plus petites d'abord (une petite posée sur une grande).
        const key = clusterShapes
          ? shapeAt(point, clusterShapes.byKey, shown.slice().sort((a, b) => a.size - b.size).map((c) => c.key))
          : clusterAt(point, shown);
        const cluster = key ? clusters.find((c) => c.key === key) : undefined;
        if (cluster) onClusterPress(cluster.key, cluster.community, [info.x, info.y]);
        else onEmptyPress?.();
        return;
      }
      // Échelle Réseau : un clic qui rate un nom ou un point ne ferme rien (05/11).
      if (mapFade < 0.5) return;
      // Essai des flaques : la flaque de communauté touchée, les plus petites d'abord.
      const community = clusterShapes
        ? shapeAt(point, clusterShapes.communities, communities.slice().sort((a, b) => a.size - b.size).map((c) => c.id))
        : bubbleAt(point, glided);
      if (community !== null) onCommunityPress(community, [info.x, info.y]);
      else onEmptyPress?.();
    },
    [glided, mapFade, clusterFade, minorShown, clusters, clusterShapes, communities, onCommunityPress, onClusterPress, onEmptyPress, onNamePress, onSelectionNamePress, onAccountPress, onMePress, onAccountArrowPress, onFeedArrowPress, onSearchArrowPress, onSearchMarkPress, glideTo, accountPoint, feedReadingPoint, searchHoveredPoint, relationNameAt],
  );

  // Desktop (DK4, « Suivre la lecture ») : la carte glisse vers l'auteur du post lu, à la même échelle,
  // une fois qu'il est resté lu un moment (défiler vite ne la fait pas courir d'un auteur à l'autre) ;
  // jamais juste après un geste sur la carte ni le pointeur sur elle (on ne la reprend pas des mains) ;
  // un auteur déjà dans la zone centrale de la partie visible : la carte ne bouge pas (06/11).
  // Le mouvement réduit (système) : glideTo saute au lieu de glisser.
  const feedReadingKey = feedReading?.key ?? null;
  const feedReadingPointRef = useRef(feedReadingPoint);
  feedReadingPointRef.current = feedReadingPoint;
  const glideToRef = useRef(glideTo);
  glideToRef.current = glideTo;
  const initialViewRef = useRef(initialView);
  initialViewRef.current = initialView;
  useEffect(() => {
    // Un autre post lu : la carte le suit de nouveau (la reprise à la main valait pour le précédent).
    followTakenOverRef.current = false;
    if (!followFeed || feedReadingKey === null) return;
    const timer = window.setTimeout(() => {
      if (pointerOnMapRef.current || Date.now() - lastGestureAtRef.current < FEED_FOLLOW_GESTURE_PAUSE_MS) {
        // La carte ne suivra pas ce post : sa flèche reste, même le pointeur parti.
        followTakenOverRef.current = true;
        return;
      }
      const point = feedReadingPointRef.current;
      // Une carte que personne n'a encore touchée (22/12, `/discover`) : deck.gl n'a rien rapporté, elle est à sa vue
      // de départ — sans elle, la carte ne suivait pas avant le premier geste ; notée ici, elle glisse au lieu de sauter.
      const start = initialViewRef.current;
      if (!viewRef.current && start) viewRef.current = { target: [start.target[0], start.target[1], 0], zoom: start.zoom };
      const view = viewRef.current;
      if (!point || !view || !size || isInFollowZone(point, view, size, rightInset)) return;
      glideToRef.current(point);
    }, FEED_FOLLOW_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [followFeed, feedReadingKey, size, rightInset]);

  // L'infobulle d'un nom survolé (desktop, DK3) : posée au survol (aucun geste en cours), retirée dès
  // que la carte bouge (un seul changement d'état au début du geste).
  const [tooltip, setTooltip] = useState<{ name: TooltipName; x: number; y: number } | null>(null);
  const tooltipRef = useRef(tooltip);
  tooltipRef.current = tooltip;
  // DK6 (esquisse D7) : la bulle de sous-communauté survolée à l'échelle Clusters — dite à la fiche
  // (`onSubHover`), son infobulle posée à côté du pointeur ; retirée elle aussi dès que la carte bouge.
  const [subTip, setSubTip] = useState<{ key: string; x: number; y: number } | null>(null);
  const subTipRef = useRef(subTip);
  subTipRef.current = subTip;
  const onSubHoverRef = useRef(onSubHover);
  onSubHoverRef.current = onSubHover;
  const clearSubHover = useCallback(() => {
    if (!subTipRef.current) return;
    subTipRef.current = null;
    setSubTip(null);
    onSubHoverRef.current?.(null);
  }, []);
  const subHoverAt = useCallback(
    (info: PickingInfo): string | null => {
      if (!onSubHover || !info.coordinate || clusterFade < 0.5 || !clusters || clusterShapes) return null;
      const shown = minorShown ? clusters : clusters.filter((c) => !c.minor);
      return clusterAt([info.coordinate[0], info.coordinate[1]], shown);
    },
    [onSubHover, clusterFade, clusters, clusterShapes, minorShown],
  );
  const handleHover = useCallback(
    (info: PickingInfo) => {
      const subKey = info.layer ? null : subHoverAt(info);
      if (subKey) {
        if (subTipRef.current?.key !== subKey) {
          const next = { key: subKey, x: info.x, y: info.y };
          subTipRef.current = next;
          setSubTip(next);
          onSubHover?.(subKey);
        }
      } else clearSubHover();
      if (!nameTooltips) return;
      const name: TooltipName | null =
        info.layer?.id === NAMES_LAYER_ID && info.object
          ? (info.object as NameDatum)
          : info.layer?.id === SELECTION_NAMES_LAYER_ID && info.object
            ? (info.object as SelectionName).account
            : info.layer?.id.startsWith(TAB_LAYER_PREFIX) && info.object
              ? (relationNameAt.get(`${(info.object as MapRelation).x}|${(info.object as MapRelation).y}`) ?? null)
              : null;
      if (name) {
        const current = tooltipRef.current;
        if (current && current.name.key === name.key) return;
        setTooltip({ name, x: info.x, y: info.y });
      } else if (tooltipRef.current) {
        setTooltip(null);
      }
    },
    [nameTooltips, relationNameAt, subHoverAt, onSubHover, clearSubHover],
  );
  // L'échelle Clusters quittée : plus de bulle survolée.
  useEffect(() => {
    if (clusterFade < 0.5) clearSubHover();
  }, [clusterFade, clearSubHover]);
  useEffect(() => {
    if (!namesActive && !selectionShown && tooltipRef.current) setTooltip(null);
  }, [namesActive, selectionShown]);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={label}
      className="absolute inset-0 overflow-hidden"
      // DK4 : le pointeur sur la carte suspend « Suivre la lecture » (un ref : aucun rendu).
      onPointerEnter={() => {
        pointerOnMapRef.current = true;
      }}
      onPointerLeave={() => {
        pointerOnMapRef.current = false;
      }}
    >
      <DeckGL
        views={views}
        deviceProps={deviceProps}
        initialViewState={deckInitialView}
        // Trackpad : pincer zoome à vitesse normale, défiler à deux doigts zoome aussi ; pas d'élan
        // sur le zoom (MapController).
        controller={{
          type: MapController,
          dragRotate: false,
          touchRotate: false,
          keyboard: true,
          inertia: !reducedMotion,
          trackpadGesture: true,
          multiTouchDrag: 'pan',
        }}
        useDevicePixels={Math.min(MAX_DEVICE_PIXELS, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)}
        layers={layers}
        style={{ position: 'absolute', inset: '0', background: 'transparent' }}
        onResize={({ width, height }) => setSize((previous) => (previous?.width === width && previous?.height === height ? previous : { width, height }))}
        onViewStateChange={({ viewState, interactionState }) => {
          if (interactionState?.isDragging || interactionState?.isPanning || interactionState?.isZooming) {
            userMovedRef.current = true;
            lastGestureAtRef.current = Date.now();
            followTakenOverRef.current = true;
          }
          // Suivi seulement : deck.gl garde la main sur sa caméra.
          const state = viewState as { target?: number[]; zoom?: number | number[]; zoomX?: number };
          const zoom = state.zoomX ?? (Array.isArray(state.zoom) ? state.zoom[0] : state.zoom) ?? 0;
          const [x = 0, y = 0] = state.target ?? [];
          viewRef.current = { target: [x, y, 0], zoom };
          followCamera(zoom);
          if (tooltipRef.current) setTooltip(null);
          clearSubHover();
        }}
        onClick={handleClick}
        onHover={nameTooltips || onSubHover ? handleHover : undefined}
        getCursor={({ isHovering, isDragging }) => (isDragging ? 'grabbing' : isHovering || subTipRef.current ? 'pointer' : 'grab')}
        onAfterRender={() => {
          if (perf) showPerf();
          if (reportedRef.current || !initialView || bubbles.length === 0) return;
          reportedRef.current = true;
          onFirstRender();
        }}
        onError={() => onError()}
      />
      {meTip ? <MeTipAnchor point={mePoint} viewRef={viewRef} initialView={initialView} size={size} rightInset={rightInset} /> : null}
      {communityTip ? <CommunityTipAnchor bubbles={glided} shown={mapFade > 0.5} viewRef={viewRef} initialView={initialView} size={size} rightInset={rightInset} /> : null}
      {perf ? (
        <div
          ref={perfRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-16 left-2 z-10 rounded-tile bg-surface-inverse/80 px-2 py-1 font-display text-micro text-on-inverse"
        />
      ) : null}
      {subTip && subTooltipFor ? <SubTooltip at={subTip} offset={TOOLTIP_OFFSET_PX} content={subTooltipFor(subTip.key)} /> : null}
      {tooltip ? (
        <div
          aria-hidden="true"
          style={{ left: tooltip.x + TOOLTIP_OFFSET_PX, top: tooltip.y - TOOLTIP_OFFSET_PX }}
          className="pointer-events-none absolute z-10 flex max-w-[280px] -translate-y-full items-center gap-2 rounded-field border border-panel bg-panel py-1.5 pr-3 pl-1.5 text-label text-on-bg shadow-panel backdrop-blur-panel"
        >
          <ContactAvatar name={tooltip.name.name} avatarUrl={tooltip.name.avatarUrl ?? null} community={tooltip.name.community} />
          <span className="truncate">{tooltip.name.name}</span>
        </div>
      ) : null}
      {/* Les communautés au clavier et au lecteur d'écran : masquées, une à la fois au focus. */}
      <ul className="absolute inset-x-0 top-0 m-0 list-none p-0">
        {bubbles.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              onClick={() => onCommunityPress(b.id)}
              className="sr-only focus:not-sr-only focus:absolute focus:top-24 focus:left-1/2 focus:z-10 focus:-translate-x-1/2 focus:rounded-pill focus:bg-surface-raised focus:px-4 focus:py-2 focus:font-display focus:text-body focus:text-title focus:shadow-dropdown focus:outline-2 focus:outline-interactive"
            >
              {bubbleLabelFor(labelFor(b.id))}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Un point est « à l'écran » pour l'astuce s'il est à cette distance du bord de la partie visible. */
const ME_TIP_INSIDE_PX = 24;

/**
 * Le repère de l'astuce « Ce point, c'est vous » (tutoriel, 10/12) : « Vous » est dessiné par deck.gl,
 * la bulle a besoin d'un élément. Un rond invisible, posé sur « Vous » et déplacé hors de React à chaque
 * image (comme la caméra : `viewRef`) ; caché quand « Vous » sort de la partie visible (sous le panneau
 * desktop compris) — la bulle l'attend. Avant tout geste, deck.gl n'a rien rapporté : la vue de départ
 * (`initialView`) — sans elle, l'astuce attendait un premier zoom (vu sur la beta, 11/12). Rien n'est posé quand l'astuce a été vue ou le tutoriel éteint.
 */
function MeTipAnchor({
  point,
  viewRef,
  initialView,
  size,
  rightInset,
}: {
  point: readonly [number, number] | null;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  initialView: { target: [number, number, number]; zoom: number } | null;
  size: { width: number; height: number } | null;
  rightInset: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const read = () => {
      const state = readTipsState();
      setWanted(!state.off && !state.seen.includes('map_you'));
    };
    read();
    window.addEventListener(TIPS_CHANGE_EVENT, read);
    return () => window.removeEventListener(TIPS_CHANGE_EVENT, read);
  }, []);
  useEffect(() => {
    if (!wanted || !point || !size) return;
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const element = ref.current;
      const view = viewRef.current ?? initialView;
      if (!element) return;
      if (!view || document.hidden) {
        element.style.display = 'none';
        return;
      }
      const [x, y] = projectToScreen(point, view, size);
      const inside = x >= ME_TIP_INSIDE_PX && x <= size.width - rightInset - ME_TIP_INSIDE_PX && y >= ME_TIP_INSIDE_PX && y <= size.height - ME_TIP_INSIDE_PX;
      element.style.display = inside ? 'block' : 'none';
      element.style.transform = `translate(${x}px, ${y}px)`;
    };
    tick();
    return () => window.cancelAnimationFrame(frame);
  }, [wanted, point, viewRef, initialView, size, rightInset]);
  if (!wanted || !point) return null;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      {...tipAnchor('map_you')}
      style={{ display: 'none' }}
      className="pointer-events-none absolute top-0 left-0 -mt-3.5 -ml-3.5 size-7 rounded-pill"
    />
  );
}

/** Le haut (en-tête, chiffres) et le bas (« Calculer ma position → ») de `/discover` sur mobile, hors du choix de la communauté. */
const COMMUNITY_TIP_TOP_PX = 96;
const COMMUNITY_TIP_BOTTOM_PX = 130;

/**
 * Le repère de l'astuce « Qui suit qui, sur une carte » (`/discover`, 22/12) : comme `MeTipAnchor`, un rond invisible qui
 * suit la caméra, ici à la taille d'une bulle de communauté. La plus grande qui tient dans la partie visible, gardée tant
 * qu'elle y est (la carte se recadre à l'arrivée, sur desktop) ; aucune n'y tient entière : la part visible de celle dont
 * le centre y est. Caché quand il n'y en a pas, ou aux échelles où les bulles ont disparu.
 */
function CommunityTipAnchor({
  bubbles,
  shown,
  viewRef,
  initialView,
  size,
  rightInset,
}: {
  bubbles: readonly { id: number; x: number; y: number; r: number }[];
  shown: boolean;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  initialView: { target: [number, number, number]; zoom: number } | null;
  size: { width: number; height: number } | null;
  rightInset: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chosenRef = useRef<number | null>(null);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const read = () => {
      const state = readTipsState();
      setWanted(!state.off && !state.seen.includes('discover_map'));
    };
    read();
    window.addEventListener(TIPS_CHANGE_EVENT, read);
    return () => window.removeEventListener(TIPS_CHANGE_EVENT, read);
  }, []);
  useEffect(() => {
    if (!wanted || !size) return;
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const element = ref.current;
      const view = viewRef.current ?? initialView;
      if (!element) return;
      if (!view || !shown || document.hidden) {
        element.style.display = 'none';
        return;
      }
      const onScreen = (b: { id: number; x: number; y: number; r: number }) => {
        const [x, y] = projectToScreen([b.x, b.y], view, size);
        const r = b.r * 2 ** view.zoom;
        // La place entre le centre et le bord le plus proche de la partie visible.
        const room = Math.min(x, size.width - rightInset - x, y - COMMUNITY_TIP_TOP_PX, size.height - COMMUNITY_TIP_BOTTOM_PX - y);
        return { id: b.id, x, y, r: Math.min(r, room), whole: r <= room };
      };
      const placed = bubbles.map(onScreen).filter((b) => b.r >= ME_TIP_INSIDE_PX);
      const kept = placed.find((b) => b.id === chosenRef.current && b.whole);
      const at = kept ?? placed.sort((a, b) => Number(b.whole) - Number(a.whole) || b.r - a.r)[0];
      chosenRef.current = at?.id ?? null;
      element.style.display = at ? 'block' : 'none';
      if (!at) return;
      element.style.width = `${at.r * 2}px`;
      element.style.height = `${at.r * 2}px`;
      element.style.transform = `translate(${at.x - at.r}px, ${at.y - at.r}px)`;
    };
    tick();
    return () => window.cancelAnimationFrame(frame);
  }, [wanted, shown, bubbles, viewRef, initialView, size, rightInset]);
  if (!wanted) return null;
  return <div ref={ref} aria-hidden="true" {...tipAnchor('discover_map')} style={{ display: 'none' }} className="pointer-events-none absolute top-0 left-0 rounded-pill" />;
}
