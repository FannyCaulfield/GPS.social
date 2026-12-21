/**
 * Le niveau de détail (LOD) de la carte v3 — port pur de `useDemoLOD` (branche
 * `enhancement/linkedin_network`, demo-ia), en TROIS échelles depuis C5 (19/10 : les
 * sous-communautés du graphe du 22/07 sont en base) :
 *   - « Carte » : une bulle par communauté ;
 *   - « Clusters » : une bulle par sous-communauté, sortie de la bulle de sa communauté ;
 *   - « Réseau » : les comptes (C2).
 *
 * Le zoom pilote le niveau ; un bouton d'`ActionDegreeSelector` le force jusqu'au prochain zoom de
 * la personne (C2). Les seuils sont en Δfit (zoom courant − zoom qui fait tenir toute la carte) :
 * indépendants de l'étendue du graphe et de la taille de l'écran. Petite bande de fondu autour de
 * chaque seuil pour éviter le « pop ».
 *
 * Une version sans sous-communautés (le 03/11, ou la route des sous-communautés illisible) : pas
 * d'échelle Clusters, les bulles des communautés restent jusqu'au fondu vers Réseau.
 */

export type MapLevel = 'map' | 'cluster' | 'network'

export type MapLOD = {
  level: MapLevel
  /** Opacité de l'échelle Carte (bulles des communautés), 0..1. */
  mapFade: number
  /** Opacité de l'échelle Clusters (bulles des sous-communautés, bruit), 0..1. */
  clusterFade: number
  /**
   * Arrivée des sous-communautés, 0..1 : elles grandissent un peu en apparaissant (à leur place) ;
   * reste à 1 pendant le fondu vers Réseau.
   */
  clusterBurst: number
  /**
   * Opacité des petites sous-communautés (sous `CLUSTER_MIN_SHARE`, clusters.ts), 0..1 : elles
   * n'apparaissent qu'en zoomant dans l'échelle Clusters (19/10).
   */
  minorFade: number
  /** Opacité de l'échelle Réseau (nœuds), 0..1. */
  networkFade: number
  /** Zoom courant − zoom d'ensemble. */
  zoomAboveFit: number
}

/**
 * Carte → Clusters, en Δfit (19/10, vu sur la beta : les cercles des communautés et ceux des
 * sous-communautés ensemble, on s'y perdait) : **l'un après l'autre**.
 * Les bulles des communautés s'effacent entre MAP_TO_CLUSTER_START et COMMUNITY_FADE_END ; les
 * sous-communautés apparaissent ensuite, à leur place, entre CLUSTER_IN_START et
 * MAP_TO_CLUSTER_END. Les deux bandes ne se touchent qu'en leurs bords : au palier du LOD (un
 * dixième de Δfit), jamais les deux à la fois. Simulé sur un téléphone de 412 × 780 avec les 129
 * disques du 22/07 (map-clusters.test.ts) : au bouton Cluster (×4), une sous-communauté moyenne fait
 * ≈ 43 px de rayon.
 */
export const MAP_TO_CLUSTER_START = 1.0
export const COMMUNITY_FADE_END = 1.3
export const CLUSTER_IN_START = 1.25
export const MAP_TO_CLUSTER_END = 1.55

/**
 * Le fondu vers Réseau, en Δfit : 2 → 2,6 en C2 (deux échelles) ; repoussé de 0,8 en C5 pour
 * laisser sa place à l'échelle Clusters (×3,5 à ×7 : une sous-communauté moyenne fait 37 à 75 px
 * de rayon).
 */
export const MAP_TO_NETWORK_START = 2.8
export const MAP_TO_NETWORK_END = 3.4

/**
 * Les petites sous-communautés (sous le seuil, clusters.ts) en fondu, en Δfit (19/10 : elles
 * n'apparaissent qu'en zoomant) : ×4,6 à ×5,7, avant le fondu vers Réseau.
 */
export const MINOR_CLUSTERS_START = 2.2
export const MINOR_CLUSTERS_END = 2.5

/** Le bouton Clusters : le milieu de la bande où seules les grosses sous-communautés sont là. */
export const CLUSTER_LEVEL_ABOVE_FIT = 2.0

/**
 * C1 : aucun nœud n'est chargé ; on zoome jusqu'à 8 fois la vue d'ensemble (2^3), sans fondu (les
 * bulles restent pleines, l'échelle Réseau n'a rien à montrer). Avant, 4 fois : on butait sur le
 * plafond dès le premier geste et le zoom suivant glissait de côté (14/10). C2 lève ce
 * plafond.
 */
export const MAP_ONLY_MAX_ZOOM_ABOVE_FIT = 3
/**
 * Le dézoom s'arrête juste sous la vue d'ensemble (12/11 : on dézoomait trop loin) :
 * toute la carte se voit, avec une petite marge (×0,84). Avant, jusqu'à la moitié — et, depuis que la
 * carte part plus zoomée sur ordinateur (`homeAboveFit`), jusqu'au tiers du départ.
 */
export const MIN_ZOOM_BELOW_FIT = 0.25

/** Interpolation douce (Hermite) entre deux seuils. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Le LOD à `zoomAboveFit` (Δfit) ; `hasClusters` : la version a des sous-communautés lues. */
export function lodAt(zoomAboveFit: number, hasClusters: boolean): MapLOD {
  const networkFade = smoothstep(MAP_TO_NETWORK_START, MAP_TO_NETWORK_END, zoomAboveFit)
  const communityOut = hasClusters ? smoothstep(MAP_TO_CLUSTER_START, COMMUNITY_FADE_END, zoomAboveFit) : 0
  const clusterIn = hasClusters ? smoothstep(CLUSTER_IN_START, MAP_TO_CLUSTER_END, zoomAboveFit) : 0
  return {
    level: networkFade >= 0.5 ? 'network' : communityOut >= 0.5 ? 'cluster' : 'map',
    mapFade: (1 - communityOut) * (1 - networkFade),
    clusterFade: clusterIn * (1 - networkFade),
    clusterBurst: clusterIn,
    minorFade: clusterIn * smoothstep(MINOR_CLUSTERS_START, MINOR_CLUSTERS_END, zoomAboveFit) * (1 - networkFade),
    networkFade,
    zoomAboveFit,
  }
}

/**
 * « Nœuds seulement » (`/admin`, onglet Personnes morales, 13/11) : l'échelle Réseau à tous les
 * zooms — ni bulles de communautés, ni sous-communautés.
 */
export function nodesOnlyLod(zoomAboveFit: number): MapLOD {
  return { level: 'network', mapFade: 0, clusterFade: 0, clusterBurst: 0, minorFade: 0, networkFade: 1, zoomAboveFit }
}

/**
 * Quand les comptes se dessinent (réunion du 17/12 ; `/admin` › Réglages › La carte, `accountsFrom`) :
 * - `network` : avec l'échelle Réseau (la carte d'avant) ;
 * - `clusters` : **dès l'échelle des sous-communautés, par-dessus leurs bulles** — ils apparaissent avec
 *   elles (CLUSTER_IN_START → MAP_TO_CLUSTER_END), à l'échelle Communautés les bulles seules ; sans
 *   sous-communautés dans la version, comme `network` ;
 * - le mode expert (`expert`, sur l'appareil) : à tous les zooms, sans bulles.
 * La limite du dézoom ne bouge pas. Les noms des comptes, « Vous » en balise, mes relations et leurs
 * traits gardent l'échelle Réseau (`networkFade`).
 */
export type AccountsOptions = { accountsFrom: 'network' | 'clusters'; expert: boolean; hasClusters: boolean }

/** Opacité des comptes (0..1) pour le LOD donné. */
export function accountsFade(lod: MapLOD, options: AccountsOptions): number {
  if (options.expert) return 1
  if (options.accountsFrom === 'clusters' && options.hasClusters) {
    return Math.max(lod.networkFade, smoothstep(CLUSTER_IN_START, MAP_TO_CLUSTER_END, lod.zoomAboveFit))
  }
  return lod.networkFade
}

/** Les comptes en retrait à l'échelle des sous-communautés (Fanny, 18/12) : leur opacité, en part de la pleine. */
export const ACCOUNTS_RETREAT = 0.5

/**
 * Le retrait des comptes (Fanny, 18/12 : « les comptes en retrait ») : quand ils paraissent dès les
 * sous-communautés, à moitié pâles par-dessus les bulles, ils prennent leur couleur pleine avec l'échelle
 * Réseau ; sinon, et en mode expert, 1. À multiplier par `accountsFade`.
 */
export function accountsRetreat(lod: MapLOD, options: AccountsOptions): number {
  if (options.expert || options.accountsFrom !== 'clusters' || !options.hasClusters) return 1
  return ACCOUNTS_RETREAT + (1 - ACCOUNTS_RETREAT) * lod.networkFade
}

/**
 * Opacité des noms des comptes (Fanny, 18/12 : « que les étiquettes apparaissent en même temps que les nodes ») :
 * celle des comptes quand ils paraissent dès les sous-communautés ; sinon, et en mode expert, l'échelle Réseau.
 */
export function accountNamesFade(lod: MapLOD, options: AccountsOptions): number {
  return options.accountsFrom === 'clusters' && !options.expert ? accountsFade(lod, options) : lod.networkFade
}

/** Le Δfit où les comptes sont arrivés (leur grossissement part de là, network.ts `nodeGrowth`). */
export function accountsArrivalAboveFit(options: AccountsOptions): number {
  if (options.expert) return 0
  return options.accountsFrom === 'clusters' && options.hasClusters ? MAP_TO_CLUSTER_END : MAP_TO_NETWORK_END
}

/**
 * Le mode expert : aucune bulle (ni communautés, ni sous-communautés) ; l'échelle (le sélecteur, `viewing`)
 * suit toujours le zoom.
 */
export function withoutBubbles(lod: MapLOD): MapLOD {
  return { ...lod, mapFade: 0, clusterFade: 0, clusterBurst: 0, minorFade: 0 }
}

/** Le LOD au zoom donné. */
export function computeLOD(zoom: number, fitZoom: number, hasClusters = false): MapLOD {
  return lodAt(zoom - fitZoom, hasClusters)
}

/** Le LOD forcé par un bouton, indépendant du zoom. */
export function forcedLOD(level: MapLevel): MapLOD {
  if (level === 'map') return { level, mapFade: 1, clusterFade: 0, clusterBurst: 0, minorFade: 0, networkFade: 0, zoomAboveFit: 0 }
  if (level === 'cluster') return { level, mapFade: 0, clusterFade: 1, clusterBurst: 1, minorFade: 0, networkFade: 0, zoomAboveFit: CLUSTER_LEVEL_ABOVE_FIT }
  return { level, mapFade: 0, clusterFade: 0, clusterBurst: 1, minorFade: 0, networkFade: 1, zoomAboveFit: MAP_TO_NETWORK_END }
}

/**
 * Desktop (09/11 : revenir au niveau de zoom qui l'affiche, plus clair, et le même comportement
 * dans toute l'app) : une communauté ou une sous-communauté choisie — d'une bulle, d'une carte de profil, de la
 * Recherche, du feed, de la flèche « ← », de Relations, de la vue Liste ; souvent depuis l'échelle Réseau
 * — se montre à l'échelle où elle se voit. Le Δfit où aller, ou null si le zoom
 * d'aujourd'hui la montre déjà (la carte glisse alors sans zoomer, comme DK2) :
 * - une communauté : ses bulles pleines (sous MAP_TO_CLUSTER_START ; sans sous-communautés, sous le
 *   fondu vers Réseau) ; sinon COMMUNITY_SHOW_ABOVE_FIT ;
 * - une sous-communauté : l'échelle Clusters, celle du bouton (une petite : là où elle apparaît),
 *   avant le fondu vers Réseau ; sinon ce zoom-là.
 */
export const COMMUNITY_SHOW_ABOVE_FIT = 0.5

export function showingAboveFit(target: 'community' | 'cluster' | 'minor-cluster', currentAboveFit: number, hasClusters: boolean): number | null {
  if (target === 'community') {
    const end = hasClusters ? MAP_TO_CLUSTER_START : MAP_TO_NETWORK_START
    return currentAboveFit < end ? null : COMMUNITY_SHOW_ABOVE_FIT
  }
  const needed = target === 'minor-cluster' ? MINOR_CLUSTERS_END + 0.1 : CLUSTER_LEVEL_ABOVE_FIT
  return currentAboveFit >= needed && currentAboveFit < MAP_TO_NETWORK_START ? null : needed
}

/** Bornes du zoom : `maxAboveFit` vaut le plafond de C1 tant que l'échelle Réseau n'existe pas. */
export function zoomBounds(fitZoom: number, maxAboveFit: number = MAP_ONLY_MAX_ZOOM_ABOVE_FIT): { minZoom: number; maxZoom: number } {
  return { minZoom: fitZoom - MIN_ZOOM_BELOW_FIT, maxZoom: fitZoom + maxAboveFit }
}

export function clampZoom(zoom: number, bounds: { minZoom: number; maxZoom: number }): number {
  return Math.max(bounds.minZoom, Math.min(bounds.maxZoom, zoom))
}

/**
 * Desktop (17/11) : les échelles se mesurent sur une largeur fixe (`fit`, le canevas entier) pour
 * que le panneau qui se déplie ne change ni l'échelle ni le zoom ; le dézoom va jusque sous la vue
 * d'ensemble de la partie visible (`viewFit`, plus petit quand le panneau couvre la droite).
 */
export function zoomBoundsBeside(fitZoom: number, viewFit: number, maxAboveFit: number = MAP_ONLY_MAX_ZOOM_ABOVE_FIT): { minZoom: number; maxZoom: number } {
  return { minZoom: Math.min(fitZoom, viewFit) - MIN_ZOOM_BELOW_FIT, maxZoom: fitZoom + maxAboveFit }
}
