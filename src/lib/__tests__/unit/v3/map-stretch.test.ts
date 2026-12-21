import { describe, expect, it } from 'vitest'
import { clustersInMapSpace } from '@/lib/v3/map/clusters'
import { graphWindow } from '@/lib/v3/map/network'
import { DEV_CLUSTERS } from '@/app/[locale]/dev/devClusters'
import { layoutBubbles } from '@/lib/v3/map/bubbles'
import { autoMapStretch, communitiesInMapSpace, fitZoom, mapBounds, mapStretchFrom, toMapSpace } from '@/lib/v3/map/view'
import { splitRelationPoints } from '@/lib/v3/relationsMap'
import { mapFrameOf } from '@/lib/v3/map/mapSettings'
import { graphWindowToMap } from '@/lib/v3/map/frame'

describe('desktop : la carte étirée en largeur (12/11)', () => {
  it('même rotation, positions écartées en largeur seulement', () => {
    expect(toMapSpace(0.3, 0.7)).toEqual([-0.7, 0.3])
    expect(toMapSpace(0.3, 0.7, 1.5)[0]).toBeCloseTo(-1.05)
    expect(toMapSpace(0.3, 0.7, 1.5)[1]).toBe(0.3)
  })

  it('la fenêtre de l’écran repasse dans le graphe : un point au centre du graphe y retombe', () => {
    for (const stretch of [1, 1.5, 2.2]) {
      const graphPoint: [number, number] = [0.42, 0.61]
      const target = toMapSpace(graphPoint[0], graphPoint[1], stretch)
      const w = graphWindow(target, 10, 1000, 800, stretch)
      expect((w.minX + w.maxX) / 2).toBeCloseTo(graphPoint[0], 9)
      expect((w.minY + w.maxY) / 2).toBeCloseTo(graphPoint[1], 9)
      // L'étendue en y du graphe (largeur de l'écran) se réduit de l'étirement.
      expect(w.maxY - w.minY).toBeCloseTo(1000 / 2 ** 10 / stretch, 9)
    }
  })

  it('toutes les conversions suivent le même étirement', () => {
    const [c] = communitiesInMapSpace([{ id: 1, size: 10, cx: 0.2, cy: 0.5, spread: 0.05 }], 1.5)
    expect([c.cx, c.cy]).toEqual(toMapSpace(0.2, 0.5, 1.5))
    const [k] = clustersInMapSpace([{ key: '1.0', community: 1, size: 10, cx: 0.2, cy: 0.5, r: 0.01, noise: 0 }], undefined, 1.5)
    expect([k.x, k.y]).toEqual(toMapSpace(0.2, 0.5, 1.5))
    expect(k.r).toBe(0.01)
    const { found } = splitRelationPoints([0.2, 0.5, 1], 1.5)
    expect(found[0]).toBeCloseTo(toMapSpace(0.2, 0.5, 1.5)[0], 6)
  })

  it('?etirement= pour comparer sur la beta, borné de 1 à 5', () => {
    expect(mapStretchFrom('', 1.5)).toBe(1.5)
    expect(mapStretchFrom('?etirement=1.8', 1.5)).toBe(1.8)
    expect(mapStretchFrom('?etirement=4', 1.5)).toBe(4)
    expect(mapStretchFrom('?etirement=9', 1.5)).toBe(5)
    expect(mapStretchFrom('?etirement=0.2', 1.5)).toBe(1)
    expect(mapStretchFrom('?etirement=abc', 1.5)).toBe(1.5)
  })

  /*
   * Le graphe de la beta est en hauteur une fois tourné (≈ 0,7 de large pour 1 de haut, capture du
   * 12/11) : les communautés du 22/07, le y du graphe resserré, l'imitent ; MacBook 16 pouces,
   * panneau replié (1 445 × 920).
   */
  const byCommunity = new Map<number, typeof DEV_CLUSTERS>()
  for (const c of DEV_CLUSTERS) byCommunity.set(c.community, [...(byCommunity.get(c.community) ?? []), c])
  const tall = [...byCommunity].map(([id, list]) => {
    const size = list.reduce((sum, c) => sum + c.size, 0)
    return { id, size, spread: 0.05, cx: list.reduce((sum, c) => sum + c.cx * c.size, 0) / size, cy: (0.62 * list.reduce((sum, c) => sum + c.cy * c.size, 0)) / size }
  })

  it('relatif à l’écran : la disposition prend le format de la partie visible', () => {
    const k = autoMapStretch(tall, 1445, 920)
    expect(k).toBeGreaterThan(1.5)
    const b = mapBounds(layoutBubbles(communitiesInMapSpace(tall, k), k))!
    expect((b.maxX - b.minX) / (b.maxY - b.minY)).toBeCloseTo(1445 / 920, 1)
    // Un écran déjà au format du graphe : pas d'étirement.
    expect(autoMapStretch(tall, 600, 2000)).toBe(1)
  })

  it('les bulles 15 % plus grosses et presque immobiles (à ×5 avant, elles grossissaient et glissaient de 289 px)', () => {
    const k = autoMapStretch(tall, 1445, 920)
    const plain = layoutBubbles(communitiesInMapSpace(tall, 1))
    const stretched = layoutBubbles(communitiesInMapSpace(tall, k), k)
    const plainFit = 2 ** fitZoom(mapBounds(plain)!, 1445, 920)
    const fit = fitZoom(mapBounds(stretched)!, 1445, 920)
    const radius = (list: typeof plain, scale: number) => Math.max(...list.map((b) => b.r * scale))
    expect(radius(stretched, 2 ** fit) / radius(plain, plainFit)).toBeCloseTo(1, 0)
    const glide = stretched.map((b) => Math.hypot(b.x - b.cx, b.y - b.cy) * 2 ** (fit + 1.3)).sort((a, c) => a - c)
    expect(glide[Math.floor(glide.length / 2)]).toBeLessThan(60)
  })
})


describe('la disposition réglée dans /admin : tournée ou droite, étirement fixe (21/12)', () => {
  const straight = (stretch: number) => ({ stretch, turned: false })
  const turned = (stretch: number) => ({ stretch, turned: true })

  it('un facteur seul = la carte tournée d’avant ; un cadre tourné, pareil ; droite : x en largeur, y étiré en hauteur', () => {
    expect(toMapSpace(0.3, 0.7, turned(1.5))).toEqual(toMapSpace(0.3, 0.7, 1.5))
    expect(toMapSpace(0.3, 0.7, straight(1))).toEqual([0.3, 0.7])
    const [x, y] = toMapSpace(0.3, 0.7, straight(2))
    expect(x).toBe(0.3)
    expect(y).toBeCloseTo(1.4)
  })

  it('droite : la fenêtre de l’écran repasse dans le graphe, l’étirement retiré du y', () => {
    for (const stretch of [1, 2, 2.5]) {
      const frame = straight(stretch)
      const graphPoint: [number, number] = [0.42, 0.61]
      const target = toMapSpace(graphPoint[0], graphPoint[1], frame)
      const w = graphWindow(target, 10, 1000, 800, frame)
      expect((w.minX + w.maxX) / 2).toBeCloseTo(graphPoint[0], 9)
      expect((w.minY + w.maxY) / 2).toBeCloseTo(graphPoint[1], 9)
      expect(w.maxX - w.minX).toBeCloseTo(1000 / 2 ** 10, 9)
      expect(w.maxY - w.minY).toBeCloseTo(800 / 2 ** 10 / stretch, 9)
    }
  })

  it('droite : toutes les conversions suivent le même cadre, les rayons ne changent pas', () => {
    const frame = straight(2)
    const [c] = communitiesInMapSpace([{ id: 1, size: 10, cx: 0.2, cy: 0.5, spread: 0.05 }], frame)
    expect([c.cx, c.cy]).toEqual(toMapSpace(0.2, 0.5, frame))
    const [k] = clustersInMapSpace([{ key: '1.0', community: 1, size: 10, cx: 0.2, cy: 0.5, r: 0.01, noise: 0 }], undefined, frame)
    expect([k.x, k.y]).toEqual(toMapSpace(0.2, 0.5, frame))
    expect(k.r).toBe(0.01)
    const { found } = splitRelationPoints([0.2, 0.5, 1], frame)
    expect(found[0]).toBeCloseTo(0.2, 6)
    expect(found[1]).toBeCloseTo(1, 6)
  })

  it('le rayon des bulles se mesure sans l’étirement, quelle que soit la rotation', () => {
    const raw = DEV_CLUSTERS.slice(0, 8).map((c, i) => ({ id: i, size: c.size, cx: c.cx, cy: c.cy, spread: 0.05 }))
    const rTurned = layoutBubbles(communitiesInMapSpace(raw, turned(2)), turned(2)).map((b) => b.r)
    const rStraight = layoutBubbles(communitiesInMapSpace(raw, straight(2)), straight(2)).map((b) => b.r)
    rTurned.forEach((r, i) => expect(rStraight[i]).toBeCloseTo(r, 9))
  })

  it('mapFrameOf : aujourd’hui, A, B, C ; le mode expert sans étirement, dans la rotation de la disposition', () => {
    const at = (layout: 'auto' | 'turned' | 'mixed' | 'real', desktop: boolean, expert = false) =>
      mapFrameOf({ layout, stretch: 2.2 }, { desktop, expert })
    expect(at('auto', true)).toEqual({ stretch: 'auto', turned: true })
    expect(at('auto', false)).toEqual({ stretch: 1, turned: true })
    expect(at('turned', true)).toEqual({ stretch: 2.2, turned: true })
    expect(at('turned', false)).toEqual({ stretch: 2.2, turned: true })
    expect(at('mixed', true)).toEqual({ stretch: 2.2, turned: true })
    expect(at('mixed', false)).toEqual({ stretch: 2.2, turned: false })
    expect(at('real', true)).toEqual({ stretch: 1, turned: false })
    expect(at('real', false)).toEqual({ stretch: 1, turned: true })
    expect(at('auto', true, true)).toEqual({ stretch: 1, turned: true })
    expect(at('mixed', false, true)).toEqual({ stretch: 1, turned: false })
    expect(at('real', true, true)).toEqual({ stretch: 1, turned: false })
  })

  it('graphWindowToMap défait graphWindow, tournée ou droite (le cadrage d’une zone, `?zone=`)', () => {
    for (const frame of [turned(1), turned(2.4), straight(1), straight(2.5)]) {
      const target: [number, number] = frame.turned ? [-0.8, 0.4] : [0.4, 0.9]
      const w = graphWindow(target, 9, 900, 600, frame)
      const back = graphWindowToMap(w, frame)
      expect(back.focus[0]).toBeCloseTo(target[0], 9)
      expect(back.focus[1]).toBeCloseTo(target[1], 9)
      expect(back.width).toBeCloseTo(900 / 2 ** 9, 9)
      expect(back.height).toBeCloseTo(600 / 2 ** 9, 9)
    }
  })
})
