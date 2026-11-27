/**
 * Cadrage de la carte v3 — port pur de `demoView` (branche `enhancement/linkedin_network`), avec
 * la largeur et la hauteur du CANEVAS en paramètres (jamais `window` : la carte vit dans une
 * colonne de 412 px ; deck.gl donne la taille du canevas).
 *
 * Coordonnées « monde » = celles du graphe (x et y dans [0, 1] aujourd'hui, relevé C0) ;
 * `OrthographicView` : échelle = 2^zoom pixels par unité.
 */
import type { GraphMapCommunity } from '@/lib/types/graphMap'
import { BUBBLE_RINGS, layoutBubbles, type MapBubble } from './bubbles'

export type MapBounds = { minX: number; maxX: number; minY: number; maxY: number }

/**
 * La carte est tournée d'un quart de tour (choix de la session, 14/10) : le graphe est en paysage
 * (≈ 1 de large sur 0,65 de haut, relevé du 14/10) et la colonne de l'app est toujours en portrait,
 * même sur ordinateur ; sans rotation, la vue d'ensemble d'un téléphone ne montrait que la moitié
 * de la largeur. Une rotation (pas un miroir) : la disposition du graphe garde son sens. Toute
 * position du graphe affichée sur la carte passe par ici (les nœuds de C2 aussi).
 */
export function toMapSpace(x: number, y: number, stretch = 1): [number, number] {
  return [-y * stretch, x]
}

/**
 * Desktop (12/11, retour du design : occuper plus de largeur au chargement, avec la même
 * rotation que sur mobile) : toute la carte étirée en largeur — bulles, sous-communautés,
 * comptes, « Vous », noms, balises : chaque position passe par `toMapSpace(x, y, stretch)`, et une
 * fenêtre de l'écran repasse dans le graphe par `graphWindow(…, stretch)`. Les rayons ne changent pas
 * (les cercles restent ronds ; celui des bulles se mesure sans l'étirement, bubbles.ts) ; tout étant
 * étiré pareil, rien ne glisse en zoomant. Le facteur est relatif à l'écran (`autoMapStretch`, ×2,2
 * environ sur un MacBook 16 pouces, le graphe UMAP en service étant en hauteur une fois tourné) ;
 * mobile : 1. `?etirement=` (1 à 5) l'impose, pour comparer sur la beta.
 */

/**
 * Le facteur demandé par l'adresse (`?etirement=1.8`), borné à [1, MAX_MAP_STRETCH] ; sinon `fallback`.
 * Au-delà de ce qui remplit la largeur (≈ ×2,2 sur un MacBook 16 pouces panneau replié), la vue
 * d'ensemble dézoome pour tout faire tenir : tout rétrécit, rien ne se remplit de plus.
 */
export const MAX_MAP_STRETCH = 5

export function mapStretchFrom(search: string, fallback: number): number {
  const raw = new URLSearchParams(search).get('etirement')
  const value = raw === null ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? Math.min(MAX_MAP_STRETCH, Math.max(1, value)) : fallback
}

/**
 * L'étirement relatif à l'écran (12/11 : bon rendu jusqu'à ×5, l'étirement suit la taille de
 * l'écran) : le facteur qui donne à la disposition des bulles
 * (communautés du graphe, `layoutBubbles`) le format de la partie visible (`width` × `height`, px),
 * pour qu'elle en remplisse la largeur ; au moins 1, au plus MAX_MAP_STRETCH. Deux passes : les
 * bulles s'écartent un peu autrement une fois étirées.
 */
export function autoMapStretch(communities: readonly GraphMapCommunity[], width: number, height: number): number {
  if (communities.length < 2 || !(width > 0) || !(height > 0)) return 1
  const target = width / height
  let stretch = 1
  for (let pass = 0; pass < 2; pass++) {
    const bounds = mapBounds(layoutBubbles(communitiesInMapSpace(communities, stretch), stretch))
    if (!bounds) return 1
    const aspect = (bounds.maxX - bounds.minX) / Math.max(bounds.maxY - bounds.minY, 1e-9)
    stretch = Math.min(MAX_MAP_STRETCH, Math.max(1, stretch * (target / Math.max(aspect, 1e-9))))
  }
  return stretch
}

/** Les communautés de la route, centroïdes passés dans l'espace de la carte. */
export function communitiesInMapSpace(communities: readonly GraphMapCommunity[], stretch = 1): GraphMapCommunity[] {
  return communities.map((c) => {
    const [cx, cy] = toMapSpace(c.cx, c.cy, stretch)
    return { ...c, cx, cy }
  })
}

/** Remplissage vertical en portrait (0 = calé sur la largeur, 1 = calé sur la hauteur), comme demo-ia. */
export const PORTRAIT_FILL = 0.75
/** Marge autour de la vue d'ensemble. */
export const FIT_PADDING = 0.85

/** Ce que la vue d'ensemble doit montrer : chaque bulle, anneau extérieur compris. null : rien. */
export function mapBounds(bubbles: readonly MapBubble[]): MapBounds | null {
  if (bubbles.length === 0) return null
  const outer = BUBBLE_RINGS[BUBBLE_RINGS.length - 1]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const b of bubbles) {
    minX = Math.min(minX, b.x - b.r * outer)
    maxX = Math.max(maxX, b.x + b.r * outer)
    minY = Math.min(minY, b.y - b.r * outer)
    maxY = Math.max(maxY, b.y + b.r * outer)
  }
  return { minX, maxX, minY, maxY }
}

export function boundsCenter(bounds: MapBounds): [number, number] {
  return [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2]
}

/**
 * Coordonnées monde → pixels du canevas, pour une `OrthographicView` de deck.gl (flipY par
 * défaut : y vers le bas à l'écran comme dans le monde). Sert à poser les noms et les zones de tap
 * HTML au même endroit que les bulles.
 */
export function projectToScreen(
  point: readonly [number, number],
  camera: { target: readonly [number, number] | readonly [number, number, number]; zoom: number },
  size: { width: number; height: number },
): [number, number] {
  const scale = 2 ** camera.zoom
  return [
    (point[0] - camera.target[0]) * scale + size.width / 2,
    (point[1] - camera.target[1]) * scale + size.height / 2,
  ]
}

/**
 * Le zoom qui fait tenir `bounds` dans un canevas de `width` × `height` pixels. En portrait, on
 * remplit davantage la hauteur (`fill`) : les bords gauche et droit sortent du cadre et restent
 * accessibles au déplacement.
 */
export function fitZoom(bounds: MapBounds, width: number, height: number, padding = FIT_PADDING, fill = PORTRAIT_FILL): number {
  const w = Math.max(width, 1)
  const h = Math.max(height, 1)
  const fitW = w / Math.max(bounds.maxX - bounds.minX, 1e-6)
  const fitH = h / Math.max(bounds.maxY - bounds.minY, 1e-6)
  const fitBoth = Math.min(fitW, fitH)
  const scale = h > w && fill > 0 ? fitBoth + (Math.max(fitH, fitBoth) - fitBoth) * fill : fitBoth
  return Math.log2(scale * padding)
}

/**
 * Desktop (DK1) : le panneau de l'accueil couvre la droite du canevas (`rightInset` pixels). Le
 * centre de ce qui reste visible est à `rightInset / 2` pixels à gauche du centre du canevas, que
 * vise la caméra de deck.gl (`target`). Ces deux fonctions passent de l'un à l'autre, au zoom donné
 * (OrthographicView : 2^zoom pixels par unité) ; sur mobile (`rightInset` = 0), elles ne changent
 * rien.
 */
export function cameraTargetFor(focus: readonly [number, number], zoom: number, rightInset: number): [number, number] {
  return [focus[0] + rightInset / 2 / 2 ** zoom, focus[1]]
}

/** Le point au centre de la partie visible, pour une caméra donnée (l'inverse de `cameraTargetFor`). */
export function focusOfCamera(target: readonly [number, number] | readonly [number, number, number], zoom: number, rightInset: number): [number, number] {
  return [target[0] - rightInset / 2 / 2 ** zoom, target[1]]
}

/**
 * Une étape d'un glissement avec zoom (desktop, DK1 ; 05/11 : en changeant d'échelle au
 * sélecteur, la carte partait à gauche ou à droite puis revenait). Le décalage du panneau dépend
 * du zoom : interpoler la caméra et le zoom chacun en ligne droite fait dériver le centre de la
 * partie visible en cours de route. On interpole donc ce centre (et le zoom), puis on en déduit la
 * caméra : un changement d'échelle zoome sur place, un glissement va droit vers sa cible. Sans
 * panneau (mobile), c'est l'interpolation linéaire d'avant.
 */
export function interpolateAroundFocus(
  start: { target: readonly number[]; zoom: number },
  end: { target: readonly number[]; zoom: number },
  t: number,
  rightInset: number,
): { target: [number, number, number]; zoom: number } {
  const zoom = start.zoom + (end.zoom - start.zoom) * t
  const [sx, sy] = focusOfCamera([start.target[0], start.target[1]], start.zoom, rightInset)
  const [ex, ey] = focusOfCamera([end.target[0], end.target[1]], end.zoom, rightInset)
  const [x, y] = cameraTargetFor([sx + (ex - sx) * t, sy + (ey - sy) * t], zoom, rightInset)
  return { target: [x, y, 0], zoom }
}

/**
 * deck.gl ne reprend `initialViewState` que s'il diffère du précédent (comparaison en profondeur, sur trois
 * niveaux) : redemander la même vue — la vue d'ensemble une deuxième fois, après que la personne a bougé
 * la carte — ne faisait rien (13/11 : la carte gardait son zoom, sauf la première fois). Même cible
 * et même zoom que la vue demandée juste avant : le zoom est décalé d'un millionième (invisible), et deck.gl
 * la prend.
 */
export const REPEATED_VIEW_NUDGE = 1e-6

export function freshInitialView<T extends { target: readonly number[]; zoom: number }>(previous: T | null, next: T): T {
  if (!previous || previous.zoom !== next.zoom || previous.target.length !== next.target.length) return next
  if (previous.target.some((value, index) => value !== next.target[index])) return next
  return { ...next, zoom: next.zoom + REPEATED_VIEW_NUDGE }
}

/** Une caméra de la carte : ce que deck.gl regarde (le centre du canevas) et le zoom. */
export type MapCamera = { target: [number, number, number]; zoom: number }

/**
 * Le canevas a changé de forme (17/11 : changer d'onglet ne change pas le zoom) : faut-il
 * recadrer sur la vue d'ensemble, ou garder la vue ? On recadre seulement avant toute vue posée, ou quand
 * le canevas lui-même change de taille (la fenêtre redimensionnée) ou que la carte change (une autre
 * version) tant que la personne n'a pas bougé la carte. **Le panneau de droite qui se déplie ou se replie
 * (desktop : Feed, Communauté, Recherche, une fiche) ne recadre jamais** : le contenu reste où il est, le
 * panneau passe par-dessus.
 */
export function cameraOnLayoutChange(
  framed: { width: number; height: number; bounds: MapBounds } | null,
  next: { width: number; height: number; bounds: MapBounds },
  hasView: boolean,
  userMoved: boolean,
): 'frame' | 'keep' {
  if (!hasView || !framed) return 'frame'
  const resized = framed.width !== next.width || framed.height !== next.height
  const otherMap = framed.bounds !== next.bounds
  return (resized || otherMap) && !userMoved ? 'frame' : 'keep'
}

/**
 * La vue gardée d'une carte, en mémoire (17/11) : revenir sur l'onglet Communauté (mobile, la page
 * remontée), ou de la vue Liste (le canevas recréé), retrouve le zoom et l'endroit laissés. Une clé par
 * carte (version du graphe, étirement, mise en page) : une autre version repart de la vue d'ensemble.
 * Jamais dans le stockage du navigateur : la visite seulement.
 */
const rememberedViews = new Map<string, MapCamera>()

export function rememberMapView(key: string | null | undefined, camera: MapCamera): void {
  if (!key) return
  rememberedViews.set(key, { target: [camera.target[0], camera.target[1], 0], zoom: camera.zoom })
}

export function rememberedMapView(key: string | null | undefined): MapCamera | null {
  return key ? rememberedViews.get(key) ?? null : null
}

/**
 * Carte ou Liste, le dernier choix du membre (27/11, mobile) : revenir sur l'onglet Communauté (la page
 * remontée) retrouve la vue choisie par la bascule. Comme la vue gardée : en mémoire, la visite
 * seulement ; un rechargement repart de la carte.
 */
let rememberedMode: 'map' | 'list' = 'map'

export function rememberMapViewMode(mode: 'map' | 'list'): void {
  rememberedMode = mode
}

export function rememberedMapViewMode(): 'map' | 'list' {
  return rememberedMode
}

/** Oublier les vues gardées (tests). */
export function forgetMapViews(): void {
  rememberedViews.clear()
  rememberedMode = 'map'
}
