/**
 * Les dessins des sous-communautés pensés pour la carte UMAP (en service depuis le 26/10, page
 * `/dev/umap`) : les sous-communautés s'y mêlent et s'étirent en filaments, une bulle par
 * sous-communauté se chevauche. Fonctions pures, sur les mêmes comptes que `shapes.ts` (tous les
 * comptes classés, dans l'espace de la carte). La carte de l'app ne les lit pas.
 *
 * - **grappes de bulles** : quelques petits disques posés sur les zones les plus denses de chaque
 *   sous-communauté ;
 * - **contours seuls** : les lignes de niveau des flaques, sans remplissage (`flaques` de shapes.ts,
 *   à plusieurs seuils) ;
 * - **cœurs purs** : la mosaïque de shapes.ts, seulement là où une sous-communauté domine
 *   (`mosaic` avec `purity`) ;
 * - **peinture mêlée** : chaque case prend le mélange des couleurs des sous-communautés présentes,
 *   pondéré par leur densité ;
 * - **épines** : un trait qui relie les zones denses d'une sous-communauté, là où elle reste dense
 *   entre deux (l'arbre couvrant le plus court de ses pics, coupé dans le vide).
 *
 * Et les **nuances** : une teinte un peu plus claire ou plus foncée par sous-communauté, pour
 * distinguer celles d'une même communauté (même couleur sur la carte de l'app).
 */
import type { RGB } from './colors'
import { gaussianKernel, localDensity, pointsBySub, quantile, type Grid, type Point, type ShapePoints, type Window } from './shapes'

// --- Les pics de densité ---------------------------------------------------------------------

export type Peak = { x: number; y: number; value: number; cx: number; cy: number }

/**
 * Les pics de densité d'un champ local : les cases plus hautes que leurs 8 voisines, d'au moins
 * `minRel` fois le plus haut, les plus hauts d'abord, à `minSep` cases au moins l'un de l'autre,
 * `max` au plus. Positions dans l'espace de la carte (centre de la case).
 */
export function densityPeaks(values: Float64Array, win: Window, grid: Grid, options: { max: number; minRel: number; minSep: number }): Peak[] {
  let top = 0
  for (const v of values) top = Math.max(top, v)
  if (top <= 0) return []
  const candidates: Peak[] = []
  for (let y = 1; y < win.h - 1; y++) {
    for (let x = 1; x < win.w - 1; x++) {
      const v = values[y * win.w + x]
      if (v < options.minRel * top) continue
      let isPeak = true
      for (let dy = -1; dy <= 1 && isPeak; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && values[(y + dy) * win.w + x + dx] > v) {
            isPeak = false
            break
          }
        }
      }
      if (isPeak) {
        candidates.push({
          x: grid.minX + (win.x0 + x + 0.5) * grid.cell,
          y: grid.minY + (win.y0 + y + 0.5) * grid.cell,
          value: v,
          cx: x,
          cy: y,
        })
      }
    }
  }
  candidates.sort((a, b) => b.value - a.value)
  const kept: Peak[] = []
  for (const c of candidates) {
    if (kept.length >= options.max) break
    if (kept.some((k) => Math.hypot(k.cx - c.cx, k.cy - c.cy) < options.minSep)) continue
    kept.push(c)
  }
  return kept
}

// --- Grappes de bulles -----------------------------------------------------------------------

export type Blob = { sub: number; x: number; y: number; r: number; count: number }

/**
 * Les grappes : pour chaque sous-communauté, jusqu'à `max` pics de sa densité (lissée par `sigma`
 * cases) ; chaque compte va au pic le plus proche ; chaque pic devient un disque centré sur lui, de
 * rayon couvrant la part `coverage` de ses comptes. Un pic qui garde moins de `minShare` des comptes
 * de sa sous-communauté est lâché (ses comptes ne sont pas redistribués : le disque resterait
 * minuscule).
 */
export function clusterBlobs(points: ShapePoints, grid: Grid, options: { sigma: number; max: number; coverage: number; minShare: number }): Blob[] {
  const kernel = gaussianKernel(options.sigma)
  return pointsBySub(points).flatMap((indices, sub) => {
    if (indices.length === 0) return []
    const { win, values } = localDensity(points, indices, grid, kernel)
    const peaks = densityPeaks(values, win, grid, { max: options.max, minRel: 0.1, minSep: 2 * options.sigma })
    if (peaks.length === 0) return []
    const distances: number[][] = peaks.map(() => [])
    for (const i of indices) {
      let best = 0
      let bestD = Infinity
      for (let k = 0; k < peaks.length; k++) {
        const d = Math.hypot(points.xs[i] - peaks[k].x, points.ys[i] - peaks[k].y)
        if (d < bestD) {
          bestD = d
          best = k
        }
      }
      distances[best].push(bestD)
    }
    return peaks.flatMap((peak, k) => {
      const list = distances[k]
      if (list.length < options.minShare * indices.length || list.length === 0) return []
      list.sort((a, b) => a - b)
      const r = Math.max(quantile(list, options.coverage), grid.cell / 2)
      return [{ sub, x: peak.x, y: peak.y, r, count: list.length }]
    })
  })
}

// --- Épines ----------------------------------------------------------------------------------

export type Spine = { sub: number; segments: Array<[Point, Point]>; peaks: Point[] }

/**
 * Les épines : les pics de chaque sous-communauté (jusqu'à `max`), reliés par l'arbre couvrant le
 * plus court ; une arête n'est gardée que si la densité de la sous-communauté reste au-dessus de
 * `ridge` fois son pic tout le long (sinon elle traverserait le vide ou une voisine).
 */
export function spines(points: ShapePoints, grid: Grid, options: { sigma: number; max: number; ridge: number }): Spine[] {
  const kernel = gaussianKernel(options.sigma)
  return pointsBySub(points).flatMap((indices, sub) => {
    if (indices.length === 0) return []
    const { win, values } = localDensity(points, indices, grid, kernel)
    const peaks = densityPeaks(values, win, grid, { max: options.max, minRel: 0.05, minSep: 1.5 * options.sigma })
    if (peaks.length === 0) return []
    const top = peaks[0].value
    const at = (x: number, y: number) => {
      const cx = Math.floor((x - grid.minX) / grid.cell) - win.x0
      const cy = Math.floor((y - grid.minY) / grid.cell) - win.y0
      return cx >= 0 && cy >= 0 && cx < win.w && cy < win.h ? values[cy * win.w + cx] : 0
    }
    const onRidge = (a: Peak, b: Peak) => {
      const steps = Math.max(4, Math.ceil(Math.hypot(a.cx - b.cx, a.cy - b.cy)))
      for (let s = 1; s < steps; s++) {
        const t = s / steps
        if (at(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) < options.ridge * top) return false
      }
      return true
    }
    // Prim : l'arbre couvrant le plus court des pics.
    const inTree = new Set<number>([0])
    const segments: Array<[Point, Point]> = []
    while (inTree.size < peaks.length) {
      let best: [number, number] | null = null
      let bestD = Infinity
      for (const i of inTree) {
        for (let j = 0; j < peaks.length; j++) {
          if (inTree.has(j)) continue
          const d = Math.hypot(peaks[i].x - peaks[j].x, peaks[i].y - peaks[j].y)
          if (d < bestD) {
            bestD = d
            best = [i, j]
          }
        }
      }
      if (!best) break
      inTree.add(best[1])
      const [a, b] = [peaks[best[0]], peaks[best[1]]]
      if (onRidge(a, b)) segments.push([[a.x, a.y], [b.x, b.y]])
    }
    return [{ sub, segments, peaks: peaks.map((p) => [p.x, p.y] as Point) }]
  })
}

// --- Peinture mêlée --------------------------------------------------------------------------

/**
 * La peinture : une image de la grille (`grid.width × grid.height`, ligne 0 = `grid.minY`) où chaque
 * case prend la moyenne des couleurs des sous-communautés présentes, pondérée par leur densité
 * (lissée par `sigma`) ; son opacité monte avec la densité totale, jusqu'à `alpha` à `saturate` fois
 * la médiane des cases occupées.
 */
export function blendedPaint(
  points: ShapePoints,
  grid: Grid,
  colorOf: (sub: number) => RGB,
  options: { sigma: number; alpha: number; saturate: number },
): Uint8ClampedArray {
  const kernel = gaussianKernel(options.sigma)
  const size = grid.width * grid.height
  const r = new Float64Array(size)
  const g = new Float64Array(size)
  const b = new Float64Array(size)
  const total = new Float64Array(size)
  pointsBySub(points).forEach((indices, sub) => {
    if (indices.length === 0) return
    const { win, values } = localDensity(points, indices, grid, kernel)
    const [cr, cg, cb] = colorOf(sub)
    for (let y = 0; y < win.h; y++) {
      const gy = win.y0 + y
      if (gy < 0 || gy >= grid.height) continue
      for (let x = 0; x < win.w; x++) {
        const gx = win.x0 + x
        if (gx < 0 || gx >= grid.width) continue
        const v = values[y * win.w + x]
        if (v <= 0) continue
        const at = gy * grid.width + gx
        r[at] += v * cr
        g[at] += v * cg
        b[at] += v * cb
        total[at] += v
      }
    }
  })
  const occupied = Array.from(total).filter((v) => v > 1e-9).sort((a, c) => a - c)
  const full = options.saturate * (occupied.length > 0 ? occupied[Math.floor(occupied.length / 2)] : 1)
  const image = new Uint8ClampedArray(size * 4)
  for (let at = 0; at < size; at++) {
    const t = total[at]
    if (t <= 1e-9) continue
    image[4 * at] = r[at] / t
    image[4 * at + 1] = g[at] / t
    image[4 * at + 2] = b[at] / t
    image[4 * at + 3] = 255 * options.alpha * Math.min(1, t / full)
  }
  return image
}

// --- Nuances ---------------------------------------------------------------------------------

/**
 * Les nuances : pour chaque sous-communauté, un décalage de -0,4 à +0,4 réparti entre celles de sa
 * communauté (par numéro croissant) ; 0 pour une communauté qui n'en a qu'une.
 */
export function subShades(subs: ReadonlyArray<{ key: string; community: number }>): number[] {
  const byCommunity = new Map<number, number[]>()
  subs.forEach((s, i) => byCommunity.set(s.community, [...(byCommunity.get(s.community) ?? []), i]))
  const shades = subs.map(() => 0)
  for (const list of byCommunity.values()) {
    const sorted = list.slice().sort((a, b) => Number(subs[a].key.split('.')[1]) - Number(subs[b].key.split('.')[1]))
    sorted.forEach((sub, rank) => {
      shades[sub] = sorted.length > 1 ? -0.4 + (0.8 * rank) / (sorted.length - 1) : 0
    })
  }
  return shades
}

/** `t` > 0 éclaircit (vers le blanc), `t` < 0 assombrit (vers le noir). */
export function shadeRgb([r, g, b]: RGB, t: number): RGB {
  if (t >= 0) return [r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t].map(Math.round) as RGB
  return [r * (1 + t), g * (1 + t), b * (1 + t)].map(Math.round) as RGB
}
