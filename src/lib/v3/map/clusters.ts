/**
 * L'échelle Clusters de la carte v3 (C5) — fonctions pures : les bulles des sous-communautés, leur
 * sortie de la bulle de leur communauté, la communauté du centre de l'écran (sa pilule).
 *
 * Le calcul du graphe (`openportability-calcul/eval/positions.py`, porosité 0,3) place les comptes
 * de chaque sous-communauté dans un disque, sans recouvrement entre disques : une bulle de
 * sous-communauté posée sur son centre et à son rayon couvre ses comptes, et le passage à
 * l'échelle Réseau se fait sans saut. Les centres et les rayons sont recalculés en SQL (la route),
 * pas recopiés du calcul.
 *
 * Le bruit (les comptes sans sous-communauté) ne se dessine pas à l'échelle Clusters (19/10 :
 * un voile gris « non classés » essayé sur la beta — en disques par case, un treillis de cercles ;
 * « et si on lâche le voile gris tout court ? ») : il apparaît avec les autres comptes, à l'échelle
 * Réseau.
 */
import type { GraphMapCluster } from '@/lib/types/graphMap'
import { toMapSpace, type MapStretch } from './frame'

/*
 * Le lien communauté → sous-communautés (19/10, après trois dessins comparés sur
 * /dev/components : `enveloppe`, `pilule`, `etoile`) : **la pilule de la maquette** (écran Cluster
 * 93:9902) — rien autour des sous-communautés, « ● NOM » en haut de l'écran pour la communauté du
 * centre (`groupAt`) ; les sous-communautés à la couleur de leur communauté, et leur sortie de la
 * bulle de la communauté en zoomant (elles naissent à son centre et glissent à leur place).
 */

/**
 * Mesures du dessin (choix de la session, 19/10) : plus léger que les bulles des communautés (22 %,
 * trait 60 % de 1,9 px, anneaux, points) — 19/10, sur la beta : alléger ; pas de points, pas
 * d'anneaux.
 */
/**
 * Les comptes dès les sous-communautés (Fanny, 18/12) : une sous-communauté a la teinte de ses comptes, qui
 * la recouvrent ; son contour repasse par-dessus eux, plus épais, et son nom aussi, dans une teinte poussée
 * vers la couleur du texte (`deeper` : la part du chemin ; plus foncée en clair, plus claire en sombre).
 */
export const CLUSTER_OVER_ACCOUNTS = {
  strokePx: 2,
  strokeAlpha: 0.9,
  deeper: 0.4,
} as const

export const CLUSTER_STYLE = {
  fillAlpha: 0.14,
  strokeAlpha: 0.45,
  strokePx: 1.2,
  /** Noms des sous-communautés (Fragment Mono). */
  labelPx: 13,
  /**
   * Noms affichés au plus : toutes les sous-communautés de l'écran (19/10 : toujours des
   * noms) ; seul un nom qui en chevaucherait un autre est masqué.
   */
  maxLabels: 200,
  /** Taille d'une bulle de sous-communauté quand elle commence à apparaître, en part de son rayon. */
  burstMinScale: 0.85,
  /** Marge du cercle d'une communauté autour de ses sous-communautés, en part de son rayon. */
  groupPadding: 0.06,
} as const

/**
 * Desktop DK6 (esquisse D7 `139:9193`) : la bulle de la sous-communauté survolée — dans la fiche du
 * panneau (sa pilule) ou sur la carte — contour blanc, fond plus franc. Plus discrète que la bulle
 * choisie (`SELECTED_BUBBLE_STYLE`, DK2), qui garde son contour à la couleur et son anneau.
 */
export const HOVERED_CLUSTER_STYLE = {
  fillAlpha: 0.32,
  strokeAlpha: 0.95,
  strokePx: 2,
} as const

/*
 * Le disque d'une sous-communauté : celui que le calcul a dessiné, recopié en base avec son nom
 * (migration 085, 19/10). Recalculé depuis les comptes, il tombe à côté : le calcul tire
 * chaque compte vers les sous-communautés auxquelles il est lié (porosité 0,3), et la moyenne des
 * positions s'écarte du centre du calcul (1,3 rayon en médiane, jusqu'à 6 : explain de C5, 19/10).
 *
 * Sans disque en base (sous-communauté sans nom, recalcul qui n'en écrit pas, 085 pas appliquée),
 * une estimation : centre = moyenne des positions ; rayon ∝ √taille (le calcul fait les aires ∝
 * taille : une seule constante pour tout le graphe), la constante = la médiane, sur toutes les
 * sous-communautés, de (distance médiane des comptes au centre) / √taille, × 0,65 — mesuré le 19/10
 * (rayon du calcul / distance médiane, en médiane sur les 129 : 0,65 ; p10 0,29, p90 1,36). Avec ce
 * facteur, les rayons estimés sont ceux du calcul ; les centres, non.
 */
export const CLUSTER_RADIUS_PER_MEDIAN = 0.65

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return Number.NaN
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Les rayons estimés, dans l'ordre des lignes : ∝ √taille, la constante tirée des distances médianes. */
export function clusterRadii(rows: ReadonlyArray<{ size: number; median: number }>): number[] {
  const ratios = rows.filter((row) => row.size > 0 && row.median > 0).map((row) => row.median / Math.sqrt(row.size))
  const k = median(ratios)
  return rows.map((row) => (Number.isFinite(k) && row.size > 0 ? CLUSTER_RADIUS_PER_MEDIAN * k * Math.sqrt(row.size) : 0))
}

/** `C.k` → [C, k] ; pour ranger 3.10 après 3.9. */
function keyParts(key: string): [number, number] {
  const [c, k] = key.split('.')
  return [Number(c), Number(k)]
}

export function compareClusterKeys(a: string, b: string): number {
  const [ca, ka] = keyParts(a)
  const [cb, kb] = keyParts(b)
  return ca - cb || ka - kb
}

/**
 * LE seuil de l'échelle Clusters (19/10 : 129 sous-communautés, c'est trop) — à l'affichage
 * seulement, ni les données ni le calcul ne changent (la fiche, la recherche et le service feed
 * gardent les 129) : une sous-communauté n'a sa bulle à l'entrée de l'échelle que si elle pèse au
 * moins cette part des comptes classés de sa communauté (la somme des tailles de ses
 * sous-communautés, bruit exclu) ; les autres apparaissent en zoomant (lod.ts, `minorFade`). Sur la
 * v4 : 77 bulles d'entrée, 52 en zoomant. Le seul endroit à changer pour régler.
 */
export const CLUSTER_MIN_SHARE = 0.05

/** Une sous-communauté sur la carte : centre dans l'espace de la carte (tourné), rayon inchangé. */
export type MapCluster = GraphMapCluster & {
  x: number
  y: number
  /** Part des comptes classés de sa communauté (0..1). */
  share: number
  /** Sous le seuil (`CLUSTER_MIN_SHARE`) : elle n'apparaît qu'en zoomant. */
  minor: boolean
}

export function clustersInMapSpace(clusters: readonly GraphMapCluster[], minShare: number = CLUSTER_MIN_SHARE, stretch: MapStretch = 1): MapCluster[] {
  const readable = clusters.filter((c) => [c.cx, c.cy, c.r, c.size].every(Number.isFinite) && c.r > 0)
  const totals = new Map<number, number>()
  for (const c of readable) totals.set(c.community, (totals.get(c.community) ?? 0) + Math.max(c.size, 0))
  return readable
    .map((c) => {
      const [x, y] = toMapSpace(c.cx, c.cy, stretch)
      const total = totals.get(c.community) ?? 0
      const share = total > 0 ? Math.max(c.size, 0) / total : 0
      return { ...c, x, y, share, minor: share < minShare }
    })
    .sort((a, b) => compareClusterKeys(a.key, b.key))
}

/**
 * Une communauté à l'échelle Clusters : le centre d'où sortent ses sous-communautés (le centroïde
 * de la communauté, là où sa bulle arrive en fin de glissement) et le plus petit cercle centré là
 * qui contient tous leurs disques (la communauté du centre de l'écran, `groupAt`).
 */
export type ClusterGroup = { community: number; x: number; y: number; r: number; size: number; keys: string[] }

export function clusterGroups(clusters: readonly MapCluster[], centres: ReadonlyMap<number, readonly [number, number]>): ClusterGroup[] {
  const byCommunity = new Map<number, MapCluster[]>()
  for (const cluster of clusters) {
    const list = byCommunity.get(cluster.community) ?? []
    list.push(cluster)
    byCommunity.set(cluster.community, list)
  }
  const groups: ClusterGroup[] = []
  for (const [community, list] of byCommunity) {
    const size = list.reduce((sum, c) => sum + c.size, 0)
    const centre =
      centres.get(community) ??
      ([list.reduce((sum, c) => sum + c.x * c.size, 0) / Math.max(size, 1), list.reduce((sum, c) => sum + c.y * c.size, 0) / Math.max(size, 1)] as const)
    const reach = Math.max(...list.map((c) => Math.hypot(c.x - centre[0], c.y - centre[1]) + c.r))
    groups.push({
      community,
      x: centre[0],
      y: centre[1],
      r: reach * (1 + CLUSTER_STYLE.groupPadding),
      size,
      keys: list.map((c) => c.key),
    })
  }
  return groups.sort((a, b) => a.community - b.community)
}

/** La place d'une sous-communauté qui sort du centre de sa communauté (t : 0 au centre, 1 à sa place). */
export function burstPosition(cluster: Pick<MapCluster, 'x' | 'y'>, from: readonly [number, number], t: number): [number, number] {
  return [from[0] + (cluster.x - from[0]) * t, from[1] + (cluster.y - from[1]) * t]
}

/** Son rayon pendant la sortie : elle grandit de `burstMinScale` à 1. */
export function burstRadius(r: number, t: number): number {
  return r * (CLUSTER_STYLE.burstMinScale + (1 - CLUSTER_STYLE.burstMinScale) * t)
}

/** La sous-communauté sous un tap : celle dont le disque contient le point, la plus proche du centre. */
export function clusterAt(point: readonly [number, number], clusters: ReadonlyArray<{ key: string; x: number; y: number; r: number }>): string | null {
  let best: { key: string; score: number } | null = null
  for (const c of clusters) {
    if (c.r <= 0) continue
    const score = Math.hypot(point[0] - c.x, point[1] - c.y) / c.r
    if (score <= 1 && (!best || score < best.score)) best = { key: c.key, score }
  }
  return best?.key ?? null
}

/**
 * La communauté du centre de l'écran (la pilule) : celle dont le cercle contient le point,
 * la plus proche relativement à son rayon ; hors de tout cercle, aucune.
 */
export function groupAt(point: readonly [number, number], groups: readonly ClusterGroup[]): number | null {
  let best: { community: number; score: number } | null = null
  for (const g of groups) {
    if (g.r <= 0) continue
    const score = Math.hypot(point[0] - g.x, point[1] - g.y) / g.r
    if (score <= 1 && (!best || score < best.score)) best = { community: g.community, score }
  }
  return best?.community ?? null
}

/**
 * Desktop DK6 (09/11, A) : à l'échelle Clusters, l'auteur du post lu se voit DANS sa
 * sous-communauté. Le calcul tire chaque compte vers ses liens : un compte est en moyenne à ≈ 1,5 rayon
 * du centre de son disque (`ETAT_carte.md` §4) — à sa vraie place, un sur deux tomberait hors de sa
 * bulle. Un point plus loin que `CLUSTER_PULL_SHARE` du rayon est ramené à cette distance, du côté où il
 * est vraiment ; un point déjà dedans ne bouge pas.
 */
export const CLUSTER_PULL_SHARE = 0.8

/**
 * Le point ramené dans la bulle `disc` (espace de la carte), à la part `t` (0 : sa vraie place ; 1 :
 * dans la bulle) — `t` suit le fondu de l'échelle Clusters, le point glisse vers sa vraie place en
 * zoomant vers Réseau.
 */
export function pullInsideCluster(
  point: readonly [number, number],
  disc: { x: number; y: number; r: number } | undefined,
  t: number,
  share: number = CLUSTER_PULL_SHARE,
): [number, number] {
  if (!disc || !(disc.r > 0) || !(t > 0)) return [point[0], point[1]]
  const dx = point[0] - disc.x
  const dy = point[1] - disc.y
  const distance = Math.hypot(dx, dy)
  const limit = disc.r * share
  if (distance <= limit) return [point[0], point[1]]
  const k = Math.min(t, 1) * (1 - limit / distance)
  return [point[0] - dx * k, point[1] - dy * k]
}
