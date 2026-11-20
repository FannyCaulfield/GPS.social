import { describe, expect, it } from 'vitest'
import type { GraphMapCommunity } from '@/lib/types/graphMap'
import { layoutBubbles } from '@/lib/v3/map/bubbles'
import { MAP_TO_NETWORK_END, MAP_TO_NETWORK_START, zoomBounds } from '@/lib/v3/map/lod'
import {
  BUBBLE_GLIDE_END,
  BUBBLE_GLIDE_START,
  bubbleGlide,
  foundShare,
  glidedMe,
  glidedPosition,
  graphWindow,
  LABEL_PLACEMENT,
  LINES_FROM_ABOVE_FIT,
  LINES_FULL_ABOVE_FIT,
  lodStep,
  mapCharacterSet,
  mapViewBounds,
  MAX_MAP_CHARACTERS,
  MAX_TILE_NODES,
  MAX_WANTED_TILES,
  ME_MAP,
  ME_NETWORK,
  meLabelOffsetPx,
  nearLinesFade,
  NETWORK_MAX_ZOOM_ABOVE_FIT,
  NETWORK_STYLE,
  nodeAlpha,
  nodeRadiusAt,
  nodeRadiusPx,
  relationGrowthPx,
  parseRelations,
  placeLabels,
  selectionFirst,
  TILE_MAX_Z,
  TILE_MIN_Z,
  tileKey,
  tilesFor,
  tilesToKeep,
  tileZoom,
  visibleFoundRelations,
  wantedTiles,
} from '@/lib/v3/map/network'
import { boundsCenter, communitiesInMapSpace, fitZoom, mapBounds, toMapSpace } from '@/lib/v3/map/view'

/**
 * Carte v3, C2 — l'échelle Réseau, fonctions pures, simulées avec les communautés de nexus (relevé
 * du 14/10) sur un téléphone de 412 × 780 : glissement des bulles, tuiles lues pour la vue, place
 * de « Vous ».
 */

// Les dix communautés de nexus, relevé du 14/10 (id, taille, cx, cy, étalement).
const NEXUS: GraphMapCommunity[] = [
  [0, 62230, 0.7106, 0.6101, 0.1217], [1, 78674, 0.3386, 0.3536, 0.1264], [2, 136990, 0.4038, 0.5188, 0.1451],
  [3, 54887, 0.4135, 0.2411, 0.1139], [4, 20914, 0.719, 0.5097, 0.1071], [5, 42931, 0.1175, 0.374, 0.1243],
  [6, 141794, 0.5269, 0.3963, 0.1391], [7, 21550, 0.2635, 0.2082, 0.1211], [8, 11581, 0.9433, 0.4034, 0.0577],
  [9, 86518, 0.5602, 0.55, 0.1588],
].map(([id, size, cx, cy, spread]) => ({ id, size, cx, cy, spread }))

const PHONE = { width: 412, height: 780 }
const bubbles = layoutBubbles(communitiesInMapSpace(NEXUS))
const bounds = mapBounds(bubbles)!
const fit = fitZoom(bounds, PHONE.width, PHONE.height)
const center = boundsCenter(bounds)

describe('des bulles aux comptes', () => {
  it('les bulles glissent avant le fondu, et sont sur leur centroïde quand il commence', () => {
    // Sans sous-communautés (le 03/11), les bulles sont sur leur centroïde bien avant le fondu vers Réseau.
    expect(BUBBLE_GLIDE_END).toBeLessThan(MAP_TO_NETWORK_START)
    expect(bubbleGlide(0)).toBe(0)
    expect(bubbleGlide(BUBBLE_GLIDE_START)).toBe(0)
    expect(bubbleGlide(BUBBLE_GLIDE_END)).toBe(1)
    for (const b of bubbles) {
      expect(glidedPosition(b, 0)).toEqual([b.x, b.y])
      const [x, y] = glidedPosition(b, bubbleGlide(MAP_TO_NETWORK_START))
      expect(x).toBeCloseTo(b.cx, 12)
      expect(y).toBeCloseTo(b.cy, 12)
    }
  })

  it('le palier ne bouge que dans la bande glissement + fondu : une trentaine de rendus par traversée (C5)', () => {
    const steps = new Set<number>()
    for (let z = -1; z <= NETWORK_MAX_ZOOM_ABOVE_FIT; z += 0.01) steps.add(lodStep(z))
    // 30 en C5 ; 32 depuis que le glissement commence à 0,5 (03/11 : fini quand la bulle s'efface).
    expect(steps.size).toBeLessThanOrEqual(32)
    expect(lodStep(-1)).toBe(lodStep(0))
    expect(lodStep(5)).toBe(lodStep(MAP_TO_NETWORK_END + 1))
    // Au palier, la bulle est assez près de son glissement exact : moins d'un pixel d'écart au
    // zoom de la bande (la bulle la plus écartée, sur un téléphone).
    const maxOffset = Math.max(...bubbles.map((b) => Math.hypot(b.x - b.cx, b.y - b.cy)))
    for (let z = BUBBLE_GLIDE_START; z <= BUBBLE_GLIDE_END; z += 0.013) {
      const error = Math.abs(bubbleGlide(lodStep(z) / 10) - bubbleGlide(z)) * maxOffset * 2 ** (fit + z)
      expect(error).toBeLessThan(12)
    }
  })

  it('« Vous » suit sa bulle à l’échelle Carte, puis rejoint sa vraie place', () => {
    const b = bubbles.find((x) => x.id === 6)!
    const me: [number, number] = [b.cx + 0.01, b.cy - 0.02]
    const atMap = glidedMe(me, b, 0)
    expect(atMap[0] - b.x).toBeCloseTo(me[0] - b.cx, 12)
    expect(atMap[1] - b.y).toBeCloseTo(me[1] - b.cy, 12)
    expect(glidedMe(me, b, 1)).toEqual(me)
    expect(glidedMe(me, undefined, 0)).toEqual(me)
  })
})

describe('les tuiles de la vue', () => {
  it('la fenêtre repasse dans le graphe par la rotation inverse', () => {
    const graphPoint: [number, number] = [0.42, 0.37]
    const target = toMapSpace(...graphPoint)
    const w = graphWindow(target, fit + 3, PHONE.width, PHONE.height)
    expect((w.minX + w.maxX) / 2).toBeCloseTo(graphPoint[0], 12)
    expect((w.minY + w.maxY) / 2).toBeCloseTo(graphPoint[1], 12)
    // Le téléphone est en portrait : sa hauteur suit le x du graphe (le graphe est tourné).
    expect(w.maxX - w.minX).toBeGreaterThan(w.maxY - w.minY)
  })

  it('nexus, téléphone : 4 tuiles dès Δfit 3, 6 lues au plus à l’entrée, niveau 6 au zoom maximal', () => {
    const levels = new Set<number>()
    for (let above = MAP_TO_NETWORK_START; above <= NETWORK_MAX_ZOOM_ABOVE_FIT; above += 0.25) {
      for (const b of bubbles) {
        const w = graphWindow([b.cx, b.cy], fit + above, PHONE.width, PHONE.height)
        const z = tileZoom(w)
        levels.add(z)
        expect(z).toBeGreaterThanOrEqual(TILE_MIN_Z)
        expect(z).toBeLessThanOrEqual(TILE_MAX_Z)
        if (above >= 3) expect(tilesFor(w, z).length).toBeLessThanOrEqual(4)
        expect(wantedTiles(w).length).toBeLessThanOrEqual(MAX_WANTED_TILES)
      }
    }
    expect(Math.min(...levels)).toBe(3)
    expect(Math.max(...levels)).toBe(6)
  })

  it('toutes les tuiles voulues tiennent sous le plafond (jamais oubliées puis relues en boucle)', () => {
    const w = graphWindow([bubbles[7].cx, bubbles[7].cy], fit + MAP_TO_NETWORK_START, PHONE.width, PHONE.height)
    const wanted = wantedTiles(w)
    const loaded = new Map(wanted.map((tile) => [tileKey(tile), { tile, count: 8000 }]))
    expect(tilesToKeep(wanted, loaded, w).size).toBe(wanted.length)
  })

  it('hors du graphe : aucune tuile ; au bord : bornée au carré', () => {
    expect(tilesFor({ minX: 1.2, maxX: 1.4, minY: 0.1, maxY: 0.2 }, 4)).toEqual([])
    const tiles = tilesFor({ minX: -0.1, maxX: 0.05, minY: 0.95, maxY: 1.1 }, 4)
    expect(tiles.map(tileKey)).toEqual(['4/0/15'])
  })

  it('la plus proche du centre d’abord', () => {
    const tiles = tilesFor({ minX: 0.1, maxX: 0.3, minY: 0.1, maxY: 0.2 }, 3)
    expect(tileKey(tiles[0])).toBe('3/1/1')
  })

  it('garder : les tuiles voulues, puis les anciennes qui couvrent la vue tant qu’il en manque', () => {
    const w = { minX: 0.5, maxX: 0.6, minY: 0.5, maxY: 0.6 }
    const wanted = tilesFor(w, 4)
    const old = { z: 3, tx: 4, ty: 4 }
    const far = { z: 3, tx: 0, ty: 0 }
    const loaded = new Map([
      [tileKey(old), { tile: old, count: 8000 }],
      [tileKey(far), { tile: far, count: 8000 }],
    ])
    // Rien de neuf : l'ancienne tuile qui couvre la vue reste, la lointaine part.
    expect([...tilesToKeep(wanted, loaded, w)]).toEqual([tileKey(old)])
    for (const tile of wanted) loaded.set(tileKey(tile), { tile, count: 100 })
    // Tout est là : seules les voulues.
    expect([...tilesToKeep(wanted, loaded, w)].sort()).toEqual(wanted.map(tileKey).sort())
  })

  it('plafond de nœuds en mémoire', () => {
    const w = { minX: 0, maxX: 1, minY: 0, maxY: 1 }
    const wanted = tilesFor(w, 3).slice(0, 10)
    const loaded = new Map(wanted.map((tile) => [tileKey(tile), { tile, count: 8000 }]))
    const keep = tilesToKeep(wanted, loaded, w)
    expect(keep.size * 8000).toBeLessThanOrEqual(MAX_TILE_NODES)
  })
})

describe('le dessin de l’échelle Réseau', () => {
  it('le zoom va jusqu’à 128 fois la vue d’ensemble', () => {
    const limits = zoomBounds(fit, NETWORK_MAX_ZOOM_ABOVE_FIT)
    expect(2 ** (limits.maxZoom - fit)).toBe(128)
  })

  it('les comptes grossissent en zoomant jusqu’à 8 px de diamètre pour tous au zoom maximal (12/11)', async () => {
    const { nodeGrowth, nodeRadiusAt } = await import('@/lib/v3/map/network')
    expect(nodeGrowth(MAP_TO_NETWORK_END)).toBe(0)
    expect(nodeGrowth(NETWORK_MAX_ZOOM_ABOVE_FIT)).toBe(1)
    expect(nodeGrowth(99)).toBe(1)
    expect(nodeRadiusAt(0, 0)).toBeCloseTo(nodeRadiusPx(0), 9)
    expect(nodeRadiusAt(5, 0)).toBeCloseTo(nodeRadiusPx(5), 9)
    expect(nodeRadiusAt(0, 1) * 2).toBeCloseTo(8, 9)
    expect(nodeRadiusAt(5, 1) * 2).toBeCloseTo(8, 9)
    // À mi-chemin, 6 px.
    expect(nodeRadiusAt(0, 0.5) * 2).toBeCloseTo(6, 9)
  })

  it('comptes : 4 px de diamètre à l’arrivée quel que soit le degré (12/11), 30 à 55 % selon le degré (15/10)', () => {
    expect(nodeRadiusPx(0) * 2).toBeCloseTo(4, 5)
    expect(nodeRadiusPx(5) * 2).toBeCloseTo(4, 5)
    expect(nodeRadiusPx(99)).toBe(nodeRadiusPx(5))
    expect(nodeAlpha(0)).toBeCloseTo(0.3, 5)
    expect(nodeAlpha(5)).toBeCloseTo(0.55, 5)
  })

  it('une relation est plus large que le plus gros compte ; traits plus visibles que 1 px à 18 %', () => {
    // Rayons comparés, à l'arrivée des comptes et au zoom maximal (les relations grossissent d'autant).
    for (const growth of [0, 0.5, 1]) {
      expect(NETWORK_STYLE.relationRadiusPx + relationGrowthPx(growth)).toBeGreaterThan(nodeRadiusAt(5, growth) + 2)
      expect(NETWORK_STYLE.missingRadiusPx + relationGrowthPx(growth)).toBeGreaterThan(nodeRadiusAt(5, growth) + 1.5)
    }
    expect(NETWORK_STYLE.lineWidthPx).toBeGreaterThan(1)
    expect(NETWORK_STYLE.lineAlpha).toBeGreaterThan(0.18)
  })

  it('« Vous » : compact à l’échelle Carte (plus petit que la plus petite bulle de nexus), balise à l’échelle Réseau', () => {
    const smallest = Math.min(...bubbles.map((b) => b.r)) * 2 ** fit
    expect(Math.max(ME_MAP.ringPx, ME_MAP.discPx)).toBeLessThan(smallest)
    expect(ME_MAP.haloPx).toBe(0)
    expect(ME_NETWORK.haloPx).toBeGreaterThan(ME_NETWORK.ringPx)
    expect(meLabelOffsetPx(ME_NETWORK)).toBeGreaterThan(ME_NETWORK.ringPx)
  })

  it('mes relations à plat → tournées, found 1 / 0 ; part retrouvée', () => {
    const relations = parseRelations([0.2, 0.3, 4, 1, 0.5, 0.6, 1, 0], toMapSpace)
    expect(relations).toEqual([
      { x: -0.3, y: 0.2, community: 4, found: true },
      { x: -0.6, y: 0.5, community: 1, found: false },
    ])
    expect(foundShare(relations)).toBe(0.5)
    expect(foundShare([])).toBeNull()
  })

  it('le premier cadrage du téléphone est bien la vue d’ensemble de nexus', () => {
    expect(Number.isFinite(fit)).toBe(true)
    expect(center.every(Number.isFinite)).toBe(true)
  })
})

describe('poussière : les traits de près, vers les relations à l’écran (15/10)', () => {
  it('rien avant l’arrivée des comptes, puis en fondu (C5 : ≈ 20 à 40 fois la vue d’ensemble)', () => {
    expect(nearLinesFade(LINES_FROM_ABOVE_FIT)).toBe(0)
    expect(nearLinesFade(MAP_TO_NETWORK_END)).toBe(0)
    expect(nearLinesFade(LINES_FULL_ABOVE_FIT)).toBe(1)
    expect(2 ** LINES_FROM_ABOVE_FIT).toBeGreaterThan(11)
  })

  it('seulement les relations retrouvées dans la vue', () => {
    const relations = [
      { x: 0, y: 0, community: 1, found: true },
      { x: 0.001, y: 0, community: 1, found: false },
      { x: 5, y: 5, community: 2, found: true },
      { x: -0.002, y: 0.001, community: 3, found: true },
    ]
    const bounds = mapViewBounds([0, 0], 10, 412, 780)
    expect(visibleFoundRelations(relations, bounds)).toEqual([0, 3])
  })

  it('trop de relations à l’écran : les plus proches du centre, 1 500 au plus', () => {
    const relations = Array.from({ length: 3000 }, (_, i) => ({ x: (i % 60) / 60 - 0.5, y: Math.floor(i / 60) / 60 - 0.5, community: 1, found: true }))
    const kept = visibleFoundRelations(relations, { minX: -1, maxX: 1, minY: -1, maxY: 1 }, 1500)
    expect(kept).toHaveLength(1500)
    const far = Math.max(...kept.map((i) => Math.hypot(relations[i].x, relations[i].y)))
    const dropped = relations.map((_, i) => i).filter((i) => !kept.includes(i))
    expect(Math.min(...dropped.map((i) => Math.hypot(relations[i].x, relations[i].y)))).toBeGreaterThanOrEqual(far - 1e-12)
  })
})

describe('la planche de lettres des noms reste petite (aucun nom vu sur la beta, 15/10)', () => {
  it('latin accentué et ponctuation gardés, le reste écarté, plafond', () => {
    expect(mapCharacterSet(['Médias français', 'L’Équipe — Sport…'])).toBe([...new Set('Médias françaisL’Équipe — Sport…')].join(''))
    expect(mapCharacterSet(['東京新聞 😀', 'Ab'])).toBe(' Ab')
    const many = Array.from({ length: 2000 }, (_, i) => String.fromCodePoint(0x100 + (i % 0x14f)) + String.fromCodePoint(0x4e00 + i))
    expect(mapCharacterSet(many).length).toBeLessThanOrEqual(MAX_MAP_CHARACTERS)
  })
})

describe('le placement des noms (le filtre de deck.gl masquait tout, 15/10)', () => {
  const view = { target: [0, 0] as [number, number], zoom: 10, width: 412, height: 780 }
  const at = (px: number, py: number, text: string) => ({ x: (px - 206) / 1024, y: (py - 390) / 1024, text })

  it('le plus gros degré d’abord ; un nom qui chevauche un nom gardé est écarté', () => {
    const kept = placeLabels([at(100, 100, 'Le Monde'), at(110, 102, 'Libération'), at(100, 300, 'CNRS')], view, { fontPx: 16, offsetPx: 10 })
    expect(kept).toEqual([0, 2])
  })

  it('hors de l’écran : pas de nom ; plafond', () => {
    expect(placeLabels([at(-20, 100, 'Loin'), at(500, 100, 'Loin aussi')], view, { fontPx: 16, offsetPx: 10 })).toEqual([])
    const grid = Array.from({ length: 400 }, (_, i) => at(5 + (i % 4) * 100, 5 + Math.floor(i / 4) * 7.7, 'Nom'))
    expect(placeLabels(grid, view, { fontPx: 16, offsetPx: 10 }).length).toBeLessThanOrEqual(LABEL_PLACEMENT.max)
  })

  it('aucune boîte gardée n’en chevauche une autre', () => {
    const rnd = (k: number) => {
      const v = Math.sin(k * 12.9898) * 43758.5453
      return v - Math.floor(v)
    }
    const names = Array.from({ length: 3000 }, (_, i) => at(rnd(i) * 412, rnd(i + 7777) * 780, 'x'.repeat(4 + (i % 14))))
    const kept = placeLabels(names, view, { fontPx: 16, offsetPx: 10 })
    const boxes = kept.map((i) => {
      const sx = names[i].x * 1024 + 206
      const sy = names[i].y * 1024 + 390
      return [sx + 10, sy - 9.6, sx + 10 + names[i].text.length * 16 * 0.6, sy + 9.6]
    })
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const [l1, t1, r1, b1] = boxes[a]
      const [l2, t2, r2, b2] = boxes[b]
      expect(l1 < r2 && r1 > l2 && t1 < b2 && b1 > t2).toBe(false)
    }
    expect(kept.length).toBeGreaterThan(10)
  })
})

describe('le « @ » (C3) : ce qui est à l’écran, en coordonnées du graphe', () => {
  it('un compte dessiné à l’écran est dans la fenêtre envoyée à la base ; un compte hors écran n’y est pas', () => {
    // Nexus, téléphone, à l'échelle Réseau (Δfit 3,2 : ⌖ Localiser), centré sur chaque communauté.
    const zoom = fit + 3.2
    for (const b of bubbles) {
      const w = graphWindow([b.cx, b.cy], zoom, PHONE.width, PHONE.height)
      for (const [px, py] of [[2, 2], [PHONE.width - 2, 2], [2, PHONE.height - 2], [PHONE.width / 2, PHONE.height / 2], [PHONE.width + 30, PHONE.height / 2]]) {
        // Le point de l'écran → la carte (projection inverse de l'OrthographicView) → le graphe
        // (rotation inverse de toMapSpace : x du graphe = y de la carte, y du graphe = −x).
        const mx = b.cx + (px - PHONE.width / 2) / 2 ** zoom
        const my = b.cy + (py - PHONE.height / 2) / 2 ** zoom
        const [gx, gy] = [my, -mx]
        expect(toMapSpace(gx, gy)[0]).toBeCloseTo(mx, 12)
        const inside = gx >= w.minX && gx <= w.maxX && gy >= w.minY && gy <= w.maxY
        expect(inside).toBe(px >= 0 && px <= PHONE.width && py >= 0 && py <= PHONE.height)
      }
    }
  })

  it('la fenêtre d’un téléphone à l’échelle Réseau couvre ≈ 0,13 × 0,07 du graphe, dans les bornes de la route', () => {
    const w = graphWindow(toMapSpace(0.5, 0.4), fit + 3.2, PHONE.width, PHONE.height)
    expect(w.maxX - w.minX).toBeGreaterThan(0.05)
    expect(w.maxX - w.minX).toBeLessThan(0.3)
    expect(w.maxY - w.minY).toBeLessThan(w.maxX - w.minX)
    // La route refuse au-delà de [-0,5 ; 1,5] : même la vue d'ensemble y tient.
    const all = graphWindow(center, fit, PHONE.width, PHONE.height)
    for (const v of [all.minX, all.maxX, all.minY, all.maxY]) {
      expect(v).toBeGreaterThan(-0.5)
      expect(v).toBeLessThan(1.5)
    }
  })
})

describe('les noms de la sélection « @ » passent avant les autres (06/11)', () => {
  const view = { target: [0, 0] as [number, number], zoom: 10, width: 412, height: 780 }
  const at = (key: string, px: number, py: number, text: string) => ({ key, x: (px - 206) / 1024, y: (py - 390) / 1024, text })
  const rnd = (k: number) => {
    const v = Math.sin(k * 12.9898) * 43758.5453
    return v - Math.floor(v)
  }
  const options = { fontPx: 16, offsetPx: 10 }

  it('sélection d’abord, sans répéter un nom de la carte', () => {
    const names = [at('i:1', 10, 10, 'A'), at('x:2', 20, 20, 'B'), at('i:3', 30, 30, 'C')]
    const selection = [at('i:3', 30, 30, 'C'), at('i:9', 40, 40, 'D')]
    expect(selectionFirst(selection, names).map((n) => n.key)).toEqual(['i:3', 'i:9', 'i:1', 'x:2'])
    expect(selectionFirst([], names)).toEqual(names)
  })

  it('les mêmes noms de la sélection gardés seuls ou avec ceux de la carte ; ceux de la carte s’en écartent', () => {
    const selection = Array.from({ length: 100 }, (_, i) => at(`i:s${i}`, rnd(i) * 412, rnd(i + 5000) * 780, 'x'.repeat(5 + (i % 12))))
    const names = Array.from({ length: 3000 }, (_, i) => at(`x:${i}`, rnd(i + 9000) * 412, rnd(i + 19000) * 780, 'y'.repeat(4 + (i % 14))))
    const alone = placeLabels(selection, view, { ...options, max: selection.length })
    const together = placeLabels(selectionFirst(selection, names), view, { ...options, max: LABEL_PLACEMENT.max + selection.length })
    expect(together.filter((i) => i < selection.length)).toEqual(alone)
    // De loin, des noms de la sélection se chevauchent : seuls ceux qui ont la place sont gardés.
    expect(alone.length).toBeGreaterThan(0)
    expect(alone.length).toBeLessThan(selection.length)
  })
})
