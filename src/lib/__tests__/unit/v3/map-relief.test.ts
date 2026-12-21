import { describe, expect, it } from 'vitest'
import type { GraphMapCommunity } from '@/lib/types/graphMap'
import { layoutBubbles } from '@/lib/v3/map/bubbles'
import {
  accountNamesFade,
  accountsArrivalAboveFit,
  accountsRetreat,
  ACCOUNTS_RETREAT,
  accountsFade,
  CLUSTER_IN_START,
  lodAt,
  MAP_TO_CLUSTER_END,
  MAP_TO_NETWORK_END,
  withoutBubbles,
} from '@/lib/v3/map/lod'
import { DEFAULT_MAP_SETTINGS, degreeQuery, degreeSourceOf, nodeSizesOf, parseMapSettings } from '@/lib/v3/map/mapSettings'
import { parseMapExpert } from '@/lib/v3/mapExpert'
import {
  DEGREE_SIZING,
  degreeRankScale,
  graphWindow,
  MAX_WANTED_TILES,
  MAX_WANTED_TILES_FAR,
  NETWORK_MAX_ZOOM_ABOVE_FIT,
  NETWORK_STYLE,
  nodeAlpha,
  nodeGrowth,
  nodeRadiusAt,
  placeLabels,
  preloadTiles,
  relationGrowthPx,
  sizedNodeAlpha,
  sizedNodeRadius,
  sizedRelationGrowthPx,
  TILE_FAR_MIN_Z,
  TILE_MIN_Z,
  tileKey,
  tilesToKeep,
  tilesToKeepWithPreload,
  tileZoom,
  wantedTiles,
  type GraphWindow,
  type TileId,
} from '@/lib/v3/map/network'
import { degreeCacheControl } from '@/lib/services/graphVersionCache'
import { boundsCenter, communitiesInMapSpace, fitZoom, mapBounds } from '@/lib/v3/map/view'

/**
 * La carte, réunion du 17/12 (`PROMPT_carte_relief.md`) : la taille des comptes selon le degré, les comptes
 * dès l'échelle des sous-communautés, le mode expert, les réglages de `/admin` — fonctions pures, et la
 * couverture des tuiles simulée avec les communautés de nexus (relevé du 14/10, `map-network.test.ts`).
 */

const NEXUS: GraphMapCommunity[] = [
  [0, 62230, 0.7106, 0.6101, 0.1217], [1, 78674, 0.3386, 0.3536, 0.1264], [2, 136990, 0.4038, 0.5188, 0.1451],
  [3, 54887, 0.4135, 0.2411, 0.1139], [4, 20914, 0.719, 0.5097, 0.1071], [5, 42931, 0.1175, 0.374, 0.1243],
  [6, 141794, 0.5269, 0.3963, 0.1391], [7, 21550, 0.2635, 0.2082, 0.1211], [8, 11581, 0.9433, 0.4034, 0.0577],
  [9, 86518, 0.5602, 0.55, 0.1588],
].map(([id, size, cx, cy, spread]) => ({ id, size, cx, cy, spread }))

const PHONE = { width: 412, height: 780 }
const DESKTOP = { width: 1440, height: 900 }
const bubbles = layoutBubbles(communitiesInMapSpace(NEXUS))
const bounds = mapBounds(bubbles)!

/** La part de l'écran (dans le carré du graphe) couverte par les tuiles lues. */
function coverage(w: GraphWindow, tiles: TileId[]): number {
  const x0 = Math.max(0, w.minX), x1 = Math.min(1, w.maxX), y0 = Math.max(0, w.minY), y1 = Math.min(1, w.maxY)
  let covered = 0
  for (const t of tiles) {
    const s = 1 / 2 ** t.z
    const a0 = Math.max(x0, t.tx * s), a1 = Math.min(x1, (t.tx + 1) * s)
    const b0 = Math.max(y0, t.ty * s), b1 = Math.min(y1, (t.ty + 1) * s)
    if (a1 > a0 && b1 > b0) covered += (a1 - a0) * (b1 - b0)
  }
  return covered / ((x1 - x0) * (y1 - y0))
}

describe('les réglages de /admin', () => {
  it('par défaut, la carte d’avant ; une valeur illisible retombe sur le défaut, champ par champ', () => {
    expect(DEFAULT_MAP_SETTINGS).toEqual({ sizeDegree: 'none', accountsFrom: 'network', minPx: 4, maxPx: 8, layout: 'auto', stretch: 2 })
    expect(parseMapSettings(null)).toEqual(DEFAULT_MAP_SETTINGS)
    expect(parseMapSettings({ sizeDegree: 'bm', accountsFrom: 'nope' })).toEqual({ ...DEFAULT_MAP_SETTINGS, sizeDegree: 'bm' })
    expect(parseMapSettings({ sizeDegree: 'x', accountsFrom: 'clusters' })).toEqual({ ...DEFAULT_MAP_SETTINGS, accountsFrom: 'clusters' })
  })

  it('le degré Bluesky + Mastodon seul change l’URL des tuiles (`&deg=bm`) : les autres gardent l’URL d’avant et son cache', () => {
    expect(degreeQuery({ sizeDegree: 'bm', accountsFrom: 'network' })).toBe('&deg=bm')
    expect(degreeQuery({ sizeDegree: 'twitter', accountsFrom: 'network' })).toBe('')
    expect(degreeQuery(DEFAULT_MAP_SETTINGS)).toBe('')
    expect(degreeSourceOf({ sizeDegree: 'bm', accountsFrom: 'clusters' })).toBe('bm')
  })

  it('sans 199, le degré Twitter servi sous `&deg=bm` ne se garde pas (nginx le servirait 7 jours)', () => {
    const cache = 'public, max-age=3600, s-maxage=604800'
    expect(degreeCacheControl('bm', 'twitter', cache)).toBe('no-store')
    expect(degreeCacheControl('bm', 'bm', cache)).toBe(cache)
    expect(degreeCacheControl('twitter', undefined, cache)).toBe(cache)
  })

  it('le mode expert, sur l’appareil : allumé seulement par « 1 »', () => {
    expect(parseMapExpert('1')).toBe(true)
    expect(parseMapExpert(null)).toBe(false)
    expect(parseMapExpert('true')).toBe(false)
  })
})

describe('la taille selon le degré (17/12)', () => {
  it('4 px pour les petits, 8 px pour les gros à l’arrivée ; le zoom double tout (16 px pour les gros)', () => {
    expect(2 * sizedNodeRadius(0, 0, 'degree')).toBe(4)
    expect(2 * sizedNodeRadius(5, 0, 'degree')).toBe(8)
    expect(2 * sizedNodeRadius(0, 1, 'degree')).toBe(8)
    expect(2 * sizedNodeRadius(5, 1, 'degree')).toBe(16)
    expect(2 * sizedNodeRadius(2.5, 0, 'degree')).toBe(6)
    // Hors bornes : ramené dans 0..5.
    expect(sizedNodeRadius(9, 0, 'degree')).toBe(sizedNodeRadius(5, 0, 'degree'))
  })

  it('la même opacité pour tous avec un degré (Fanny, 18/12) ; sans, la carte d’avant', () => {
    expect(sizedNodeAlpha(0, 'degree')).toBe(DEGREE_SIZING.alpha)
    expect(sizedNodeAlpha(5, 'degree')).toBe(DEGREE_SIZING.alpha)
    for (const d of [0, 1.7, 5]) {
      expect(sizedNodeAlpha(d, 'flat')).toBe(nodeAlpha(d))
      for (const g of [0, 0.4, 1]) expect(sizedNodeRadius(d, g, 'flat')).toBe(nodeRadiusAt(d, g))
    }
    for (const g of [0, 0.5, 1]) expect(sizedRelationGrowthPx(g, 'flat')).toBe(relationGrowthPx(g))
  })

  it('mes relations restent plus larges que le plus gros compte, à tout zoom', () => {
    for (let g = 0; g <= 1; g += 0.05) {
      const biggest = sizedNodeRadius(5, g, 'degree')
      expect(NETWORK_STYLE.relationRadiusPx + sizedRelationGrowthPx(g, 'degree')).toBeGreaterThan(biggest)
      expect(NETWORK_STYLE.missingRadiusPx + sizedRelationGrowthPx(g, 'degree')).toBeGreaterThan(biggest)
    }
  })

  it('le grossissement part de l’arrivée des comptes', () => {
    expect(nodeGrowth(MAP_TO_NETWORK_END)).toBe(0)
    expect(nodeGrowth(NETWORK_MAX_ZOOM_ABOVE_FIT)).toBe(1)
    expect(nodeGrowth(MAP_TO_CLUSTER_END, MAP_TO_CLUSTER_END)).toBe(0)
    expect(nodeGrowth(MAP_TO_NETWORK_END, MAP_TO_CLUSTER_END)).toBeGreaterThan(0)
    expect(nodeGrowth(0, 0)).toBe(0)
  })
})

describe('les comptes plus tôt (17/12)', () => {
  const network = { accountsFrom: 'network', expert: false, hasClusters: true } as const
  const clusters = { accountsFrom: 'clusters', expert: false, hasClusters: true } as const

  it('`network` : avec l’échelle Réseau, comme avant', () => {
    for (let z = 0; z <= 7; z += 0.1) expect(accountsFade(lodAt(z, true), network)).toBe(lodAt(z, true).networkFade)
    expect(accountsArrivalAboveFit(network)).toBe(MAP_TO_NETWORK_END)
  })

  it('`clusters` : rien à l’échelle Communautés, pleins à l’entrée des sous-communautés, jusqu’au bout', () => {
    expect(accountsFade(lodAt(1.0, true), clusters)).toBe(0)
    expect(accountsFade(lodAt(CLUSTER_IN_START, true), clusters)).toBe(0)
    expect(accountsFade(lodAt(MAP_TO_CLUSTER_END, true), clusters)).toBe(1)
    for (let z = MAP_TO_CLUSTER_END; z <= 7; z += 0.1) expect(accountsFade(lodAt(z, true), clusters)).toBe(1)
    expect(accountsArrivalAboveFit(clusters)).toBe(MAP_TO_CLUSTER_END)
    // Sans sous-communautés dans la version : comme avant.
    const noClusters = { ...clusters, hasClusters: false }
    expect(accountsFade(lodAt(2, false), noClusters)).toBe(lodAt(2, false).networkFade)
    expect(accountsArrivalAboveFit(noClusters)).toBe(MAP_TO_NETWORK_END)
  })

  it('le mode expert : les comptes à tous les zooms, aucune bulle, l’échelle suit toujours le zoom', () => {
    const expert = { ...network, expert: true }
    for (const z of [-0.2, 0, 1, 2, 5]) {
      expect(accountsFade(lodAt(z, true), expert)).toBe(1)
      const lod = withoutBubbles(lodAt(z, true))
      expect([lod.mapFade, lod.clusterFade, lod.minorFade]).toEqual([0, 0, 0])
      expect(lod.level).toBe(lodAt(z, true).level)
    }
    expect(accountsArrivalAboveFit(expert)).toBe(0)
  })
})

describe('les tuiles vues de loin (niveau 2), simulées avec nexus', () => {
  it('le niveau 2 couvre tout l’écran dès l’entrée des sous-communautés ; le niveau 3 en laissait près de la moitié vide', () => {
    for (const screen of [PHONE, DESKTOP]) {
      const fit = fitZoom(bounds, screen.width, screen.height)
      for (const b of bubbles) {
        for (const above of [MAP_TO_CLUSTER_END, 2, 2.8]) {
          const w = graphWindow([b.cx, b.cy], fit + above, screen.width, screen.height)
          expect(coverage(w, wantedTiles(w, TILE_FAR_MIN_Z))).toBeGreaterThan(0.99)
        }
      }
      // L'entrée des sous-communautés au niveau 3 (la plus grosse communauté) : le centre seulement.
      const big = bubbles.find((b) => b.id === 6)!
      const entry = graphWindow([big.cx, big.cy], fit + MAP_TO_CLUSTER_END, screen.width, screen.height)
      expect(coverage(entry, wantedTiles(entry, TILE_MIN_Z))).toBeLessThan(0.75)
    }
  })

  it('le mode expert à la vue d’ensemble : 12 tuiles au plus, tout l’écran du téléphone ; l’échelle Réseau garde ses 6 tuiles', () => {
    const fit = fitZoom(bounds, PHONE.width, PHONE.height)
    // La vue d'ensemble : le centre des bulles, au zoom qui les fait tenir.
    const w = graphWindow(boundsCenter(bounds), fit, PHONE.width, PHONE.height)
    const far = wantedTiles(w, TILE_FAR_MIN_Z)
    expect(far.every((t) => t.z === 2)).toBe(true)
    expect(far.length).toBeLessThanOrEqual(MAX_WANTED_TILES_FAR)
    expect(coverage(w, far)).toBeGreaterThan(0.99)
    for (const b of bubbles) {
      const near = graphWindow([b.cx, b.cy], fit + MAP_TO_NETWORK_END, PHONE.width, PHONE.height)
      expect(tileZoom(near, TILE_FAR_MIN_Z)).toBeGreaterThanOrEqual(TILE_MIN_Z)
      expect(wantedTiles(near, TILE_FAR_MIN_Z).length).toBeLessThanOrEqual(MAX_WANTED_TILES)
    }
  })

  it('toutes les tuiles voulues au niveau 2 se gardent (jamais oubliées puis relues en boucle)', () => {
    const wanted: TileId[] = Array.from({ length: MAX_WANTED_TILES_FAR }, (_, i) => ({ z: 2, tx: i % 4, ty: Math.floor(i / 4) }))
    const loaded = new Map(wanted.map((tile) => [tileKey(tile), { tile, count: 8000 }]))
    expect(tilesToKeep(wanted, loaded, { minX: 0, maxX: 1, minY: 0, maxY: 1 }).size).toBe(MAX_WANTED_TILES_FAR)
  })
})

describe('le mode expert : toute la vue d’ensemble préchargée (Fanny, 18/12)', () => {
  const preloaded = preloadTiles()

  it('les 16 tuiles du niveau 2, tout le carré du graphe, les plus proches du centre d’abord', () => {
    expect(preloaded).toHaveLength(16)
    expect(new Set(preloaded.map(tileKey)).size).toBe(16)
    expect(preloaded.every((t) => t.z === TILE_FAR_MIN_Z)).toBe(true)
    expect(coverage({ minX: 0, maxX: 1, minY: 0, maxY: 1 }, preloaded)).toBeCloseTo(1, 6)
    expect(preloaded.slice(0, 4).map((t) => [t.tx, t.ty]).sort()).toEqual([[1, 1], [1, 2], [2, 1], [2, 2]])
  })

  it('la vue d’ensemble entière, téléphone et desktop (le plafond de 12 laissait des trous à 1 440 px)', () => {
    for (const screen of [PHONE, DESKTOP]) {
      const w = graphWindow(boundsCenter(bounds), fitZoom(bounds, screen.width, screen.height), screen.width, screen.height)
      expect(coverage(w, preloaded)).toBeGreaterThan(0.99)
    }
    const desk = graphWindow(boundsCenter(bounds), fitZoom(bounds, DESKTOP.width, DESKTOP.height), DESKTOP.width, DESKTOP.height)
    expect(coverage(desk, wantedTiles(desk, TILE_FAR_MIN_Z))).toBeLessThan(0.99)
  })

  it('les préchargées restent toutes, de près comme de loin ; les tuiles de détail gardent leur plafond', () => {
    const entry = (tile: TileId) => [tileKey(tile), { tile, count: 8000 }] as const
    const detail: TileId[] = Array.from({ length: 10 }, (_, i) => ({ z: 5, tx: 10 + i, ty: 12 }))
    const loaded = new Map([...preloaded.map(entry), ...detail.map(entry)])
    const near = { minX: 10 / 32, maxX: 20 / 32, minY: 12 / 32, maxY: 13 / 32 }
    const keep = tilesToKeepWithPreload(preloaded, detail, loaded, near)
    for (const tile of preloaded) expect(keep.has(tileKey(tile))).toBe(true)
    expect(detail.filter((tile) => keep.has(tileKey(tile)))).toHaveLength(MAX_WANTED_TILES)
    // À la vue d'ensemble, les tuiles voulues sont des préchargées : rien en double, rien d'oublié.
    const far = tilesToKeepWithPreload(preloaded, preloaded.slice(0, 12), new Map(preloaded.map(entry)), { minX: 0, maxX: 1, minY: 0, maxY: 1 })
    expect(far.size).toBe(16)
  })
})

describe('les noms des comptes arrivent avec eux (Fanny, 18/12)', () => {
  it('dès les sous-communautés : les noms au fondu des comptes ; sinon et en expert, l’échelle Réseau', () => {
    const clusters = { accountsFrom: 'clusters' as const, expert: false, hasClusters: true }
    for (const z of [0, 1, CLUSTER_IN_START, 1.4, MAP_TO_CLUSTER_END, 2, MAP_TO_NETWORK_END, 5]) {
      const lod = lodAt(z, true)
      expect(accountNamesFade(lod, clusters)).toBe(accountsFade(lod, clusters))
      expect(accountNamesFade(lod, { ...clusters, accountsFrom: 'network' })).toBe(lod.networkFade)
      expect(accountNamesFade(withoutBubbles(lod), { ...clusters, expert: true })).toBe(withoutBubbles(lod).networkFade)
    }
    expect(accountNamesFade(lodAt(MAP_TO_CLUSTER_END, true), clusters)).toBe(1)
    expect(accountNamesFade(lodAt(1, true), clusters)).toBe(0)
  })
})

describe('les sous-communautés restent lisibles sous les comptes (Fanny, 18/12, « B »)', () => {
  const clusters = { accountsFrom: 'clusters' as const, expert: false, hasClusters: true }

  it('les comptes à moitié pâles à l’échelle des sous-communautés, pleins à l’échelle Réseau ; ailleurs, inchangés', () => {
    expect(accountsRetreat(lodAt(MAP_TO_CLUSTER_END, true), clusters)).toBe(ACCOUNTS_RETREAT)
    expect(accountsRetreat(lodAt(MAP_TO_NETWORK_END, true), clusters)).toBe(1)
    const between = accountsRetreat(lodAt((MAP_TO_CLUSTER_END + MAP_TO_NETWORK_END) / 2 + 0.6, true), clusters)
    expect(between).toBeGreaterThanOrEqual(ACCOUNTS_RETREAT)
    expect(between).toBeLessThanOrEqual(1)
    for (const z of [0, MAP_TO_CLUSTER_END, 5]) {
      expect(accountsRetreat(lodAt(z, true), { ...clusters, accountsFrom: 'network' })).toBe(1)
      expect(accountsRetreat(withoutBubbles(lodAt(z, true)), { ...clusters, expert: true })).toBe(1)
      expect(accountsRetreat(lodAt(z, false), { ...clusters, hasClusters: false })).toBe(1)
    }
  })

  it('un nom de compte ne se pose jamais sur le nom d’une sous-communauté', () => {
    const view = { target: [0.5, 0.5] as const, zoom: 10, width: 400, height: 400 }
    const sub = { x: 0.5, y: 0.5, text: 'Press journalists' }
    const onIt = { x: 0.5, y: 0.5, text: '@en.afp.com' }
    const away = { x: 0.5, y: 0.5 + 60 / 1024, text: '@ailleurs' }
    const options = { fontPx: 16, offsetPx: 8 }
    expect(placeLabels([onIt, away], view, options)).toEqual([0, 1])
    expect(placeLabels([onIt, away], view, { ...options, reserve: { candidates: [sub], fontPx: 13, anchor: 'middle' } })).toEqual([1])
  })
})

describe('mode expert : la différence des tailles dès la vue d’ensemble (Fanny, 18/12)', () => {
  it('des degrés tous près du haut (les plus gros de chaque tuile) prennent toute l’échelle, du plus petit au plus gros', () => {
    const degrees = Array.from({ length: 1000 }, (_, i) => 3.6 + (1.4 * i) / 999)
    const scale = degreeRankScale(degrees)
    const radius = (d: number) => sizedNodeRadius(d, 0, 'degree')
    // Sans le rang : 3,6 → 5 ne couvre que le haut de 2 → 4 px de rayon
    expect(radius(5) - radius(3.6)).toBeLessThan(0.6)
    expect(radius(scale(3.6))).toBeCloseTo(DEGREE_SIZING.minRadiusPx, 6)
    expect(radius(scale(5))).toBeCloseTo(DEGREE_SIZING.maxRadiusPx, 6)
    // au carré : la moitié des comptes sous le quart de l'écart
    expect(scale(4.3)).toBeLessThan(1.3)
    // de près, un compte plus petit que tous : la plus petite taille ; l'ordre est gardé
    expect(scale(0.2)).toBe(0)
    expect(scale(4)).toBeLessThan(scale(4.5))
  })
})

describe('la taille des comptes réglée dans /admin (Fanny, 18/12)', () => {
  it('par défaut 4 et 8 px ; deux entiers de 1 à 24, le plus petit au plus égal au plus gros, sinon ceux par défaut', () => {
    expect(DEFAULT_MAP_SETTINGS).toMatchObject({ minPx: 4, maxPx: 8 })
    expect(parseMapSettings({ sizeDegree: 'twitter', minPx: 2, maxPx: 14 })).toMatchObject({ minPx: 2, maxPx: 14 })
    expect(parseMapSettings({ minPx: 6, maxPx: 6 })).toMatchObject({ minPx: 6, maxPx: 6 })
    for (const sizes of [{ minPx: 9, maxPx: 3 }, { minPx: 0, maxPx: 8 }, { minPx: 4, maxPx: 30 }, { minPx: 4.5, maxPx: 8 }, { minPx: '4', maxPx: 8 }, {}]) {
      expect(parseMapSettings({ sizeDegree: 'twitter', ...sizes })).toMatchObject({ minPx: 4, maxPx: 8 })
    }
  })

  it('les diamètres réglés à l’arrivée, doublés au zoom maximal ; les tailles par défaut = celles d’avant', () => {
    const sizes = nodeSizesOf({ minPx: 2, maxPx: 14 })
    expect(2 * sizedNodeRadius(0, 0, 'degree', sizes)).toBe(2)
    expect(2 * sizedNodeRadius(5, 0, 'degree', sizes)).toBe(14)
    expect(2 * sizedNodeRadius(5, 1, 'degree', sizes)).toBe(28)
    const defaults = nodeSizesOf(DEFAULT_MAP_SETTINGS)
    for (const d of [0, 2.5, 5]) for (const g of [0, 0.5, 1]) {
      expect(sizedNodeRadius(d, g, 'degree', defaults)).toBe(sizedNodeRadius(d, g, 'degree'))
      expect(sizedRelationGrowthPx(g, 'degree', defaults)).toBeCloseTo(sizedRelationGrowthPx(g, 'degree'), 9)
    }
    // sans degré, les tailles réglées ne changent rien
    expect(sizedNodeRadius(3, 0, 'flat', sizes)).toBe(sizedNodeRadius(3, 0, 'flat'))
  })

  it('mes relations restent plus larges que le plus gros compte, même de très gros comptes', () => {
    for (const maxPx of [4, 8, 16, 24]) {
      const sizes = nodeSizesOf({ minPx: 1, maxPx })
      for (const g of [0, 0.5, 1]) {
        const biggest = sizedNodeRadius(5, g, 'degree', sizes)
        expect(NETWORK_STYLE.missingRadiusPx + sizedRelationGrowthPx(g, 'degree', sizes)).toBeGreaterThan(biggest)
        expect(NETWORK_STYLE.relationRadiusPx + sizedRelationGrowthPx(g, 'degree', sizes)).toBeGreaterThan(biggest)
      }
    }
  })
})
