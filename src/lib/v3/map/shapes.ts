/**
 * Les dessins des sous-communautés autres que les bulles (essai du 21/10, page `/dev/carte-formes`) :
 * voir les territoires du graphe en service plutôt que des disques. Fonctions pures, sur
 * tous les comptes classés de la version en cours (`GET /api/communities/shapes`) passés dans l'espace
 * de la carte (`toMapSpace`). La carte de l'app ne les lit pas.
 *
 * Trois dessins entre la bulle et le territoire (21/10 : entre la bulle, très abstraite, et le
 * territoire, très fidèle) :
 * - **bulles recentrées** : un disque posé là où ses comptes sont les plus serrés, de rayon
 *   couvrant une part donnée d'entre eux ;
 * - **ellipses** : un ovale ajusté sur ses comptes (centre, allongement, orientation) ;
 * - **galets** : une flaque très lissée réduite à son morceau principal, sans trous.
 *
 * Cinq dessins proches des comptes :
 * - **flaques** : la densité des comptes de chaque sous-communauté, lissée (noyau gaussien sur une
 *   grille), coupée à une part de son pic (d3-contour) ;
 * - **enveloppes** : la forme « alpha » de ses comptes (triangles de Delaunay aux côtés courts) ;
 * - **mosaïque** : chaque case de la grille revient à la sous-communauté la plus dense à cet
 *   endroit (densité en comptes), là où il y a assez de monde ;
 * - **hexagones** : un pavage, chaque case à la sous-communauté qui y domine ;
 * - **poussière** : les comptes eux-mêmes (rien à calculer ici).
 */
import { contours } from 'd3-contour'
import { Delaunay } from 'd3-delaunay'
import { toMapSpace } from './view'

/**
 * La réponse de `GET /api/communities/shapes` : TOUS les comptes classés de la version en cours (≈ 634 000
 * sur LC2), compactés — `data` = base64 de triplets Uint16 (x, y quantifiés sur `bounds` en 0..65 535,
 * indice dans `subs`), 6 octets par compte au lieu d'une vingtaine en JSON. Repère du graphe ; la
 * quantification vaut 1/65 535 de l'étendue (≈ 1,5e-5).
 */
export type ShapeSample = {
  version: number
  subs: Array<{ key: string; community: number; size: number }>
  /** [minX, minY, maxX, maxY] du graphe. */
  bounds: [number, number, number, number]
  count: number
  data: string
}

const QUANT = 65535

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

function fromBase64(data: string): Uint8Array {
  const text = atob(data)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** Compacte les comptes (repère du graphe) : `sub[i]` = indice dans `subs`. Côté route et tests. */
export function encodeShapeSample(
  version: number,
  subs: ShapeSample['subs'],
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  sub: ArrayLike<number>,
): ShapeSample {
  const count = xs.length
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, xs[i])
    maxX = Math.max(maxX, xs[i])
    minY = Math.min(minY, ys[i])
    maxY = Math.max(maxY, ys[i])
  }
  if (count === 0) [minX, minY, maxX, maxY] = [0, 0, 1, 1]
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const view = new DataView(new ArrayBuffer(count * 6))
  for (let i = 0; i < count; i++) {
    view.setUint16(6 * i, Math.round(((xs[i] - minX) / spanX) * QUANT), true)
    view.setUint16(6 * i + 2, Math.round(((ys[i] - minY) / spanY) * QUANT), true)
    view.setUint16(6 * i + 4, sub[i], true)
  }
  return { version, subs, bounds: [minX, minY, maxX, maxY], count, data: toBase64(new Uint8Array(view.buffer)) }
}

export type Point = [number, number]
/** Un polygone : l'anneau extérieur puis ses trous. */
export type Polygon = Point[][]
export type SubShape = { sub: number; polygons: Polygon[] }

/** Les comptes dans l'espace de la carte, avec l'indice de leur sous-communauté. */
export type ShapePoints = {
  xs: Float64Array
  ys: Float64Array
  sub: Int32Array
  subCount: number
}

export function shapePoints(sample: ShapeSample): ShapePoints {
  const count = sample.count
  const view = new DataView(fromBase64(sample.data).buffer)
  const [minX, minY, maxX, maxY] = sample.bounds
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const xs = new Float64Array(count)
  const ys = new Float64Array(count)
  const sub = new Int32Array(count)
  for (let i = 0; i < count; i++) {
    const [x, y] = toMapSpace(minX + (view.getUint16(6 * i, true) / QUANT) * spanX, minY + (view.getUint16(6 * i + 2, true) / QUANT) * spanY)
    xs[i] = x
    ys[i] = y
    sub[i] = view.getUint16(6 * i + 4, true)
  }
  return { xs, ys, sub, subCount: sample.subs.length }
}

/** Indices des points de chaque sous-communauté. */
export function pointsBySub(points: ShapePoints): number[][] {
  const lists: number[][] = Array.from({ length: points.subCount }, () => [])
  for (let i = 0; i < points.sub.length; i++) lists[points.sub[i]]?.push(i)
  return lists
}

// --- La grille --------------------------------------------------------------------------------

export type Grid = { minX: number; minY: number; cell: number; width: number; height: number }

/** Grille posée sur les comptes (marge de 4 %), `cells` cases sur le grand côté. */
export function makeGrid(points: ShapePoints, cells = 360): Grid {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < points.xs.length; i++) {
    minX = Math.min(minX, points.xs[i])
    maxX = Math.max(maxX, points.xs[i])
    minY = Math.min(minY, points.ys[i])
    maxY = Math.max(maxY, points.ys[i])
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, cell: 1, width: 1, height: 1 }
  const margin = 0.04 * Math.max(maxX - minX, maxY - minY, 1e-9)
  minX -= margin
  minY -= margin
  maxX += margin
  maxY += margin
  const cell = Math.max(maxX - minX, maxY - minY) / cells
  return { minX, minY, cell, width: Math.ceil((maxX - minX) / cell) + 1, height: Math.ceil((maxY - minY) / cell) + 1 }
}

export function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(3 * sigma))
  const kernel = new Float64Array(2 * radius + 1)
  for (let k = -radius; k <= radius; k++) kernel[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma))
  return kernel
}

/** Flou gaussien séparable, en place, sur un tableau `w × h`. */
function blur(values: Float64Array, w: number, h: number, kernel: Float64Array): void {
  const radius = (kernel.length - 1) / 2
  const tmp = new Float64Array(values.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k
        if (xx >= 0 && xx < w) sum += values[y * w + xx] * kernel[k + radius]
      }
      tmp[y * w + x] = sum
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k
        if (yy >= 0 && yy < h) sum += tmp[yy * w + x] * kernel[k + radius]
      }
      values[y * w + x] = sum
    }
  }
}

/** Une fenêtre de la grille autour d'un groupe de points, `pad` cases de marge. */
export type Window = { x0: number; y0: number; w: number; h: number }

function windowAround(points: ShapePoints, indices: readonly number[], grid: Grid, pad: number): Window {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const i of indices) {
    const cx = Math.floor((points.xs[i] - grid.minX) / grid.cell)
    const cy = Math.floor((points.ys[i] - grid.minY) / grid.cell)
    x0 = Math.min(x0, cx)
    y0 = Math.min(y0, cy)
    x1 = Math.max(x1, cx)
    y1 = Math.max(y1, cy)
  }
  x0 -= pad
  y0 -= pad
  return { x0, y0, w: x1 + pad - x0 + 1, h: y1 + pad - y0 + 1 }
}

/** Densité lissée (en comptes) des points `indices`, sur leur fenêtre. */
export function localDensity(points: ShapePoints, indices: readonly number[], grid: Grid, kernel: Float64Array): { win: Window; values: Float64Array } {
  const pad = (kernel.length - 1) / 2 + 2
  const win = windowAround(points, indices, grid, pad)
  const values = new Float64Array(win.w * win.h)
  for (const i of indices) {
    const cx = Math.floor((points.xs[i] - grid.minX) / grid.cell) - win.x0
    const cy = Math.floor((points.ys[i] - grid.minY) / grid.cell) - win.y0
    values[cy * win.w + cx] += 1
  }
  blur(values, win.w, win.h, kernel)
  return { win, values }
}

/** Contours d'un champ local au seuil `level`, ramenés dans l'espace de la carte. */
function contourPolygons(values: Float64Array, win: Window, grid: Grid, level: number): Polygon[] {
  const [geometry] = contours().size([win.w, win.h]).smooth(true).thresholds([level])(Array.from(values))
  if (!geometry) return []
  return geometry.coordinates.map((polygon) =>
    polygon.map((ring) => ring.map(([gx, gy]) => [grid.minX + (win.x0 + gx) * grid.cell, grid.minY + (win.y0 + gy) * grid.cell] as Point)),
  )
}

// --- Flaques -----------------------------------------------------------------------------------

/**
 * Les flaques : pour chaque sous-communauté, sa densité lissée (`sigma` en cases), coupée à `level`
 * fois son pic. Plus `level` est bas, plus la flaque s'étale.
 */
export function flaques(points: ShapePoints, grid: Grid, options: { sigma: number; level: number }): SubShape[] {
  const kernel = gaussianKernel(options.sigma)
  return pointsBySub(points).flatMap((indices, sub) => {
    if (indices.length === 0) return []
    const { win, values } = localDensity(points, indices, grid, kernel)
    let peak = 0
    for (const v of values) peak = Math.max(peak, v)
    if (peak <= 0) return []
    return [{ sub, polygons: contourPolygons(values, win, grid, options.level * peak) }]
  })
}

// --- Mosaïque ----------------------------------------------------------------------------------

/**
 * La mosaïque : chaque case revient à la sous-communauté la plus dense à cet endroit (densité en
 * comptes, lissée par `sigma`) ; une case n'est gardée que si cette densité dépasse `floor` fois la
 * médiane des cases occupées. Aucun recouvrement : une case a un seul propriétaire. Avec `purity`
 * (les cœurs purs de `/dev/umap`), une case n'est gardée que si sa propriétaire y pèse au moins
 * cette part de tous les comptes : les zones mêlées restent vides.
 */
export function mosaic(points: ShapePoints, grid: Grid, options: { sigma: number; floor: number; purity?: number }): SubShape[] {
  const kernel = gaussianKernel(options.sigma)
  const best = new Float64Array(grid.width * grid.height)
  const total = new Float64Array(grid.width * grid.height)
  const owner = new Int32Array(grid.width * grid.height).fill(-1)
  const lists = pointsBySub(points)
  lists.forEach((indices, sub) => {
    if (indices.length === 0) return
    const { win, values } = localDensity(points, indices, grid, kernel)
    for (let y = 0; y < win.h; y++) {
      const gy = win.y0 + y
      if (gy < 0 || gy >= grid.height) continue
      for (let x = 0; x < win.w; x++) {
        const gx = win.x0 + x
        if (gx < 0 || gx >= grid.width) continue
        const v = values[y * win.w + x]
        const at = gy * grid.width + gx
        total[at] += v
        if (v > best[at]) {
          best[at] = v
          owner[at] = sub
        }
      }
    }
  })
  const occupied = Array.from(best).filter((v) => v > 1e-9).sort((a, b) => a - b)
  const median = occupied.length > 0 ? occupied[Math.floor(occupied.length / 2)] : 0
  const threshold = options.floor * median

  // Fenêtre de chaque propriétaire, puis son masque 0 / 1 contouré à 0,5.
  const edgeKernel = gaussianKernel(1)
  const boxes = lists.map(() => [Infinity, Infinity, -Infinity, -Infinity])
  for (let at = 0; at < owner.length; at++) {
    const sub = owner[at]
    if (sub < 0 || best[at] < threshold || best[at] < (options.purity ?? 0) * total[at]) {
      owner[at] = -1
      continue
    }
    const x = at % grid.width
    const y = Math.floor(at / grid.width)
    const box = boxes[sub]
    box[0] = Math.min(box[0], x)
    box[1] = Math.min(box[1], y)
    box[2] = Math.max(box[2], x)
    box[3] = Math.max(box[3], y)
  }
  return boxes.flatMap(([x0, y0, x1, y1], sub) => {
    if (!Number.isFinite(x0)) return []
    const pad = (edgeKernel.length - 1) / 2 + 1
    const win: Window = { x0: x0 - pad, y0: y0 - pad, w: x1 - x0 + 1 + 2 * pad, h: y1 - y0 + 1 + 2 * pad }
    const mask = new Float64Array(win.w * win.h)
    for (let y = pad; y < win.h - pad; y++) {
      for (let x = pad; x < win.w - pad; x++) {
        if (owner[(win.y0 + y) * grid.width + win.x0 + x] === sub) mask[y * win.w + x] = 1
      }
    }
    // Un léger flou arrondit les marches de la grille ; deux voisines gardent la même frontière
    // (là où les masques se complètent, flou(A) = 1 − flou(B) : le seuil 0,5 tombe au même endroit).
    blur(mask, win.w, win.h, edgeKernel)
    return [{ sub, polygons: contourPolygons(mask, win, grid, 0.5) }]
  })
}

// --- Enveloppes --------------------------------------------------------------------------------

export type Envelope = {
  sub: number
  triangles: Point[][]
  edges: Array<[Point, Point]>
  /** Les points (indices de `ShapePoints`) sommets d'un triangle gardé : ceux qui sont dans l'enveloppe. */
  members: number[]
  /** Points triangulés (tous, ou un sur k au-delà de `maxPoints`). */
  used: number
}

/**
 * Les enveloppes : la triangulation de Delaunay des comptes de chaque sous-communauté, dont on
 * garde les triangles aux côtés plus courts que `factor` fois la médiane de ses côtés (forme
 * « alpha », à l'échelle de chaque sous-communauté : elle est plus ou moins serrée). Le
 * contour = les côtés qui n'appartiennent qu'à un triangle gardé. Au-delà de `maxPoints` comptes,
 * une sous-communauté est triangulée sur un point sur k (des millions de triangles ne se dessinent
 * pas) ; `used` dit combien de ses points ont servi.
 */
export function envelopes(points: ShapePoints, options: { factor: number; maxPoints?: number }): Envelope[] {
  return pointsBySub(points).flatMap((all, sub) => {
    const stride = Math.max(1, Math.ceil(all.length / (options.maxPoints ?? Infinity)))
    const indices = stride === 1 ? all : all.filter((_, k) => k % stride === 0)
    if (indices.length < 3) return []
    const coords = indices.map((i) => [points.xs[i], points.ys[i]] as Point)
    const delaunay = Delaunay.from(coords)
    const t = delaunay.triangles
    const length = (a: number, b: number) => Math.hypot(coords[a][0] - coords[b][0], coords[a][1] - coords[b][1])
    const sides: number[] = []
    for (let k = 0; k < t.length; k += 3) sides.push(length(t[k], t[k + 1]), length(t[k + 1], t[k + 2]), length(t[k + 2], t[k]))
    if (sides.length === 0) return []
    const sorted = [...sides].sort((a, b) => a - b)
    const limit = options.factor * sorted[Math.floor(sorted.length / 2)]
    const triangles: Point[][] = []
    const edgeCount = new Map<string, [number, number, number]>()
    const members = new Set<number>()
    for (let k = 0; k < t.length; k += 3) {
      if (sides[k] > limit || sides[k + 1] > limit || sides[k + 2] > limit) continue
      triangles.push([coords[t[k]], coords[t[k + 1]], coords[t[k + 2]]])
      members.add(indices[t[k]]).add(indices[t[k + 1]]).add(indices[t[k + 2]])
      for (const [a, b] of [[t[k], t[k + 1]], [t[k + 1], t[k + 2]], [t[k + 2], t[k]]]) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`
        const seen = edgeCount.get(key)
        if (seen) seen[2] += 1
        else edgeCount.set(key, [a, b, 1])
      }
    }
    const edges: Array<[Point, Point]> = []
    for (const [a, b, n] of edgeCount.values()) if (n === 1) edges.push([coords[a], coords[b]])
    return [{ sub, triangles, edges, members: [...members], used: indices.length }]
  })
}

// --- Hexagones ---------------------------------------------------------------------------------

export type Hexagon = { x: number; y: number; sub: number; total: number; purity: number }

/** Les six sommets d'un hexagone pointe en haut, de « rayon » `size`. */
export function hexagonVertices(x: number, y: number, size: number): Point[] {
  return Array.from({ length: 6 }, (_, k) => {
    const angle = (Math.PI / 180) * (60 * k - 30)
    return [x + size * Math.cos(angle), y + size * Math.sin(angle)] as Point
  })
}

/**
 * Les hexagones : pavage pointe en haut de « rayon » `size` ; chaque case prend la sous-communauté
 * qui y pèse le plus (en comptes) ; `purity` = sa part de la case. Une case de moins de `minPoints`
 * comptes n'est pas gardée.
 */
export function hexagons(points: ShapePoints, options: { size: number; minPoints: number }): Hexagon[] {
  const size = options.size
  const cells = new Map<string, { q: number; r: number; points: number; bySub: Map<number, number> }>()
  for (let i = 0; i < points.xs.length; i++) {
    const x = points.xs[i]
    const y = points.ys[i]
    const qf = ((Math.sqrt(3) / 3) * x - y / 3) / size
    const rf = ((2 / 3) * y) / size
    // Arrondi cubique.
    let q = Math.round(qf)
    let r = Math.round(rf)
    const s = Math.round(-qf - rf)
    const dq = Math.abs(q - qf)
    const dr = Math.abs(r - rf)
    const ds = Math.abs(s - (-qf - rf))
    if (dq > dr && dq > ds) q = -r - s
    else if (dr > ds) r = -q - s
    const key = `${q}:${r}`
    let cell = cells.get(key)
    if (!cell) {
      cell = { q, r, points: 0, bySub: new Map() }
      cells.set(key, cell)
    }
    cell.points += 1
    cell.bySub.set(points.sub[i], (cell.bySub.get(points.sub[i]) ?? 0) + 1)
  }
  const result: Hexagon[] = []
  for (const cell of cells.values()) {
    if (cell.points < options.minPoints) continue
    let sub = -1
    let top = 0
    let total = 0
    for (const [s, w] of cell.bySub) {
      total += w
      if (w > top) {
        top = w
        sub = s
      }
    }
    result.push({
      x: size * Math.sqrt(3) * (cell.q + cell.r / 2),
      y: size * 1.5 * cell.r,
      sub,
      total,
      purity: total > 0 ? top / total : 0,
    })
  }
  return result
}

// --- Entre la bulle et le territoire --------------------------------------------------------

export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))]
}

export type Disc = { sub: number; x: number; y: number; r: number }

/**
 * Les bulles recentrées : pour chaque sous-communauté, un disque centré sur la case la plus peuplée
 * de ses comptes (`labelPoints`), de rayon couvrant la part `coverage` d'entre eux. Le centre est
 * toujours chez elle, même quand elle est allongée ou en morceaux (la moyenne, elle, peut tomber
 * entre deux).
 */
export function recentredDiscs(points: ShapePoints, grid: Grid, options: { coverage: number }): Disc[] {
  const centres = labelPoints(points, grid)
  return pointsBySub(points).flatMap((indices, sub) => {
    const centre = centres[sub]
    if (!centre || indices.length === 0) return []
    const distances = indices.map((i) => Math.hypot(points.xs[i] - centre[0], points.ys[i] - centre[1])).sort((a, b) => a - b)
    const r = quantile(distances, options.coverage)
    return r > 0 ? [{ sub, x: centre[0], y: centre[1], r }] : []
  })
}

export type Ellipse = {
  sub: number
  x: number
  y: number
  /** Demi-axes (`a` ≥ `b`) et angle du grand axe, en radians. */
  a: number
  b: number
  angle: number
}

/** Moyenne et covariance des points `indices`. */
function moments(points: ShapePoints, indices: readonly number[]): { mx: number; my: number; sxx: number; syy: number; sxy: number } {
  let mx = 0
  let my = 0
  for (const i of indices) {
    mx += points.xs[i]
    my += points.ys[i]
  }
  mx /= indices.length
  my /= indices.length
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const i of indices) {
    const dx = points.xs[i] - mx
    const dy = points.ys[i] - my
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }
  return { mx, my, sxx: sxx / indices.length, syy: syy / indices.length, sxy: sxy / indices.length }
}

/** Distance de Mahalanobis au carré pour une covariance donnée (bornée pour rester inversible). */
function mahalanobis2(dx: number, dy: number, m: { sxx: number; syy: number; sxy: number }): number {
  const eps = 1e-12
  const det = Math.max(m.sxx * m.syy - m.sxy * m.sxy, eps)
  return (m.syy * dx * dx - 2 * m.sxy * dx * dy + m.sxx * dy * dy) / det
}

/**
 * Les ellipses : un ovale par sous-communauté, ajusté sur ses comptes (moyenne et covariance), en
 * deux passes — la seconde sur les 80 % les plus centraux, pour que quelques comptes lointains
 * n'étirent pas l'ovale ; sa taille couvre la part `coverage` des comptes.
 */
export function ellipses(points: ShapePoints, options: { coverage: number }): Ellipse[] {
  return pointsBySub(points).flatMap((indices, sub) => {
    if (indices.length < 3) return []
    const first = moments(points, indices)
    const d1 = indices.map((i) => mahalanobis2(points.xs[i] - first.mx, points.ys[i] - first.my, first))
    const cut = quantile([...d1].sort((a, b) => a - b), 0.8)
    const core = indices.filter((_, k) => d1[k] <= cut)
    const m = core.length >= 3 ? moments(points, core) : first
    const d2 = indices.map((i) => mahalanobis2(points.xs[i] - m.mx, points.ys[i] - m.my, m)).sort((a, b) => a - b)
    const scale = Math.sqrt(quantile(d2, options.coverage))
    // Valeurs propres de la covariance : les demi-axes ; vecteur propre du grand axe : l'angle.
    const trace = m.sxx + m.syy
    const gap = Math.sqrt(Math.max(0, ((m.sxx - m.syy) / 2) ** 2 + m.sxy * m.sxy))
    const l1 = trace / 2 + gap
    const l2 = Math.max(trace / 2 - gap, 0)
    const angle = 0.5 * Math.atan2(2 * m.sxy, m.sxx - m.syy)
    const a = Math.sqrt(l1) * scale
    const b = Math.sqrt(l2) * scale
    return a > 0 ? [{ sub, x: m.mx, y: m.my, a, b: Math.max(b, a * 0.05), angle }] : []
  })
}

/** Le contour d'une ellipse en `steps` sommets. */
export function ellipseVertices(e: Ellipse, steps = 64): Point[] {
  const cos = Math.cos(e.angle)
  const sin = Math.sin(e.angle)
  return Array.from({ length: steps }, (_, k) => {
    const t = (2 * Math.PI * k) / steps
    const u = e.a * Math.cos(t)
    const v = e.b * Math.sin(t)
    return [e.x + u * cos - v * sin, e.y + u * sin + v * cos] as Point
  })
}

export function ellipseContains(e: Ellipse, x: number, y: number): boolean {
  const cos = Math.cos(e.angle)
  const sin = Math.sin(e.angle)
  const dx = x - e.x
  const dy = y - e.y
  const u = dx * cos + dy * sin
  const v = -dx * sin + dy * cos
  return (u / e.a) ** 2 + (v / e.b) ** 2 <= 1
}

function ringArea(ring: readonly Point[]): number {
  let area = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1])
  return Math.abs(area / 2)
}

/**
 * Les galets : une flaque très lissée (`sigma` grand) dont on ne garde que le plus grand morceau,
 * sans ses trous — un seul contour rond par sous-communauté.
 */
export function galets(points: ShapePoints, grid: Grid, options: { sigma: number; level: number }): SubShape[] {
  return flaques(points, grid, options).flatMap((shape) => {
    let best: Point[] | null = null
    let bestArea = 0
    for (const polygon of shape.polygons) {
      const outer = polygon[0]
      const area = outer ? ringArea(outer) : 0
      if (outer && area > bestArea) {
        best = outer
        bestArea = area
      }
    }
    return best ? [{ sub: shape.sub, polygons: [[best]] }] : []
  })
}

/**
 * La part des comptes qui tombent AUSSI dans la forme d'une autre sous-communauté (le
 * chevauchement), pour des formes à test direct (disques, ellipses).
 */
export function shareInOthers(points: ShapePoints, shapes: ReadonlyArray<{ sub: number; contains: (x: number, y: number) => boolean; box: [number, number, number, number] }>): number {
  let hits = 0
  for (let i = 0; i < points.xs.length; i++) {
    const x = points.xs[i]
    const y = points.ys[i]
    for (const shape of shapes) {
      if (shape.sub === points.sub[i]) continue
      if (x < shape.box[0] || x > shape.box[2] || y < shape.box[1] || y > shape.box[3]) continue
      if (shape.contains(x, y)) {
        hits += 1
        break
      }
    }
  }
  return points.xs.length > 0 ? hits / points.xs.length : 0
}

// --- Noms et mesures ---------------------------------------------------------------------------

/**
 * Où poser le nom de chaque sous-communauté : le centre de la case la plus peuplée de ses comptes
 * (somme sur 3 × 3 cases). Contrairement à la moyenne, il tombe toujours chez elle, même quand elle
 * est allongée ou en plusieurs morceaux. null : aucun point.
 */
export function labelPoints(points: ShapePoints, grid: Grid): Array<Point | null> {
  return pointsBySub(points).map((indices) => {
    if (indices.length === 0) return null
    const win = windowAround(points, indices, grid, 1)
    const counts = new Float64Array(win.w * win.h)
    for (const i of indices) {
      const cx = Math.floor((points.xs[i] - grid.minX) / grid.cell) - win.x0
      const cy = Math.floor((points.ys[i] - grid.minY) / grid.cell) - win.y0
      counts[cy * win.w + cx] += 1
    }
    let best = -1
    let bestX = 0
    let bestY = 0
    for (let y = 1; y < win.h - 1; y++) {
      for (let x = 1; x < win.w - 1; x++) {
        let n = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += counts[(y + dy) * win.w + x + dx]
        if (n > best) {
          best = n
          bestX = x
          bestY = y
        }
      }
    }
    return [grid.minX + (win.x0 + bestX + 0.5) * grid.cell, grid.minY + (win.y0 + bestY + 0.5) * grid.cell]
  })
}

/** Point dans un polygone à trous (règle pair-impair sur tous ses anneaux). */
export function pointInPolygon(x: number, y: number, polygon: Polygon): boolean {
  let inside = false
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

/**
 * La part des comptes qui tombent dans une forme de LEUR sous-communauté — la mesure du prompt des
 * flaques (bulles de LC2 : 70 %).
 */
export function shareInside(points: ShapePoints, contains: (sub: number, x: number, y: number) => boolean): number {
  let inside = 0
  for (let i = 0; i < points.xs.length; i++) if (contains(points.sub[i], points.xs[i], points.ys[i])) inside += 1
  return points.xs.length > 0 ? inside / points.xs.length : 0
}

/** `contains` pour des polygones par sous-communauté, avec un test de boîte d'abord. */
export function polygonsContain(shapes: readonly SubShape[]): (sub: number, x: number, y: number) => boolean {
  const bySub = new Map<number, Array<{ polygon: Polygon; box: [number, number, number, number] }>>()
  for (const shape of shapes) {
    bySub.set(
      shape.sub,
      shape.polygons.map((polygon) => {
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
        for (const [x, y] of polygon[0] ?? []) {
          box[0] = Math.min(box[0], x)
          box[1] = Math.min(box[1], y)
          box[2] = Math.max(box[2], x)
          box[3] = Math.max(box[3], y)
        }
        return { polygon, box }
      }),
    )
  }
  return (sub, x, y) =>
    (bySub.get(sub) ?? []).some(({ polygon, box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && pointInPolygon(x, y, polygon))
}

// --- Essai sur la vraie carte (`?forme=flaques`) ------------------------------------------------

/**
 * Essai des flaques sur la carte de l'app (21/10, sans toucher à la carte par défaut) : à l'échelle
 * Clusters, les flaques à la place des disques, seulement avec `?forme=flaques` dans l'adresse ;
 * réglages par l'adresse, défauts = ceux choisis sur la page de travail (lissage 1, seuil au plus haut de la page
 * de travail, remplissage au plus haut). Lu une fois, au montage de la carte (comme `?perf=1`).
 */
export type ShapeTrial = { sigma: number; level: number; fillAlpha: number; communitySigma: number; communityLevel: number }

/**
 * Sous-communautés : les réglages choisis. Communautés (21/10 ; choix de la session) : plus lissées et coupées plus bas — coupée à 60 % de son pic, une communauté ne
 * garderait que le cœur de sa sous-communauté la plus dense.
 */
export const SHAPE_TRIAL_DEFAULTS: ShapeTrial = { sigma: 1, level: 0.6, fillAlpha: 0.7, communitySigma: 2, communityLevel: 0.2 }

function boundedParam(params: URLSearchParams, name: string, min: number, max: number, fallback: number): number {
  const raw = params.get(name)
  if (raw === null || !/^\d{1,2}(\.\d{1,3})?$/.test(raw)) return fallback
  const value = Number(raw)
  return value >= min && value <= max ? value : fallback
}

/**
 * `?forme=flaques[&lissage=1][&seuil=0.6][&remplissage=0.7][&lissageCom=2][&seuilCom=0.2]` → l'essai ;
 * null sans `forme=flaques`.
 */
export function parseShapeTrial(search: string): ShapeTrial | null {
  const params = new URLSearchParams(search)
  if (params.get('forme') !== 'flaques') return null
  return {
    sigma: boundedParam(params, 'lissage', 0.5, 14, SHAPE_TRIAL_DEFAULTS.sigma),
    level: boundedParam(params, 'seuil', 0.01, 0.95, SHAPE_TRIAL_DEFAULTS.level),
    fillAlpha: boundedParam(params, 'remplissage', 0.02, 1, SHAPE_TRIAL_DEFAULTS.fillAlpha),
    communitySigma: boundedParam(params, 'lissageCom', 0.5, 14, SHAPE_TRIAL_DEFAULTS.communitySigma),
    communityLevel: boundedParam(params, 'seuilCom', 0.01, 0.95, SHAPE_TRIAL_DEFAULTS.communityLevel),
  }
}

/**
 * Les flaques de l'essai : celles des sous-communautés par clé `C.k`, celles des communautés par
 * numéro, chacune avec le point où poser son nom.
 */
export type ClusterShapes = {
  byKey: Map<string, Polygon[]>
  labelAt: Map<string, Point>
  communities: Map<number, Polygon[]>
  communityLabelAt: Map<number, Point>
  fillAlpha: number
}

export function clusterShapes(sample: ShapeSample, trial: ShapeTrial): ClusterShapes {
  const points = shapePoints(sample)
  const grid = makeGrid(points)
  const byKey = new Map<string, Polygon[]>()
  for (const shape of flaques(points, grid, { sigma: trial.sigma, level: trial.level })) {
    const key = sample.subs[shape.sub]?.key
    if (key && shape.polygons.length > 0) byKey.set(key, shape.polygons)
  }
  const labelAt = new Map<string, Point>()
  labelPoints(points, grid).forEach((at, sub) => {
    const key = sample.subs[sub]?.key
    if (key && at) labelAt.set(key, at)
  })
  // Les mêmes comptes, regroupés par communauté (les comptes classés seulement : le bruit n'est pas lu).
  const ids = [...new Set(sample.subs.map((s) => s.community))].sort((a, b) => a - b)
  const index = new Map(ids.map((id, i) => [id, i]))
  const byCommunity: ShapePoints = {
    ...points,
    sub: Int32Array.from(points.sub, (s) => index.get(sample.subs[s].community) ?? 0),
    subCount: ids.length,
  }
  const communities = new Map<number, Polygon[]>()
  for (const shape of flaques(byCommunity, grid, { sigma: trial.communitySigma, level: trial.communityLevel })) {
    if (shape.polygons.length > 0) communities.set(ids[shape.sub], shape.polygons)
  }
  const communityLabelAt = new Map<number, Point>()
  labelPoints(byCommunity, grid).forEach((at, i) => {
    if (at) communityLabelAt.set(ids[i], at)
  })
  return { byKey, labelAt, communities, communityLabelAt, fillAlpha: trial.fillAlpha }
}

/** La première flaque de `keys` qui contient le point ; null : aucune. */
export function shapeAt<K>(point: readonly [number, number], shapes: ReadonlyMap<K, Polygon[]>, keys: readonly K[]): K | null {
  for (const key of keys) {
    if ((shapes.get(key) ?? []).some((polygon) => pointInPolygon(point[0], point[1], polygon))) return key
  }
  return null
}
