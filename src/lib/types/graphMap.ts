/**
 * Contrat de GET /api/graph/v3/communities — l'échelle Carte de la carte v3 (`/app`,
 * `/app/communaute`) : une ligne par communauté de la version en cours du graphe, aucun nœud.
 * Partagé entre la route, le service et le front.
 */

import type { MyNetworkItem } from './myNetwork'

/** La version en cours du graphe (`graph.versions`, ligne `is_current`, migration 071). */
export type GraphVersion = {
  /** `graph.versions.id` : va dans l'URL (`?v=`) et dans les clés de cache. */
  id: number
  /** Date du calcul du graphe, ISO 8601 (« MÀJ du … » de l'en-tête de la carte). */
  calculatedAt: string
}

export type GraphMapCommunity = {
  /** Numéro de la communauté dans la version (`community` de la table de nœuds). */
  id: number
  /** Nombre de comptes du graphe dans la communauté. */
  size: number
  /**
   * Centre, coordonnées du graphe ([0, 1] aujourd'hui) : le barycentre de ses sous-communautés,
   * pondéré par leur taille (depuis le 03/11) ; sans sous-communautés, la moyenne de ses comptes.
   */
  cx: number
  cy: number
  /** Étalement : distance quadratique moyenne au centroïde (√(var x + var y)), même unité. */
  spread: number
}

/**
 * Révision du centre des communautés (`&r=` dans l'URL de GET /api/graph/v3/communities, clé Redis) :
 * à monter quand son calcul change, sinon nginx (7 jours) et Redis (24 h) servent l'ancien centre.
 * 2 : le barycentre des sous-communautés, pondéré par leur taille (03/11) ; 3 : sans les communautés
 * masquées (159, 20/11).
 */
export const MAP_COMMUNITIES_REVISION = 3

export type GraphMapCommunitiesResponse = {
  version: GraphVersion
  /** Toutes les communautés de la version, par numéro croissant. Leur nombre n'est pas fixé. */
  communities: GraphMapCommunity[]
}

/*
 * C5 — l'échelle Clusters : les sous-communautés de la version en cours (`sub_community`, `C.k`), en
 * agrégats seulement — ni id ni label de nœud.
 * Les noms ne voyagent pas ici : ils sont dans le catalogue (`graph.sub_communities`, 081 ; lu par
 * le layout de l'app, `useCommunities`), qui se corrige en une heure.
 */

/** Une sous-communauté : son disque de la carte (le calcul du graphe les dessine en disques). */
export type GraphMapCluster = {
  /** `sub_community` de la table de nœuds : `C.k`. */
  key: string
  /** La communauté qui la contient (C de `C.k`). */
  community: number
  /** Comptes de la sous-communauté (bruit non compris). */
  size: number
  /** Comptes du bruit dessinés dans son disque (`sub_host`). */
  noise: number
  /** Centre et rayon, coordonnées du graphe : le disque du calcul (085), sinon une estimation. */
  cx: number
  cy: number
  r: number
}

/**
 * Révision de la géométrie de la route (`&r=` dans l'URL, clé Redis) : à monter quand le calcul des
 * disques change, pour que nginx et les navigateurs ne servent pas l'ancienne réponse (gardée 7 jours
 * par nginx sous l'URL). 2 : les disques du calcul (085), 19/10 ; 3 : sans le bruit, 19/10 ; 4 : sans
 * les sous-communautés des communautés masquées (159, 20/11). Le filtre se fait après Redis : un
 * masquage changé en base demande une révision de plus (nginx garde l'URL 7 jours).
 */
export const MAP_CLUSTERS_REVISION = 4

/**
 * GET /api/graph/v3/map/clusters?v= — publique. `clusters` vide : la version n'a pas de
 * sous-communautés (le bouton Cluster reste « bientôt »).
 */
export type GraphMapClustersResponse = {
  version: GraphVersion
  /** Par communauté puis par numéro de sous-communauté. */
  clusters: GraphMapCluster[]
  /**
   * Sous-communautés dont le disque est estimé depuis les comptes (pas de disque en base, 085) :
   * si tous le sont, la réponse n'est gardée que quelques minutes (elle se corrige seule quand les
   * disques arrivent) ; quelques-uns, des sous-communautés sans nom : gardée comme les autres.
   */
  estimated: number
}

/*
 * C2 — l'échelle Réseau : les nœuds, les noms, ma position et mes relations.
 *
 * Les nœuds voyagent à plat (`nodes` = [x, y, community, degree, x, y, …], pas de 4) : quatre
 * nombres par nœud et RIEN d'autre — ni id (= id X), ni label. Coordonnées du graphe ([0, 1]),
 * arrondies à 1e-6 ; la carte les tourne (`toMapSpace`).
 */

/** Nombre de valeurs par nœud dans `nodes` (x, y, community, degree). */
export const MAP_NODE_STRIDE = 4

/**
 * Révision des points du fond et des tuiles (`&r=` dans l'URL de GET /api/graph/v3/map/base et
 * /map/tiles, clé Redis du fond) : à monter quand ce qu'elles rendent change, sinon nginx (7 jours) et
 * les navigateurs (1 h) servent l'ancienne réponse sous l'URL. 1 : sans les comptes des communautés
 * masquées (159 ; Fanny, 05/12). Le filtre se fait en base : un masquage changé en base demande une
 * révision de plus.
 */
export const MAP_NODES_REVISION = 1

/**
 * Le degré que portent les nœuds (réunion du 17/12, `/admin` › Réglages › La carte) : `twitter`, la
 * colonne `degree` de la table (les liens des archives X) ; `bm`, les liens Bluesky + Mastodon des
 * membres (199, `graph.node_degrees_bm` ; `&deg=bm` dans l'URL du fond et des tuiles). La coupe (les
 * plus gros degrés gardés) suit toujours le degré Twitter.
 */
export type MapDegreeSource = 'twitter' | 'bm'

/** GET /api/graph/v3/map/base?v= — le fond : les plus gros degrés de toute la version. */
export type GraphMapBaseResponse = {
  version: GraphVersion
  nodes: number[]
  /** `bm` quand le degré Bluesky + Mastodon est servi ; absent : le degré Twitter (aussi quand `bm`
   *  est demandé sans 199, réponse alors en `no-store`). */
  degree?: 'bm'
}

/** Une tuile : niveau `z` (2^z tuiles par côté du carré [0, 1]²), colonne `tx` (x), ligne `ty` (y). */
export type GraphMapTileId = { z: number; tx: number; ty: number }

/** GET /api/graph/v3/map/tiles?v=&z=&tx=&ty= — les plus gros degrés d'une tuile. */
export type GraphMapTileResponse = GraphMapTileId & {
  version: GraphVersion
  nodes: number[]
  /** Le degré servi (voir GraphMapBaseResponse). */
  degree?: 'bm'
}

/** Un nom de la carte : une personne montrable (064) ou une personne morale, à son nœud. */
export type GraphMapName = {
  /** Clé de la carte de profil (`i:<identité>` / `x:<id X>`), comme la recherche. */
  key: string
  name: string
  x: number
  y: number
  community: number
  /**
   * La photo d'un membre, celle de son identité (102, DK3 : l'infobulle d'un nom à l'échelle
   * Réseau) ; absente ou null : l'initiale (personne morale, membre sans photo, « séparément »).
   */
  avatarUrl?: string | null
}

/** GET /api/graph/v3/map/names?v= — authentifiée, no-store ; les plus gros degrés d'abord. */
export type GraphMapNamesResponse = {
  version: GraphVersion
  names: GraphMapName[]
}

/**
 * GET /api/graph/v3/map/account?v=&key= — authentifiée, no-store : la position d'UN compte de la
 * carte de profil (« Voir sur la carte → », 04/11), au même filtre que les noms (118). La version
 * est celle en cours : une page restée sur une autre ne s'en sert pas.
 */
export type GraphMapAccountResponse = {
  version: GraphVersion
  account: GraphMapName
}

/**
 * Ma position : mon nœud X (`node`), sinon (`median`, 132) l'abonnement le plus près de la médiane
 * de mes abonnements placés de ma sous-communauté majoritaire (toute la communauté sans
 * sous-communauté) ; `community` = la majoritaire de mes abonnements.
 */
export type GraphMapPosition = {
  x: number
  y: number
  community: number | null
  source: 'node' | 'median'
}

/** Nombre de valeurs par relation dans `relations` (x, y, community, found 0 | 1). */
export const MAP_RELATION_STRIDE = 4

/**
 * GET /api/graph/v3/map/me?v= — authentifiée, no-store. `position` null : aucun de mes
 * abonnements n'est dans le graphe (carte sans « Vous »). `relations` : mes abonnements placés,
 * à plat ([x, y, community, found, …] ; found = 1 retrouvé sur Bluesky / Mastodon, 0 sinon).
 */
export type GraphMapMeResponse = {
  version: GraphVersion
  position: GraphMapPosition | null
  relations: number[]
  /** Vrai si la liste a été coupée au plafond (les plus gros degrés sont gardés). */
  truncated: boolean
  /**
   * La sous-communauté de mon nœud X (`C.k`), seulement avec `source: node` (04/12, la carte
   * « Vous êtes ici ») ; null ou absente sinon. Jamais dans Redis.
   */
  sub?: string | null
}

/*
 * C3 — le « @ » de la carte (15/10) : les comptes suivables de l'écran, à l'échelle Réseau.
 * Pas de tracé : la fenêtre est ce qui est à l'écran, en coordonnées du GRAPHE (la carte la repasse
 * par la rotation inverse, `graphWindow`). Seulement des personnes montrables aux niveaux `graph`
 * et `legal` (les mêmes que les noms de la carte), suivables par moi (migration 075).
 */

/** 100 comptes au plus par appel (15/10) : la moitié les plus gros degrés, l'autre au hasard. */
export const MAP_SCREEN_TOP = 50
export const MAP_SCREEN_RANDOM = 50
export const MAP_SCREEN_MAX = MAP_SCREEN_TOP + MAP_SCREEN_RANDOM
/** Sélections « @ » par jour et par personne (15/10) ; minuit UTC, comme la recherche. */
export const MAP_SCREEN_DAILY_QUOTA = 30

/** Une personne suivable de l'écran : la forme d'une ligne de la recherche, plus sa position. */
export type GraphMapScreenAccount = {
  /** Clé de la carte de profil : `i:<identité>`, ou `x:<id X>` pour une personne morale sans identité (181). */
  key: string
  /**
   * La clé de POST /api/follow-jobs (`mapAccounts`). null : une personne morale sans identité (181,
   * 08/12) — montrée, jamais cochée ni suivie (règle du 12/10).
   */
  identityId: string | null
  /** `legal` : une personne morale (l'étiquette « Organisation », 08/12) ; `graph` : un membre visible. */
  level: 'graph' | 'legal'
  /** Le nom de la carte (consentement, personne morale), sinon le pseudo. */
  name: string
  /** Le pseudo du compte suivable affiché (Bluesky d'abord ; `pseudo@instance` pour Mastodon). */
  handle: string
  handleNetwork: 'bluesky' | 'mastodon'
  /** L'avatar de ce seul compte (069). */
  avatarUrl: string | null
  community: number | null
  /** Position du nœud X, coordonnées du graphe. */
  x: number
  y: number
  /** `top` : parmi les plus gros degrés de l'écran ; `random` : tiré au hasard parmi les autres. */
  picked: 'top' | 'random'
}

/** GET /api/graph/v3/map/screen?v=&x0=&x1=&y0=&y1= — authentifiée, no-store, sous quota. */
export type GraphMapScreenResponse = {
  version: GraphVersion
  /** Les plus gros degrés d'abord. */
  accounts: GraphMapScreenAccount[]
  /** Les lignes possibles de l'écran (suivables, et personnes morales depuis 181), avant la coupe à MAP_SCREEN_MAX. */
  total: number
}

/*
 * Desktop DK5 — Relations dans le panneau desktop (06/11) : la carte en pourcentages, et les
 * points de mes abonnés d'une communauté (ou d'une sous-communauté) dans la modale « Vos relations
 * dans <nom> ». Authentifiées, `private, no-store`, jamais dans un cache partagé.
 */

/**
 * GET /api/graph/v3/map/relations?v=[&tab=] — la part de mes abonnés par communauté et par
 * sous-communauté, en pour cent (0..100, une décimale). Les mêmes chiffres que les pastilles
 * « Communautés de vos followers » et la fiche (046 ; 084 pour les sous-communautés, même
 * dénominateur : tous mes abonnés présents dans le graphe, bruit compris). Sans abonné dans le
 * graphe : listes vides. `subs` vide aussi quand 084 ne répond pas (les communautés sortent).
 * `version` : la version EN COURS, quelle que soit celle demandée (l'écran compare).
 *
 * `&tab=following|mutual` (123) : la part de mes abonnements, de mes liens mutuels, même forme ;
 * dénominateur = tous les nœuds de l'onglet présents dans le graphe, bruit compris
 * (network.map_relation_counts). `&tab=to_follow` (125) : la part de mes contacts À suivre, de
 * même ; listes vides tant que 125 n'est pas appliquée. Sans `tab` (ou `tab=followers`) : les
 * chiffres ci-dessus.
 */
export type GraphMapRelationsResponse = {
  version: GraphVersion
  /**
   * L'onglet dont ce sont les parts (123) ; `followers` quand la demande n'en donne pas. Toujours
   * rendu par la route ; facultatif dans le type pour ne casser aucun objet écrit avant.
   */
  tab?: GraphMapRelationTab
  /** Les plus grosses parts d'abord. */
  communities: Array<{ community: number; share: number }>
  /** Clé `C.k` ; les plus grosses parts d'abord ; le bruit n'y est pas. */
  subs: Array<{ key: string; share: number }>
}

/**
 * L'onglet de Relations que la carte allume (06/11, migration 123) : `followers` Vous suit
 * (mes abonnés, l'univers de 046), `following` Suivi (mes abonnements, ceux de « Vous », map_me),
 * `mutual` Lien mutuel (les nœuds des deux) ; `to_follow` À suivre (09/11, migration 125 :
 * les contacts de la liste ET des blocs des réseaux non liés, par leur nœud X — un contact sans
 * compte X dans le graphe n'a pas de point).
 */
export const GRAPH_MAP_RELATION_TABS = ['followers', 'following', 'mutual', 'to_follow'] as const
export type GraphMapRelationTab = (typeof GRAPH_MAP_RELATION_TABS)[number]

/** Nombre de valeurs par point dans `points` (x, y, found 0 | 1). */
export const MAP_RELATION_POINT_STRIDE = 3

/**
 * GET /api/graph/v3/map/relations/points?v=&community=<n>[&sub=<C.k>] — TOUS mes abonnés de la
 * communauté (ou de la sous-communauté) présents dans la version en cours, sans plafond (≈ 41 000
 * points au plus aujourd'hui) : un nœud = un point, `total` = le chiffre derrière la part de
 * GraphMapRelationsResponse. `points` à plat, [x0, y0, f0, x1, y1, f1, …] (pas de 3,
 * MAP_RELATION_POINT_STRIDE) : coordonnées du graphe arrondies à 1e-5, f = 1 retrouvé sur Bluesky /
 * Mastodon, 0 sinon. Ni id ni nom.
 */
export type GraphMapRelationPointsResponse = {
  version: GraphVersion
  /** L'onglet de Relations dont ce sont les personnes (129 ; Vous suit : 122). */
  tab: GraphMapRelationTab
  community: number
  sub: string | null
  /** Nombre de points (= points.length / 3). */
  total: number
  /** Points retrouvés (f = 1). */
  found: number
  points: number[]
}

/** Nombre de valeurs par point dans `points` des onglets (x, y, community, found 0 | 1), comme `me`. */
export const MAP_RELATION_TAB_POINT_STRIDE = 4
/** Les points d'un onglet : 20 000 au plus, les plus gros degrés d'abord (06/11). */
export const MAP_RELATION_TAB_POINTS_MAX = 20_000

/** Les noms d'un onglet : 1 000 au plus, les plus gros degrés d'abord (06/11 ; 124). */
export const MAP_RELATION_NAMES_MAX = 1_000

/**
 * Un nom de l'onglet ouvert de Relations sur la carte (échelle Réseau, Relations desktop ; 124) :
 * une de mes relations directes de l'onglet qui a une identité et un nom, à son nœud de plus gros
 * degré dans l'onglet. `key` = `i:<identité>` TOUJOURS (jamais d'id X : une personne sans identité
 * n'a pas de nom ici, comme dans la liste). `name` / `avatarUrl` : la règle de la liste de Relations
 * (093), celle d'un membre remplacée par son identité (102, sauf « séparément ») ; `avatarUrl` null
 * : l'initiale. Coordonnées du graphe arrondies à 1e-5.
 */
export type GraphMapRelationName = {
  key: string
  name: string
  avatarUrl: string | null
  x: number
  y: number
  community: number
}

/**
 * GET /api/graph/v3/map/relations/tab-points?v=&tab=followers|following|mutual|to_follow — les
 * personnes de l'onglet ouvert de Relations dans la version en cours (123 ; to_follow : 125, sans
 * elle `points: []` et `names: []`), un nœud = un point, les plus gros
 * degrés d'abord, MAP_RELATION_TAB_POINTS_MAX au plus. `points` à plat, [x0, y0, c0, f0, x1, …]
 * (pas de 4, MAP_RELATION_TAB_POINT_STRIDE, la forme de `relations` de GraphMapMeResponse) :
 * coordonnées du graphe arrondies à 1e-5, c = communauté, f = 1 retrouvé sur Bluesky / Mastodon, 0
 * sinon (Lien mutuel, À suivre : la règle de Suivi). Ni id ni nom dans `points`.
 * `names` (124) : les noms des MAP_RELATION_NAMES_MAX plus gros degrés de l'onglet qui en ont un,
 * une entrée par identité ; `[]` si 124 n'est pas appliquée ou si la lecture des noms échoue (les
 * points sortent quand même). Authentifiée, `private, no-store`.
 */
export type GraphMapRelationTabPointsResponse = {
  version: GraphVersion
  tab: GraphMapRelationTab
  /** Nombre de points (= points.length / 4). */
  total: number
  /** Vrai si la liste a atteint le plafond (les plus gros degrés sont gardés). */
  truncated: boolean
  points: number[]
  /** Les plus gros degrés d'abord. */
  names: GraphMapRelationName[]
}

/** Les lignes de la modale « Vos relations dans <nom> » (D8 en dessine quatre). */
export const MAP_RELATION_MODAL_ROWS = 4

/**
 * GET /api/graph/v3/map/relations/rows?v=&community=<n>[&sub=<C.k>][&tab=] — les premières lignes de
 * la modale « Vos relations dans <nom> » (128, 129, 10/11) : les personnes de l'onglet ouvert
 * (Vous suit par défaut) dans la bulle, SEULEMENT celles qui ont consenti (montrables `graph` /
 * `legal`, personnes morales comprises) ou mutuelles — jamais une relation seule non consentante, qui
 * reste un point anonyme ; les plus influentes d'abord. `MAP_RELATION_MODAL_ROWS` au plus ; la forme
 * des lignes de la liste.
 * La version EN COURS (l'écran compare). Authentifiée, `private, no-store`.
 */
export type GraphMapRelationRowsResponse = {
  version: GraphVersion
  tab: GraphMapRelationTab
  community: number
  sub: string | null
  items: MyNetworkItem[]
}
