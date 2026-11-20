import { describe, expect, it } from 'vitest'
import { encodeShapeSample, makeGrid, mosaic, polygonsContain, shapePoints, shareInside } from '@/lib/v3/map/shapes'
import { blendedPaint, clusterBlobs, shadeRgb, spines, subShades } from '@/lib/v3/map/umapShapes'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/**
 * Comme la carte UMAP : la sous-communauté 1.0 en deux îlots (0,2 ; 0,5) et (0,5 ; 0,5), la 1.1 en
 * filament vertical qui traverse l'îlot de droite (x = 0,5, y de 0,2 à 0,8) ; 600 comptes chacune.
 */
function umapLike() {
  const random = rng(11)
  const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random())
  const xs: number[] = []
  const ys: number[] = []
  const sub: number[] = []
  for (let i = 0; i < 600; i++) {
    const right = i % 2 === 0
    xs.push((right ? 0.5 : 0.2) + 0.03 * gauss())
    ys.push(0.5 + 0.03 * gauss())
    sub.push(0)
  }
  for (let i = 0; i < 600; i++) {
    xs.push(0.5 + 0.01 * gauss())
    ys.push(0.2 + 0.6 * random())
    sub.push(1)
  }
  const subs = [
    { key: '1.0', community: 1, size: 600 },
    { key: '1.1', community: 1, size: 600 },
  ]
  return shapePoints(encodeShapeSample(26, subs, xs, ys, sub))
}

describe('umapShapes : les dessins pour la carte UMAP (page /dev/umap)', () => {
  const points = umapLike()
  const grid = makeGrid(points, 160)

  it('les grappes mettent une bulle sur chaque îlot', () => {
    const blobs = clusterBlobs(points, grid, { sigma: 2, max: 6, coverage: 0.5, minShare: 0.05 })
    const islands = blobs.filter((b) => b.sub === 0)
    expect(islands.length).toBeGreaterThanOrEqual(2)
    // Une bulle de chaque côté (en espace carte, x du graphe → y de la carte).
    const ys = islands.map((b) => b.y).sort((a, b) => a - b)
    expect(ys[ys.length - 1] - ys[0]).toBeGreaterThan(0.2)
    expect(blobs.some((b) => b.sub === 1)).toBe(true)
  })

  it('les cœurs purs laissent vide la zone où les deux se mêlent', () => {
    const all = mosaic(points, grid, { sigma: 2, floor: 0.2 })
    const pure = mosaic(points, grid, { sigma: 2, floor: 0.2, purity: 0.8 })
    expect(shareInside(points, polygonsContain(pure))).toBeLessThan(shareInside(points, polygonsContain(all)))
  })

  it('les épines du filament restent sur la crête, les deux îlots ne sont pas reliés par le vide', () => {
    const list = spines(points, grid, { sigma: 2, max: 10, ridge: 0.15 })
    const filament = list.find((s) => s.sub === 1)!
    expect(filament.segments.length).toBeGreaterThan(0)
    const islands = list.find((s) => s.sub === 0)!
    // Les deux îlots sont à 0,3 l'un de l'autre, séparés par du vide : aucun segment aussi long.
    for (const [a, b] of islands.segments) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.2)
  })

  it('la peinture mêle les couleurs là où les deux se croisent', () => {
    const image = blendedPaint(points, grid, (sub) => (sub === 0 ? [255, 0, 0] : [0, 0, 255]), { sigma: 2, alpha: 1, saturate: 3 })
    expect(image.length).toBe(grid.width * grid.height * 4)
    let mixed = 0
    for (let at = 0; at < grid.width * grid.height; at++) {
      if (image[4 * at + 3] > 50 && image[4 * at] > 60 && image[4 * at + 2] > 60) mixed += 1
    }
    expect(mixed).toBeGreaterThan(0)
  })

  it('les nuances séparent les sous-communautés d’une même communauté', () => {
    expect(subShades([{ key: '1.0', community: 1 }, { key: '1.1', community: 1 }, { key: '2.0', community: 2 }])).toEqual([-0.4, 0.4, 0])
    expect(shadeRgb([100, 100, 100], 0.5)).toEqual([178, 178, 178])
    expect(shadeRgb([100, 100, 100], -0.5)).toEqual([50, 50, 50])
  })
})
