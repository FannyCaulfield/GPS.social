import { describe, expect, it } from 'vitest'
import type { GraphMapCommunity } from '@/lib/types/graphMap'
import { FALLBACK_RGB, hueColorCss, hueRgb, parseCssColor } from '@/lib/v3/map/colors'
import {
  clampZoom,
  computeLOD,
  forcedLOD,
  MAP_ONLY_MAX_ZOOM_ABOVE_FIT,
  MAP_TO_NETWORK_END,
  MAP_TO_NETWORK_START,
  MIN_ZOOM_BELOW_FIT,
  zoomBounds,
} from '@/lib/v3/map/lod'
import { BUBBLE_MIN_RADIUS_SHARE, BUBBLE_RINGS, BUBBLE_SPACING, bubbleAt, bubbleDots, layoutBubbles, type MapBubble } from '@/lib/v3/map/bubbles'
import { communitiesInMapSpace, fitZoom, mapBounds, projectToScreen, toMapSpace } from '@/lib/v3/map/view'

const community = (id: number, cx: number, cy: number, spread = 0.05, size = 1000): GraphMapCommunity => ({ id, size, cx, cy, spread })

describe('carte v3 : le LOD (deux échelles en v1)', () => {
  it('vue d’ensemble : échelle Carte, pleine', () => {
    const lod = computeLOD(5, 5)
    expect(lod).toMatchObject({ level: 'map', mapFade: 1, networkFade: 0, zoomAboveFit: 0 })
  })

  it('le seuil Carte → Réseau est en Δfit, indépendant du zoom absolu', () => {
    expect(computeLOD(3 + MAP_TO_NETWORK_START - 0.01, 3).level).toBe('map')
    expect(computeLOD(9 + MAP_TO_NETWORK_END, 9)).toMatchObject({ level: 'network', mapFade: 0, networkFade: 1 })
  })

  it('fondu continu au milieu de la bande, les deux opacités se complètent', () => {
    const middle = (MAP_TO_NETWORK_START + MAP_TO_NETWORK_END) / 2
    const lod = computeLOD(middle, 0)
    expect(lod.mapFade).toBeCloseTo(0.5, 5)
    expect(lod.mapFade + lod.networkFade).toBeCloseTo(1, 10)
  })

  it('un niveau forcé ignore le zoom', () => {
    expect(forcedLOD('map')).toMatchObject({ level: 'map', mapFade: 1, networkFade: 0 })
    expect(forcedLOD('network')).toMatchObject({ level: 'network', mapFade: 0, networkFade: 1 })
  })

  it('zoom de ×0,84 (12/11) à 8 fois la vue d’ensemble (un plafond loin du premier geste)', () => {
    const bounds = zoomBounds(4)
    expect(bounds).toEqual({ minZoom: 4 - MIN_ZOOM_BELOW_FIT, maxZoom: 4 + MAP_ONLY_MAX_ZOOM_ABOVE_FIT })
    expect(2 ** (bounds.maxZoom - 4)).toBe(8)
    expect(2 ** (bounds.minZoom - 4)).toBeCloseTo(0.84, 2)
    expect(clampZoom(100, bounds)).toBe(bounds.maxZoom)
    expect(clampZoom(-100, bounds)).toBe(bounds.minZoom)
  })
})

const bubble = (id: number, x: number, y: number, r: number): MapBubble => ({ id, size: 1, cx: x, cy: y, x, y, r })

// Les dix communautés de nexus, relevé du 14/10 (id, taille, cx, cy, étalement).
const NEXUS: GraphMapCommunity[] = [
  [0, 62230, 0.7106, 0.6101, 0.1217], [1, 78674, 0.3386, 0.3536, 0.1264], [2, 136990, 0.4038, 0.5188, 0.1451],
  [3, 54887, 0.4135, 0.2411, 0.1139], [4, 20914, 0.719, 0.5097, 0.1071], [5, 42931, 0.1175, 0.374, 0.1243],
  [6, 141794, 0.5269, 0.3963, 0.1391], [7, 21550, 0.2635, 0.2082, 0.1211], [8, 11581, 0.9433, 0.4034, 0.0577],
  [9, 86518, 0.5602, 0.55, 0.1588],
].map(([id, size, cx, cy, spread]) => ({ id, size, cx, cy, spread }))

describe('carte v3 : les bulles', () => {
  it('rayon ∝ √taille, plancher pour les petites communautés', () => {
    const bubbles = layoutBubbles([community(0, 0, 0, 0.1, 10000), community(1, 10, 0, 0.1, 6400), community(2, 0, 10, 0.1, 1)])
    const [big, smaller, tiny] = bubbles
    expect(smaller.r / big.r).toBeCloseTo(0.8, 10)
    expect(tiny.r / big.r).toBeCloseTo(BUBBLE_MIN_RADIUS_SHARE, 10)
  })

  it('aucun disque n’en recouvre un autre, avec les données de nexus', () => {
    const bubbles = layoutBubbles(NEXUS)
    expect(bubbles).toHaveLength(10)
    for (const a of bubbles) {
      for (const b of bubbles) {
        if (a.id >= b.id) continue
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r)
      }
    }
  })

  it('écartées à la distance de la maquette, et restées près de leur communauté', () => {
    const bubbles = layoutBubbles(NEXUS)
    let close = 0
    for (const a of bubbles) {
      for (const b of bubbles) {
        if (a.id >= b.id) continue
        if (Math.hypot(a.x - b.x, a.y - b.y) >= BUBBLE_SPACING * (a.r + b.r) * 0.97) close++
      }
      expect(Math.hypot(a.x - a.cx, a.y - a.cy)).toBeLessThan(0.15)
    }
    expect(close).toBe(45)
  })

  it('déterministe : même entrée, même dessin, quel que soit l’ordre', () => {
    const once = layoutBubbles(NEXUS)
    const again = layoutBubbles([...NEXUS].reverse())
    expect(again).toEqual(once)
    expect(once.map((b) => b.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('centres confondus : écartés quand même', () => {
    const [a, b] = layoutBubbles([community(0, 0.5, 0.5), community(1, 0.5, 0.5)])
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r)
  })

  it('le nombre n’est pas fixé : onze communautés et plus', () => {
    const many = Array.from({ length: 14 }, (_, i) => community(i + 1, (i % 4) * 0.2, Math.floor(i / 4) * 0.2, 0.1, 1000 * (i + 1)))
    expect(layoutBubbles(many)).toHaveLength(14)
    expect(layoutBubbles([])).toEqual([])
  })

  it('un tap dans un disque ouvre sa communauté ; dans les anneaux ou le vide, rien', () => {
    const bubbles = [bubble(3, 0, 0, 0.1), bubble(7, 0.25, 0, 0.1)]
    expect(bubbleAt([0.05, 0], bubbles)).toBe(3)
    expect(bubbleAt([0.2, 0], bubbles)).toBe(7)
    expect(bubbleAt([0, 0.12], bubbles)).toBeNull()
    expect(bubbleAt([5, 5], bubbles)).toBeNull()
  })

  it('points de décor : dans le disque, toujours les mêmes', () => {
    const dots = bubbleDots({ id: 4 })
    expect(dots).toHaveLength(8)
    for (const dot of dots) expect(Math.hypot(dot.dx, dot.dy)).toBeLessThan(1)
    expect(bubbleDots({ id: 4 })).toEqual(dots)
    expect(bubbleDots({ id: 5 })).not.toEqual(dots)
  })
})

describe('carte v3 : le cadrage', () => {
  it('les bornes couvrent chaque bulle, anneau extérieur compris', () => {
    const outer = BUBBLE_RINGS[BUBBLE_RINGS.length - 1]
    const bounds = mapBounds([bubble(0, 0, 0, 0.1), bubble(1, 1, 0.5, 0.2)])!
    expect(bounds.minX).toBeCloseTo(-0.1 * outer, 10)
    expect(bounds.maxX).toBeCloseTo(1 + 0.2 * outer, 10)
    expect(bounds.maxY).toBeCloseTo(0.5 + 0.2 * outer, 10)
    expect(mapBounds([])).toBeNull()
  })

  it('le zoom d’ensemble dépend de la taille du canevas, pas de la fenêtre', () => {
    const bounds = { minX: 0, maxX: 1, minY: 0, maxY: 1 }
    expect(fitZoom(bounds, 800, 400)).toBeCloseTo(Math.log2(400 * 0.85), 10)
    expect(fitZoom(bounds, 1600, 800) - fitZoom(bounds, 800, 400)).toBeCloseTo(1, 10)
  })

  it('projection d’une OrthographicView : le centre de la caméra au milieu du canevas, 2^zoom px par unité', () => {
    const camera = { target: [0.5, 0.5, 0] as [number, number, number], zoom: 8 }
    expect(projectToScreen([0.5, 0.5], camera, { width: 412, height: 700 })).toEqual([206, 350])
    expect(projectToScreen([0.5 + 1 / 256, 0.5 - 2 / 256], camera, { width: 412, height: 700 })).toEqual([207, 348])
  })

  it('la carte est tournée d’un quart de tour (une rotation, pas un miroir)', () => {
    expect(toMapSpace(1, 0)).toEqual([-0, 1])
    expect(toMapSpace(0, 1)).toEqual([-1, 0])
    // Déterminant +1 : l'ordre des points (sens horaire / anti-horaire) est gardé.
    const [ax, ay] = toMapSpace(1, 0)
    const [bx, by] = toMapSpace(0, 1)
    expect(ax * by - ay * bx).toBe(1)
    expect(communitiesInMapSpace([community(2, 0.3, 0.7)])[0]).toMatchObject({ id: 2, cx: -0.7, cy: 0.3 })
  })

  it('avec les données de nexus, tournées : toutes les bulles tiennent sur un téléphone en portrait', () => {
    const bubbles = layoutBubbles(communitiesInMapSpace(NEXUS))
    const bounds = mapBounds(bubbles)!
    const size = { width: 412, height: 780 }
    const zoom = fitZoom(bounds, size.width, size.height)
    const camera = { target: [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, 0] as [number, number, number], zoom }
    for (const b of bubbles) {
      const [x, y] = projectToScreen([b.x, b.y], camera, size)
      const radius = b.r * 2 ** zoom
      expect(x - radius).toBeGreaterThanOrEqual(0)
      expect(x + radius).toBeLessThanOrEqual(size.width)
      expect(y - radius).toBeGreaterThanOrEqual(0)
      expect(y + radius).toBeLessThanOrEqual(size.height)
    }
  })
})

describe('carte v3 : les couleurs', () => {
  it('lit les formats de tokens CSS', () => {
    expect(parseCssColor('#2196f3')).toEqual([33, 150, 243])
    expect(parseCssColor(' #fff ')).toEqual([255, 255, 255])
    expect(parseCssColor('#2196f380')).toEqual([33, 150, 243])
    expect(parseCssColor('rgba(105, 73, 246, 0.3)')).toEqual([105, 73, 246])
    expect(parseCssColor('rgb(1 2 3)')).toEqual([1, 2, 3])
    expect(parseCssColor('')).toBeNull()
    expect(parseCssColor('oklch(0.7 0.1 200)')).toBeNull()
  })

  it('couleur par TEINTE (C6), repli neutre sans teinte ou sans token, puis gris', () => {
    const tokens: Record<string, string> = { '--color-hue-3': '#ffb300', '--color-text-on-bg-muted': '#787878' }
    const read = (name: string) => tokens[name] ?? ''
    expect(hueRgb(3, read)).toEqual([255, 179, 0])
    expect(hueRgb(null, read)).toEqual([120, 120, 120])
    expect(hueRgb(18, read)).toEqual([120, 120, 120])
    expect(hueRgb(null, () => '')).toEqual(FALLBACK_RGB)
  })

  it('CSS des pilules : le token de la teinte, le neutre en repli', () => {
    expect(hueColorCss(11)).toBe('var(--color-hue-11, var(--color-text-on-bg-muted))')
    expect(hueColorCss(null)).toBe('var(--color-text-on-bg-muted)')
  })
})
