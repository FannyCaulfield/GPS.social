/**
 * L'échelle Réseau de la carte v3 (C2) — fonctions pures : le passage des bulles aux comptes, les
 * tuiles à lire pour la vue, la place de « Vous » et le dessin de mes relations.
 *
 * Des bulles aux comptes (14/10) : en zoomant, chaque bulle glisse de sa place écartée
 * (`x`, `y`, bubbles.ts) vers le vrai centre de sa communauté (`cx`, `cy`), puis s'efface quand les
 * comptes apparaissent (fondu Carte → Réseau, lod.ts) ; l'inverse au dézoom. Les comptes tombent
 * dans leur bulle : quand elle s'efface, elle est sur leur centroïde.
 *
 * Tuiles : la route découpe le carré [0, 1]² du GRAPHE (avant la rotation de la carte) en 2^z
 * tuiles par côté. La vue est en coordonnées de la CARTE (tournée d'un quart de tour, view.ts) :
 * sa fenêtre repasse dans le graphe par la rotation inverse.
 */
import type { MapBubble } from './bubbles'
import { COMMUNITY_FADE_END, MAP_TO_NETWORK_END, smoothstep } from './lod'

/**
 * Glissement des bulles vers leur centre, en Δfit : 0,8 → 2 en C2 ; 0,7 → 1,7 en C5 ; depuis le
 * 03/11, 0,5 → 1,3 (la bulle d'une communauté finit de glisser vers le barycentre de ses
 * sous-communautés au moment où elle s'efface ; à l'entrée des sous-communautés, Δfit 1,25, elle a
 * fait 99 % du chemin, au lieu de 65 %). La bande garde 0,8 de large : plus courte, les bulles
 * sauteraient de plus d'une dizaine de pixels d'un palier du LOD à l'autre.
 */
export const BUBBLE_GLIDE_START = 0.5
// Sans sous-communautés (le 03/11), les bulles sont sur leur centre bien avant les comptes ; avec,
// « Vous » rejoint sa vraie place avec elles.
export const BUBBLE_GLIDE_END = COMMUNITY_FADE_END

/** Zoom maximal avec l'échelle Réseau : 128 fois la vue d'ensemble (C1 : 8 fois). */
export const NETWORK_MAX_ZOOM_ABOVE_FIT = 7

/**
 * Palier du niveau de détail : un dixième de Δfit entre le début du glissement et la fin du fondu
 * vers Réseau. C'est le seul état React qui suit la caméra dans cette bande (une trentaine de rendus
 * par traversée depuis C5, les couches des bulles seules bougent) ; hors de la bande, il ne change
 * plus.
 */
export function lodStep(zoomAboveFit: number): number {
  return Math.round(Math.max(BUBBLE_GLIDE_START - 0.1, Math.min(MAP_TO_NETWORK_END + 0.1, zoomAboveFit)) * 10)
}

/** Avancement du glissement des bulles (0 : place écartée, 1 : centre de la communauté). */
export function bubbleGlide(zoomAboveFit: number): number {
  return smoothstep(BUBBLE_GLIDE_START, BUBBLE_GLIDE_END, zoomAboveFit)
}

/** La position d'une bulle au glissement `t`. */
export function glidedPosition(bubble: Pick<MapBubble, 'x' | 'y' | 'cx' | 'cy'>, t: number): [number, number] {
  return [bubble.x + (bubble.cx - bubble.x) * t, bubble.y + (bubble.cy - bubble.y) * t]
}

/**
 * « Vous » suit sa bulle : à l'échelle Carte, ma communauté est dessinée écartée de son centroïde ;
 * ma position garde le même décalage, qui s'annule avec le glissement. Sans bulle (communauté
 * inconnue), ma vraie place.
 */
export function glidedMe(point: readonly [number, number], bubble: Pick<MapBubble, 'x' | 'y' | 'cx' | 'cy'> | undefined, t: number): [number, number] {
  if (!bubble) return [point[0], point[1]]
  return [point[0] + (bubble.x - bubble.cx) * (1 - t), point[1] + (bubble.y - bubble.cy) * (1 - t)]
}

export type GraphWindow = { minX: number; maxX: number; minY: number; maxY: number }

/**
 * La fenêtre du GRAPHE que montre la vue (centre `target` et zoom en coordonnées de la carte,
 * canevas de `width` × `height` px). Inverse de `toMapSpace` ([x, y] → [−y × étirement, x]) :
 * x du graphe = y de la carte, y du graphe = −x de la carte ÷ étirement (desktop, `stretch`).
 */
export function graphWindow(target: readonly [number, number], zoom: number, width: number, height: number, stretch = 1): GraphWindow {
  const scale = 2 ** zoom
  const halfW = width / 2 / scale
  const halfH = height / 2 / scale
  const [mx, my] = target
  return { minX: my - halfH, maxX: my + halfH, minY: -(mx + halfW) / stretch, maxY: -(mx - halfW) / stretch }
}

export const TILE_MIN_Z = 3
export const TILE_MAX_Z = 8

/**
 * Le niveau de tuiles d'une fenêtre : la tuile est au moins aussi grande que la fenêtre (2^−z ≥
 * étendue), d'où 4 tuiles sur l'écran dès que le niveau 3 suffit. À l'entrée de l'échelle Réseau
 * la fenêtre est plus grande qu'une tuile de niveau 3 (simulé sur nexus, téléphone 412 × 780 :
 * jusqu'à 12 tuiles à Δfit 2, 4 dès Δfit 3) : `wantedTiles` n'en garde que les plus proches du
 * centre. Au zoom maximal (×128), niveau 6 (1 à 2 tuiles).
 */
export function tileZoom(window: GraphWindow): number {
  const span = Math.max(window.maxX - window.minX, window.maxY - window.minY, 1e-9)
  return Math.max(TILE_MIN_Z, Math.min(TILE_MAX_Z, Math.floor(Math.log2(1 / span))))
}

export type TileId = { z: number; tx: number; ty: number }

export const tileKey = (tile: TileId) => `${tile.z}/${tile.tx}/${tile.ty}`

/** Les tuiles qui couvrent la fenêtre (bornées au carré [0, 1]²), la plus proche du centre d'abord. */
export function tilesFor(window: GraphWindow, z: number): TileId[] {
  const side = 2 ** z
  const clamp = (v: number) => Math.max(0, Math.min(side - 1, v))
  if (window.maxX < 0 || window.minX > 1 || window.maxY < 0 || window.minY > 1) return []
  const x0 = clamp(Math.floor(window.minX * side))
  const x1 = clamp(Math.floor(window.maxX * side))
  const y0 = clamp(Math.floor(window.minY * side))
  const y1 = clamp(Math.floor(window.maxY * side))
  const cx = ((window.minX + window.maxX) / 2) * side
  const cy = ((window.minY + window.maxY) / 2) * side
  const tiles: TileId[] = []
  for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) tiles.push({ z, tx, ty })
  return tiles.sort((a, b) => Math.hypot(a.tx + 0.5 - cx, a.ty + 0.5 - cy) - Math.hypot(b.tx + 0.5 - cx, b.ty + 0.5 - cy))
}

/** Tuiles lues pour une vue : les plus proches du centre (le fond couvre le reste). */
export const MAX_WANTED_TILES = 6
/** Nœuds au plus par tuile (la route : 8 000). */
export const TILE_NODE_LIMIT = 8_000
/**
 * Plafond des nœuds de tuiles gardés en mémoire (le fond en plus, 8 000) : de quoi garder TOUTES
 * les tuiles voulues — sinon une tuile voulue serait oubliée puis relue en boucle.
 */
export const MAX_TILE_NODES = MAX_WANTED_TILES * TILE_NODE_LIMIT

/** Les tuiles à lire pour une fenêtre : son niveau, les plus proches du centre. */
export function wantedTiles(window: GraphWindow): TileId[] {
  return tilesFor(window, tileZoom(window)).slice(0, MAX_WANTED_TILES)
}

/**
 * Quelles tuiles garder : celles qu'on veut (dans l'ordre), puis, tant qu'une tuile voulue manque
 * encore, les tuiles déjà là qui recouvrent la fenêtre (pas de trou pendant un changement de
 * niveau) ; dans la limite de `MAX_TILE_NODES` nœuds.
 */
export function tilesToKeep(
  wanted: readonly TileId[],
  loaded: ReadonlyMap<string, { tile: TileId; count: number }>,
  window: GraphWindow,
): Set<string> {
  const keep = new Set<string>()
  let total = 0
  let missing = false
  for (const tile of wanted) {
    const entry = loaded.get(tileKey(tile))
    if (!entry) {
      missing = true
      continue
    }
    if (total + entry.count > MAX_TILE_NODES) break
    keep.add(tileKey(tile))
    total += entry.count
  }
  if (!missing) return keep
  for (const [key, entry] of loaded) {
    if (keep.has(key) || !tileTouches(entry.tile, window)) continue
    if (total + entry.count > MAX_TILE_NODES) continue
    keep.add(key)
    total += entry.count
  }
  return keep
}

function tileTouches(tile: TileId, window: GraphWindow): boolean {
  const size = 1 / 2 ** tile.z
  const x0 = tile.tx * size
  const y0 = tile.ty * size
  return x0 < window.maxX && x0 + size > window.minX && y0 < window.maxY && y0 + size > window.minY
}

/** Clé d'une position (dédoublonnage fond / tuiles, sans id) : les coordonnées arrondies de la route. */
export const positionKey = (x: number, y: number) => `${x}_${y}`

/**
 * Le dessin de l'échelle Réseau, choisi sur la beta le 15/10 (la maquette 93:11041 devient vite
 * fouillis avec les vraies données : des dizaines de milliers de points, des milliers de
 * relations) — en pixels :
 *   - les comptes en **poussière** : petits et pâles, à la couleur de leur communauté, la densité se
 *     lit comme une texture ;
 *   - **mes relations** en disque plus large que les comptes, à la couleur de leur communauté,
 *     cerclé du fond, si elles sont retrouvées sur Bluesky / Mastodon ; en anneau gris sinon ;
 *   - **de près**, un trait rose de « Vous » vers chacune de mes relations retrouvées à l'écran ;
 *   - **« Vous »** : petit à l'échelle Carte (il ne couvre pas les bulles), en balise à l'échelle
 *     Réseau (halo pâle, anneau, point cerclé du fond) ;
 *   - les noms en Fragment Mono 16 px (maquette : 20), couleur pleine du texte, contour du fond.
 */
export const NETWORK_STYLE = {
  /**
   * Comptes : 4 px de diamètre à l'arrivée de l'échelle Réseau, quel que soit le degré (12/11 ;
   * avant : 1,6 à 3,4 px selon le degré), puis jusqu'à 8 px au zoom maximal (`nodeRadiusAt`) ;
   * opacité 30 à 55 % selon le degré — c'est elle qui distingue les comptes très reliés.
   */
  nodeMinRadiusPx: 2,
  nodeMaxRadiusPx: 2,
  nodeMinAlpha: 0.3,
  nodeMaxAlpha: 0.55,
  /** Relation retrouvée : disque de 9 px, cerclé du fond (1,5 px). */
  relationRadiusPx: 4.5,
  relationOutlinePx: 1.5,
  /** Relation pas encore retrouvée : anneau gris de 8 px, trait 1,5 px. */
  missingRadiusPx: 4,
  missingStrokePx: 1.5,
  /** Traits de « Vous » : rose (`--color-brand`), 1,5 px, 40 % (15/10 : 1 px à 18 % était trop fin). */
  lineWidthPx: 1.5,
  lineAlpha: 0.4,
  /** Trait des anneaux de « Vous ». */
  ringStrokePx: 2.5,
  /** Noms. */
  namePx: 16,
} as const

/** Rayon d'un compte selon son degré (0 à 5 au relevé C0), en pixels. */
export function nodeRadiusPx(degree: number): number {
  const t = Math.max(0, Math.min(1, degree / 5))
  return NETWORK_STYLE.nodeMinRadiusPx + (NETWORK_STYLE.nodeMaxRadiusPx - NETWORK_STYLE.nodeMinRadiusPx) * t
}

/**
 * Les comptes grossissent en zoomant (12/11) : de 4 px de diamètre à la fin du fondu vers
 * Réseau jusqu'à **8 px pour tous** au zoom maximal (d'abord de 1,6–3,4 à 4 px, puis à 8 ; puis 4 px
 * dès l'arrivée) ; l'opacité selon le degré distingue les comptes.
 */
export const NODE_MAX_ZOOM_RADIUS_PX = 4

/** Avancement du grossissement (0 : entrée de l'échelle Réseau, 1 : zoom maximal), linéaire en Δfit. */
export function nodeGrowth(zoomAboveFit: number): number {
  return Math.max(0, Math.min(1, (zoomAboveFit - MAP_TO_NETWORK_END) / (NETWORK_MAX_ZOOM_ABOVE_FIT - MAP_TO_NETWORK_END)))
}

/** Rayon d'un compte selon son degré et le grossissement, en pixels. */
export function nodeRadiusAt(degree: number, growth: number): number {
  const base = nodeRadiusPx(degree)
  return base + (NODE_MAX_ZOOM_RADIUS_PX - base) * Math.max(0, Math.min(1, growth))
}

/**
 * Mes relations grossissent d'autant que les comptes (15/10 : en disque plus large que les
 * comptes) : sans ça, des comptes à 8 px au zoom maximal égalaient l'anneau gris (8 px) et le
 * disque (9 px). Les pixels à ajouter au rayon d'une relation au grossissement `growth`.
 */
export function relationGrowthPx(growth: number): number {
  return nodeRadiusAt(0, growth) - nodeRadiusAt(0, 0)
}

/** Opacité d'un compte selon son degré. */
export function nodeAlpha(degree: number): number {
  const t = Math.max(0, Math.min(1, degree / 5))
  return NETWORK_STYLE.nodeMinAlpha + (NETWORK_STYLE.nodeMaxAlpha - NETWORK_STYLE.nodeMinAlpha) * t
}

/** Ma position et mes relations, depuis la réponse à plat de GET /api/graph/v3/map/me. */
/**
 * Le « @ » (C3) : un anneau rose (--color-brand) autour de chaque compte de la sélection, tant que
 * sa sheet est ouverte (15/10) ; plus large que le disque de mes relations (9 px), pour se
 * voir aussi autour d'elles. Non dessiné.
 */
export const SELECTION_STYLE = { radiusPx: 12, strokePx: 2.5 } as const

export type MapRelation = { x: number; y: number; community: number; found: boolean }

export function parseRelations(flat: readonly number[], toMap: (x: number, y: number) => [number, number]): MapRelation[] {
  const relations: MapRelation[] = []
  for (let i = 0; i + 3 < flat.length; i += 4) {
    const [x, y] = toMap(flat[i], flat[i + 1])
    relations.push({ x, y, community: flat[i + 2], found: flat[i + 3] === 1 })
  }
  return relations
}

/** Part de mes relations retrouvées sur Bluesky / Mastodon (null : aucune relation placée). */
export function foundShare(relations: readonly MapRelation[]): number | null {
  if (relations.length === 0) return null
  return relations.filter((r) => r.found).length / relations.length
}

/** Le dessin de « Vous », en pixels : disque, anneau, halo plein, cerclage, nom. */
export type MeSpec = {
  discPx: number
  ringPx: number
  ringAlpha: number
  /** Halo plein derrière le disque (rayon, opacité) ; 0 : aucun. */
  haloPx: number
  haloAlpha: number
  /** Cerclage du disque, couleur du fond ; 0 : aucun. */
  outlinePx: number
  labelPx: number
}

/**
 * « Vous » (15/10 : celui de la maquette, avec ses cercles de 112 et 262 px, couvrait
 * plusieurs bulles) : compact à l'échelle Carte ; balise à l'échelle Réseau, qui ressort d'une carte
 * dense sans la couvrir. On passe de l'un à l'autre en fondu, avec les bulles.
 */
export const ME_MAP: MeSpec = { discPx: 7, ringPx: 15, ringAlpha: 0.7, haloPx: 0, haloAlpha: 0, outlinePx: 0, labelPx: 16 }
export const ME_NETWORK: MeSpec = { discPx: 8, ringPx: 17, ringAlpha: 0.9, haloPx: 34, haloAlpha: 0.18, outlinePx: 2.5, labelPx: 18 }

/** Décalage du nom « Vous » : à droite de l'anneau. */
export function meLabelOffsetPx(spec: MeSpec): number {
  return spec.ringPx + 8
}

/**
 * Les traits de près (15/10 : la poussière avec les traits de la constellation, seulement
 * vers les relations à l'écran) : ils apparaissent en fondu ≈ 0,9 Δfit après l'arrivée des comptes
 * — 3,5 à 4,5 en C2, 4,3 à 5,3 depuis C5 (≈ 20 à 40 fois la vue d'ensemble) —, seulement vers mes
 * relations retrouvées à l'écran, 1 500 au plus.
 */
export const LINES_FROM_ABOVE_FIT = MAP_TO_NETWORK_END + 0.9
export const LINES_FULL_ABOVE_FIT = LINES_FROM_ABOVE_FIT + 1
export const MAX_VISIBLE_LINES = 1_500

/** Opacité des traits de près au zoom donné (en Δfit). */
export function nearLinesFade(zoomAboveFit: number): number {
  return smoothstep(LINES_FROM_ABOVE_FIT, LINES_FULL_ABOVE_FIT, zoomAboveFit)
}

/** Ce que montre la vue, en coordonnées de la CARTE (pas du graphe : pas de rotation ici). */
export function mapViewBounds(target: readonly [number, number], zoom: number, width: number, height: number): GraphWindow {
  const scale = 2 ** zoom
  return {
    minX: target[0] - width / 2 / scale,
    maxX: target[0] + width / 2 / scale,
    minY: target[1] - height / 2 / scale,
    maxY: target[1] + height / 2 / scale,
  }
}

/**
 * Les index de mes relations retrouvées dans la vue, 1 500 au plus (les plus proches du centre
 * d'abord quand il y en a trop). Pur : la carte l'appelle quelques fois par seconde.
 */
export function visibleFoundRelations(relations: readonly MapRelation[], bounds: GraphWindow, max = MAX_VISIBLE_LINES): number[] {
  const inside: number[] = []
  for (let i = 0; i < relations.length; i++) {
    const r = relations[i]
    if (r.found && r.x >= bounds.minX && r.x <= bounds.maxX && r.y >= bounds.minY && r.y <= bounds.maxY) inside.push(i)
  }
  if (inside.length <= max) return inside
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2
  return inside
    .sort((a, b) => Math.hypot(relations[a].x - cx, relations[a].y - cy) - Math.hypot(relations[b].x - cx, relations[b].y - cy) || a - b)
    .slice(0, max)
    .sort((a, b) => a - b)
}

/**
 * Les caractères à mettre dans la planche de lettres des noms (deck.gl, TextLayer) : l'alphabet
 * latin avec ses accents (jusqu'à U+024F), la ponctuation courante et typographique. Un nom en
 * écriture non latine, un emoji ne s'affichent pas (lettres blanches) : la planche, large de
 * 1 024 px, grandit d'une ligne tous les ≈ 20 caractères, et une planche trop haute ne s'affiche
 * pas du tout sur un téléphone (hypothèse du 15/10 : aucun nom vu sur la beta).
 */
const EXTRA_CHARACTERS = '‘’“”«»–—…•·€ '
export const MAX_MAP_CHARACTERS = 600

export function mapCharacterSet(texts: readonly string[]): string {
  const set = new Set<string>()
  for (const text of texts) {
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0
      if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0x24f) || EXTRA_CHARACTERS.includes(char)) set.add(char)
      if (set.size >= MAX_MAP_CHARACTERS) return [...set].join('')
    }
  }
  return [...set].join('')
}

/**
 * Le placement des noms (15/10 : le filtre des chevauchements de deck.gl masquait TOUS les
 * noms dans notre vue ; sans filtre, « c'est le bordel ») : parmi les noms à l'écran, du plus gros
 * degré au plus petit, on garde ceux dont la boîte (estimée d'après la longueur du nom) ne chevauche
 * pas une boîte déjà gardée, `max` au plus. Pur : la carte l'appelle trois fois par seconde au plus,
 * jamais à chaque image ; les noms gardés bougent avec la carte (positions du monde).
 */
export type LabelCandidate = { x: number; y: number; text: string }

export const LABEL_PLACEMENT = {
  /** Largeur moyenne d'un caractère de Fragment Mono (police à chasse fixe), en part de la taille. */
  charWidth: 0.6,
  /** Hauteur de la boîte, en part de la taille. */
  lineHeight: 1.2,
  /** Marge autour de chaque boîte, en pixels. */
  paddingPx: 4,
  /** Noms affichés au plus. */
  max: 60,
} as const

export function placeLabels(
  candidates: readonly LabelCandidate[],
  view: { target: readonly [number, number]; zoom: number; width: number; height: number },
  options: { fontPx: number; offsetPx: number; max?: number; anchor?: 'start' | 'middle' },
): number[] {
  const scale = 2 ** view.zoom
  const max = options.max ?? LABEL_PLACEMENT.max
  const half = (options.fontPx * LABEL_PLACEMENT.lineHeight) / 2
  const pad = LABEL_PLACEMENT.paddingPx
  const kept: number[] = []
  const boxes: [number, number, number, number][] = []
  for (let i = 0; i < candidates.length && kept.length < max; i++) {
    const c = candidates[i]
    const sx = (c.x - view.target[0]) * scale + view.width / 2
    const sy = (c.y - view.target[1]) * scale + view.height / 2
    const width = [...c.text].length * options.fontPx * LABEL_PLACEMENT.charWidth
    // `start` : le nom à droite du point (comptes) ; `middle` : centré sur le point (bulles, C5).
    const left = options.anchor === 'middle' ? sx - width / 2 : sx + options.offsetPx
    const right = left + width
    const top = sy - half
    const bottom = sy + half
    // Le point doit être à l'écran ; le nom peut en dépasser.
    if (sx < 0 || sx > view.width || sy < 0 || sy > view.height) continue
    if (boxes.some(([l, t, r, b]) => left < r + pad && right + pad > l && top < b + pad && bottom + pad > t)) continue
    boxes.push([left, top, right, bottom])
    kept.push(i)
  }
  return kept
}

/**
 * Le « @ » (06/11) : les noms de la sélection passent avant ceux de la carte, sans les
 * répéter. `placeLabels` étant glouton dans l'ordre, les noms de la sélection gardés ici sont les
 * mêmes que ceux qu'il garde sur la sélection seule (la couche qui les dessine jusqu'à l'échelle
 * Clusters) ; les autres noms s'écartent d'eux.
 */
export function selectionFirst<S extends LabelCandidate & { key: string }, N extends LabelCandidate & { key: string }>(
  selection: readonly S[],
  names: readonly N[],
): (S | N)[] {
  if (selection.length === 0) return [...names]
  const keys = new Set(selection.map((s) => s.key))
  return [...selection, ...names.filter((n) => !keys.has(n.key))]
}

/**
 * Le texte de la carte sur desktop (17/11 : une police plus grande, surtout sur desktop) — choix
 * de la session : ×1,25, les noms des communautés passent de 16 à 20 px, ceux
 * des sous-communautés de 13 à 16 px, ceux des comptes de 16 à 20 px ; « Vous » et les balises suivent.
 * Mobile : 1, inchangé. Les cartes de `/admin` ne passent pas de facteur : inchangées.
 */
export const MAP_TEXT_SCALE_DESKTOP = 1.25
