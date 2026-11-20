import { describe, expect, it } from 'vitest'
import {
  clusterShapes,
  ellipseContains,
  ellipses,
  encodeShapeSample,
  envelopes,
  galets,
  flaques,
  hexagons,
  labelPoints,
  makeGrid,
  mosaic,
  parseShapeTrial,
  pointInPolygon,
  polygonsContain,
  recentredDiscs,
  shapePoints,
  shapeAt,
  SHAPE_TRIAL_DEFAULTS,
  shareInOthers,
  shareInside,
  type ShapeSample,
} from '@/lib/v3/map/shapes'
import { toMapSpace } from '@/lib/v3/map/view'

/** Générateur pseudo-aléatoire reproductible. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/**
 * Deux sous-communautés côte à côte (repère du graphe) : 1.0 en nuage rond autour de (0,3 ; 0,5),
 * 1.1 en bande allongée autour de (0,7 ; 0,5) ; 400 comptes chacune.
 */
function twoBlobs(): { xs: number[]; ys: number[]; sub: number[]; sample: ShapeSample } {
  const random = rng(7)
  const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random())
  const xs: number[] = []
  const ys: number[] = []
  const sub: number[] = []
  for (let i = 0; i < 400; i++) xs.push(0.3 + 0.05 * gauss()), ys.push(0.5 + 0.05 * gauss()), sub.push(0)
  for (let i = 0; i < 400; i++) xs.push(0.7 + 0.03 * gauss()), ys.push(0.5 + 0.15 * gauss()), sub.push(1)
  const subs = [
    { key: '1.0', community: 1, size: 400 },
    { key: '1.1', community: 1, size: 400 },
  ]
  return { xs, ys, sub, sample: encodeShapeSample(7, subs, xs, ys, sub) }
}

describe('shapes : les formes des sous-communautés (page /dev/carte-formes)', () => {
  const blobs = twoBlobs()
  const points = shapePoints(blobs.sample)
  const grid = makeGrid(points, 160)

  it('compacte les comptes (6 octets chacun) et les relit dans l’espace de la carte', () => {
    expect(blobs.sample.count).toBe(800)
    expect(blobs.sample.data.length).toBe(Math.ceil((800 * 6) / 3) * 4)
    const [minX, minY, maxX, maxY] = blobs.sample.bounds
    for (const i of [0, 399, 400, 799]) {
      const [x, y] = toMapSpace(blobs.xs[i], blobs.ys[i])
      expect(Math.abs(points.xs[i] - x)).toBeLessThan((maxY - minY) / 65535)
      expect(Math.abs(points.ys[i] - y)).toBeLessThan((maxX - minX) / 65535)
      expect(points.sub[i]).toBe(blobs.sub[i])
    }
  })

  it('pointInPolygon tient compte des trous', () => {
    const square = [[0, 0], [4, 0], [4, 4], [0, 4]] as [number, number][]
    const hole = [[1, 1], [3, 1], [3, 3], [1, 3]] as [number, number][]
    expect(pointInPolygon(0.5, 0.5, [square, hole])).toBe(true)
    expect(pointInPolygon(2, 2, [square, hole])).toBe(false)
    expect(pointInPolygon(5, 5, [square])).toBe(false)
  })

  it('les flaques gardent presque tous les comptes de leur sous-communauté', () => {
    const shapes = flaques(points, grid, { sigma: 3, level: 0.1 })
    expect(shapes.map((s) => s.sub)).toEqual([0, 1])
    expect(shareInside(points, polygonsContain(shapes))).toBeGreaterThan(0.9)
  })

  it('la mosaïque ne se recouvre pas', () => {
    const shapes = mosaic(points, grid, { sigma: 3, floor: 0.2 })
    const contains = polygonsContain(shapes)
    let both = 0
    for (let i = 0; i < points.xs.length; i++) if (contains(0, points.xs[i], points.ys[i]) && contains(1, points.xs[i], points.ys[i])) both += 1
    expect(both).toBe(0)
    expect(shareInside(points, contains)).toBeGreaterThan(0.85)
  })

  it('les enveloppes gardent les triangles serrés et donnent un contour', () => {
    const list = envelopes(points, { factor: 2.5 })
    expect(list).toHaveLength(2)
    for (const e of list) {
      expect(e.triangles.length).toBeGreaterThan(100)
      expect(e.edges.length).toBeGreaterThan(10)
      // Les sommets gardés sont des points de LEUR sous-communauté, presque tous.
      expect(e.members.every((i) => points.sub[i] === e.sub)).toBe(true)
      expect(e.members.length).toBeGreaterThan(0.9 * 400)
    }
  })

  it('chaque hexagone prend la sous-communauté qui y domine', () => {
    const list = hexagons(points, { size: grid.cell * 3, minPoints: 1 })
    expect(list.length).toBeGreaterThan(10)
    for (const h of list) {
      expect(h.purity).toBeGreaterThan(0.5 - 1e-9)
      expect(h.purity).toBeLessThanOrEqual(1)
    }
    expect(new Set(list.map((h) => h.sub))).toEqual(new Set([0, 1]))
  })

  it('le nom se pose chez sa sous-communauté', () => {
    const at = labelPoints(points, grid)
    const [x0, y0] = toMapSpace(0.3, 0.5)
    const [x1, y1] = toMapSpace(0.7, 0.5)
    expect(Math.hypot(at[0]![0] - x0, at[0]![1] - y0)).toBeLessThan(0.05)
    expect(Math.hypot(at[1]![0] - x1, at[1]![1] - y1)).toBeLessThan(0.1)
  })

  it('les bulles recentrées couvrent la part demandée de leurs comptes, centrées chez elles', () => {
    const discs = recentredDiscs(points, grid, { coverage: 0.5 })
    expect(discs).toHaveLength(2)
    const bySub = new Map(discs.map((d) => [d.sub, d]))
    const share = shareInside(points, (sub, x, y) => {
      const d = bySub.get(sub)!
      return Math.hypot(x - d.x, y - d.y) <= d.r
    })
    expect(share).toBeGreaterThan(0.45)
    expect(share).toBeLessThan(0.6)
    const [x0, y0] = toMapSpace(0.3, 0.5)
    expect(Math.hypot(bySub.get(0)!.x - x0, bySub.get(0)!.y - y0)).toBeLessThan(0.05)
    const others = shareInOthers(points, discs.map((d) => ({
      sub: d.sub,
      box: [d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r] as [number, number, number, number],
      contains: (x: number, y: number) => Math.hypot(x - d.x, y - d.y) <= d.r,
    })))
    expect(others).toBe(0)
  })

  it('l’ellipse suit l’allongement : la bande 1.1 est un ovale étiré', () => {
    const list = ellipses(points, { coverage: 0.6 })
    const round = list.find((e) => e.sub === 0)!
    const band = list.find((e) => e.sub === 1)!
    expect(round.a / round.b).toBeLessThan(1.5)
    expect(band.a / band.b).toBeGreaterThan(3)
    const share = shareInside(points, (sub, x, y) => ellipseContains(list.find((e) => e.sub === sub)!, x, y))
    expect(share).toBeGreaterThan(0.5)
    expect(share).toBeLessThan(0.7)
  })

  it('un galet est un seul contour, sans trou, par sous-communauté', () => {
    const shapes = galets(points, grid, { sigma: 6, level: 0.25 })
    expect(shapes).toHaveLength(2)
    for (const shape of shapes) {
      expect(shape.polygons).toHaveLength(1)
      expect(shape.polygons[0]).toHaveLength(1)
    }
  })

  it('l’essai sur la carte ne s’allume qu’avec ?forme=flaques, réglages bornés', () => {
    expect(parseShapeTrial('')).toBeNull()
    expect(parseShapeTrial('?community=3&sub=3.1')).toBeNull()
    expect(parseShapeTrial('?forme=bulles')).toBeNull()
    expect(parseShapeTrial('?forme=flaques')).toEqual(SHAPE_TRIAL_DEFAULTS)
    expect(SHAPE_TRIAL_DEFAULTS).toEqual({ sigma: 1, level: 0.6, fillAlpha: 0.7, communitySigma: 2, communityLevel: 0.2 })
    expect(parseShapeTrial('?forme=flaques&lissage=3&seuil=0.2&remplissage=0.3&lissageCom=4&seuilCom=0.1'))
      .toEqual({ sigma: 3, level: 0.2, fillAlpha: 0.3, communitySigma: 4, communityLevel: 0.1 })
    // Hors bornes ou mal formé : le défaut.
    expect(parseShapeTrial('?forme=flaques&lissage=99&seuil=-1&remplissage=abc')).toEqual(SHAPE_TRIAL_DEFAULTS)
  })

  it('les flaques de l’essai se rangent par clé C.k, et un tap trouve la sienne', () => {
    const shapes = clusterShapes(blobs.sample, { ...SHAPE_TRIAL_DEFAULTS, sigma: 3, level: 0.2 })
    expect([...shapes.byKey.keys()].sort()).toEqual(['1.0', '1.1'])
    const centre = shapes.labelAt.get('1.0')!
    expect(shapeAt(centre, shapes.byKey, ['1.1', '1.0'])).toBe('1.0')
    expect(shapeAt(shapes.labelAt.get('1.1')!, shapes.byKey, ['1.0', '1.1'])).toBe('1.1')
    expect(shapeAt([100, 100], shapes.byKey, ['1.0', '1.1'])).toBeNull()
    // Les deux sous-communautés sont dans la communauté 1 : une flaque de communauté, qui contient les deux noms.
    expect([...shapes.communities.keys()]).toEqual([1])
    expect(shapeAt(centre, shapes.communities, [1])).toBe(1)
    expect(shapeAt(shapes.labelAt.get('1.1')!, shapes.communities, [1])).toBe(1)
    expect(shapes.communityLabelAt.has(1)).toBe(true)
  })
})
