/**
 * Les bulles de l'échelle Carte — le dessin de l'écran Cluster de la maquette (« C — Vue
 * clusters » cluster, dark 93:9902, light 93:14060 : bulle-recherche 93:9912…), une bulle par
 * communauté (14/10 : le dessin de l'écran Cluster, pas les nappes de demo-ia).
 *
 * Mesures de la maquette, identiques en light et en dark : un disque à 22 % de la couleur, bordé
 * d'un trait à 60 % (1,9 px) ; deux anneaux pleins à 7 %, à 1,25 et 1,5 fois le rayon ; le nom au
 * centre en Fragment Mono ; quelques points à 70 % dans le disque. Fond uni de la page derrière.
 *
 * Taille : aire proportionnelle au nombre de comptes (rayon ∝ √taille), avec un plancher. Position :
 * le centroïde de la communauté, écarté de ses voisines tant que deux disques se recouvrent (les
 * centroïdes du graphe sont proches : 0,13 à 0,18 pour des étalements de 0,11 à 0,16, relevé du
 * 14/10). Calcul pur et déterministe : même entrée, même dessin.
 */
import type { GraphMapCommunity } from '@/lib/types/graphMap'
import { mapFrame, type MapStretch } from './frame'

export const BUBBLE_FILL_ALPHA = 0.22
export const BUBBLE_STROKE_ALPHA = 0.6
export const BUBBLE_STROKE_PX = 1.9
export const BUBBLE_RING_ALPHA = 0.07
/**
 * Les deux anneaux de la maquette, en multiples du rayon du disque : plus dessinés (19/10 :
 * « arrête avec les cercles concentriques, on perd en clarté ») ; gardés pour la marge du cadrage
 * (view.ts, `mapBounds`), qui fixe la vue d'ensemble et donc tous les seuils du zoom.
 */
export const BUBBLE_RINGS = [1.25, 1.5] as const
export const BUBBLE_DOT_ALPHA = 0.7

/** Rayon de la plus grosse bulle, en part de l'étendue des centroïdes. */
export const BUBBLE_MAX_RADIUS_SHARE = 0.14
/** Plancher du rayon, en part du plus gros : une petite communauté reste tapable. */
export const BUBBLE_MIN_RADIUS_SHARE = 0.55
/** Distance minimale entre deux centres, en multiples de la somme des rayons (maquette : entre 1,25 et 1,5). */
export const BUBBLE_SPACING = 1.3
/** Itérations de l'écartement, et rappel vers le centroïde à chaque itération. */
const RELAX_ITERATIONS = 300
const RELAX_PULL = 0.02

export type MapBubble = {
  id: number
  size: number
  /** Centroïde du graphe. */
  cx: number
  cy: number
  /** Position de la bulle après écartement, et son rayon (coordonnées monde). */
  x: number
  y: number
  r: number
}

/**
 * Étendue des centroïdes (la plus grande des deux dimensions), jamais nulle — mesurée SANS
 * l'étirement desktop (`stretch`, view.ts, sur l'axe x de la carte) : étirée, la carte élargit les
 * écarts entre bulles, pas les bulles (12/11 : à ×5, des bulles énormes qui, écartées loin de
 * leur centre pour ne pas se recouvrir, y retournaient en zoomant en se chevauchant).
 */
function centroidSpan(communities: readonly GraphMapCommunity[], stretch: MapStretch = 1): number {
  if (communities.length < 2) return 1
  const { stretch: k, turned } = mapFrame(stretch)
  const xs = communities.map((c) => c.cx)
  const ys = communities.map((c) => c.cy)
  // L'axe étiré : x de la carte tournée, y de la carte droite (frame.ts).
  const spanX = (Math.max(...xs) - Math.min(...xs)) / (turned ? k : 1)
  const spanY = (Math.max(...ys) - Math.min(...ys)) / (turned ? 1 : k)
  return Math.max(spanX, spanY, 1e-6)
}

/**
 * Desktop, carte étirée : les bulles 15 % plus grosses (12/11). Pas plus : plus grosses, elles se
 * poussent, la carte s'élargit et la vue d'ensemble dézoome — à ×2, 20 % de plus à l'écran seulement,
 * pour un glissement au zoom de 240 px en médiane au lieu de 9 et 33 paires qui se chevauchent
 * (simulé au format de la beta, MacBook 16 pouces) ; à +15 % : 48 px, 5 paires.
 */
export const STRETCHED_BUBBLE_GROWTH = 1.15

/** Les bulles : rayon par taille, puis écartées jusqu'à ne plus se recouvrir. Triées par numéro. */
export function layoutBubbles(communities: readonly GraphMapCommunity[], stretch: MapStretch = 1): MapBubble[] {
  if (communities.length === 0) return []
  const maxSize = Math.max(...communities.map((c) => c.size), 1)
  const rMax = centroidSpan(communities, stretch) * BUBBLE_MAX_RADIUS_SHARE * (mapFrame(stretch).stretch > 1 ? STRETCHED_BUBBLE_GROWTH : 1)
  const bubbles: MapBubble[] = [...communities]
    .sort((a, b) => a.id - b.id)
    .map((c) => ({
      id: c.id,
      size: c.size,
      cx: c.cx,
      cy: c.cy,
      x: c.cx,
      y: c.cy,
      r: rMax * Math.max(Math.sqrt(Math.max(c.size, 0) / maxSize), BUBBLE_MIN_RADIUS_SHARE),
    }))

  for (let iteration = 0; iteration < RELAX_ITERATIONS; iteration++) {
    let moved = false
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const a = bubbles[i]
        const b = bubbles[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let distance = Math.hypot(dx, dy)
        const wanted = BUBBLE_SPACING * (a.r + b.r)
        if (distance >= wanted) continue
        if (distance < 1e-9) {
          // Centres confondus : un axe fixé par les numéros, pour rester déterministe.
          const angle = ((a.id * 7919 + b.id * 104729) % 360) * (Math.PI / 180)
          dx = Math.cos(angle)
          dy = Math.sin(angle)
          distance = 1
        }
        const overlap = wanted - Math.hypot(b.x - a.x, b.y - a.y)
        // La plus grosse bouge moins.
        const weightA = (b.r * b.r) / (a.r * a.r + b.r * b.r)
        const ux = dx / distance
        const uy = dy / distance
        a.x -= ux * overlap * weightA
        a.y -= uy * overlap * weightA
        b.x += ux * overlap * (1 - weightA)
        b.y += uy * overlap * (1 - weightA)
        moved = true
      }
    }
    // Rappel vers le centroïde : les bulles restent près de leur communauté.
    for (const bubble of bubbles) {
      bubble.x += (bubble.cx - bubble.x) * RELAX_PULL
      bubble.y += (bubble.cy - bubble.y) * RELAX_PULL
    }
    if (!moved && iteration > 0) break
  }
  return bubbles
}

/** La bulle sous un tap (coordonnées monde) : celle dont le disque le contient, la plus proche du centre. */
export function bubbleAt(point: readonly [number, number], bubbles: readonly MapBubble[]): number | null {
  let best: { id: number; score: number } | null = null
  for (const bubble of bubbles) {
    if (bubble.r <= 0) continue
    const score = Math.hypot(point[0] - bubble.x, point[1] - bubble.y) / bubble.r
    if (score <= 1 && (!best || score < best.score)) best = { id: bubble.id, score }
  }
  return best?.id ?? null
}

/**
 * Les points dans une bulle (décor de la maquette, 8 par bulle) : positions relatives au centre en
 * multiples du rayon, et rayon en pixels. Déterministes (même bulle, mêmes points).
 */
export function bubbleDots(bubble: Pick<MapBubble, 'id'>, count = 8): { dx: number; dy: number; px: number }[] {
  const random = (seed: number) => {
    const value = Math.sin(seed * 127.1 + bubble.id * 311.7) * 43758.5453
    return value - Math.floor(value)
  }
  return Array.from({ length: count }, (_, k) => {
    const angle = random(k * 3 + 1) * Math.PI * 2
    const distance = 0.15 + random(k * 3 + 2) * 0.55
    return { dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance, px: 1.2 + random(k * 3 + 3) * 1.3 }
  })
}

/**
 * Desktop (DK2) : la communauté choisie sur l'accueil (`?community=`), mesures de l'esquisse D2 v2
 * (`134:8722`, `134:8723`, `134:8745`) : sa bulle plus franche (fond 30 %, trait de 2,5 px à 95 %),
 * un anneau pointillé 12 px au-delà de son bord (1,2 px, 3 px tracés pour 7 de vide, à 55 %), les
 * autres bulles à 32 %. Vaut aussi pour la sous-communauté choisie (`&sub=`) à l'échelle Clusters,
 * et pour les sous-communautés des autres communautés (effacées).
 */
export const SELECTED_BUBBLE_STYLE = {
  fillAlpha: 0.3,
  strokeAlpha: 0.95,
  strokePx: 2.5,
  /** Opacité des bulles qui ne sont pas choisies. */
  dimmed: 0.32,
  ringGapPx: 12,
  ringPx: 1.2,
  ringAlpha: 0.55,
  dashPx: 3,
  dashGapPx: 7,
} as const

/**
 * L'anneau pointillé de la bulle choisie, en segments (coordonnées de la carte) : un cercle de
 * rayon `r` + 12 px autour de (`x`, `y`), découpé en tirets de 3 px tous les 10 px au `zoom` donné
 * (2^zoom pixels par unité). Recalculé au palier de zoom seulement (pas pendant un geste) : entre
 * deux paliers, les tirets s'allongent ou se resserrent un peu. Pur et déterministe.
 */
export function selectionRingSegments(
  x: number,
  y: number,
  r: number,
  zoom: number,
): [[number, number], [number, number]][] {
  const scale = 2 ** zoom
  if (!Number.isFinite(scale) || scale <= 0 || !(r > 0)) return []
  const radius = r + SELECTED_BUBBLE_STYLE.ringGapPx / scale
  const period = SELECTED_BUBBLE_STYLE.dashPx + SELECTED_BUBBLE_STYLE.dashGapPx
  const circumferencePx = 2 * Math.PI * radius * scale
  const count = Math.min(720, Math.max(12, Math.round(circumferencePx / period)))
  const step = (Math.PI * 2) / count
  const dash = step * (SELECTED_BUBBLE_STYLE.dashPx / period)
  const segments: [[number, number], [number, number]][] = []
  for (let k = 0; k < count; k += 1) {
    const a = k * step
    segments.push([
      [x + Math.cos(a) * radius, y + Math.sin(a) * radius],
      [x + Math.cos(a + dash) * radius, y + Math.sin(a + dash) * radius],
    ])
  }
  return segments
}
