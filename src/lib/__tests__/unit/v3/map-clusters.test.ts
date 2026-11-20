import { describe, expect, it } from 'vitest'
import { DEV_CLUSTERS } from '@/app/[locale]/dev/devClusters'
import type { GraphMapCluster, GraphMapCommunity } from '@/lib/types/graphMap'
import { layoutBubbles } from '@/lib/v3/map/bubbles'
import {
  burstPosition,
  burstRadius,
  CLUSTER_RADIUS_PER_MEDIAN,
  CLUSTER_MIN_SHARE,
  CLUSTER_STYLE,
  clusterAt,
  clusterGroups,
  clusterRadii,
  clustersInMapSpace,
  compareClusterKeys,
  groupAt,
} from '@/lib/v3/map/clusters'
import {
  CLUSTER_IN_START,
  CLUSTER_LEVEL_ABOVE_FIT,
  COMMUNITY_FADE_END,
  forcedLOD,
  lodAt,
  MAP_TO_CLUSTER_END,
  MAP_TO_CLUSTER_START,
  MAP_TO_NETWORK_END,
  MAP_TO_NETWORK_START,
  MINOR_CLUSTERS_END,
  MINOR_CLUSTERS_START,
} from '@/lib/v3/map/lod'
import { BUBBLE_GLIDE_START, LINES_FROM_ABOVE_FIT, lodStep, NETWORK_MAX_ZOOM_ABOVE_FIT, placeLabels } from '@/lib/v3/map/network'
import { communitiesInMapSpace, fitZoom, mapBounds, toMapSpace } from '@/lib/v3/map/view'

const cluster = (key: string, cx: number, cy: number, r: number, size = 100): GraphMapCluster => ({
  key,
  community: Number(key.split('.')[0]),
  size,
  noise: 0,
  cx,
  cy,
  r,
})

describe('C5 : le LOD à trois échelles', () => {
  it('Carte, puis Clusters, puis Réseau', () => {
    expect(lodAt(0, true).level).toBe('map')
    expect(lodAt(CLUSTER_LEVEL_ABOVE_FIT, true)).toMatchObject({ level: 'cluster', mapFade: 0, clusterFade: 1, clusterBurst: 1, networkFade: 0 })
    expect(lodAt(MAP_TO_NETWORK_END, true)).toMatchObject({ level: 'network', mapFade: 0, clusterFade: 0, networkFade: 1 })
    // Hors du passage Carte → Clusters, les opacités se complètent.
    for (let z = MAP_TO_CLUSTER_END; z <= 5; z += 0.05) {
      const lod = lodAt(z, true)
      expect(lod.mapFade + lod.clusterFade + lod.networkFade).toBeCloseTo(1, 10)
    }
    // Les bandes ne se chevauchent pas, l'échelle Clusters a de la place.
    expect(MAP_TO_CLUSTER_END).toBeLessThan(CLUSTER_LEVEL_ABOVE_FIT)
    expect(CLUSTER_LEVEL_ABOVE_FIT).toBeLessThan(MAP_TO_NETWORK_START)
    expect(MAP_TO_NETWORK_START - MAP_TO_CLUSTER_END).toBeGreaterThanOrEqual(0.8)
  })

  it('sans sous-communautés (le 03/11) : pas d’échelle Clusters, les bulles restent jusqu’au fondu vers Réseau', () => {
    for (let z = 0; z <= 5; z += 0.05) {
      const lod = lodAt(z, false)
      expect(lod.level).not.toBe('cluster')
      expect(lod.clusterFade).toBe(0)
      expect(lod.mapFade + lod.networkFade).toBeCloseTo(1, 10)
    }
    expect(lodAt(CLUSTER_LEVEL_ABOVE_FIT, false).mapFade).toBe(1)
  })

  it('jamais les bulles des communautés en même temps que celles des sous-communautés (19/10) : à chaque palier, l’une ou l’autre', () => {
    for (let step = 0; step <= 50; step++) {
      const lod = lodAt(step / 10, true)
      expect(Math.min(lod.mapFade, lod.clusterFade)).toBeLessThan(0.1)
    }
    expect(lodAt(COMMUNITY_FADE_END, true).mapFade).toBe(0)
    expect(lodAt(CLUSTER_IN_START, true).clusterFade).toBe(0)
    expect(CLUSTER_IN_START).toBeLessThan(COMMUNITY_FADE_END)
    expect(COMMUNITY_FADE_END - CLUSTER_IN_START).toBeLessThanOrEqual(0.05 + 1e-9)
  })

  it('les petites sous-communautés apparaissent en zoomant, après le bouton Cluster et avant les comptes (19/10)', () => {
    expect(lodAt(CLUSTER_LEVEL_ABOVE_FIT, true).minorFade).toBe(0)
    expect(lodAt(MINOR_CLUSTERS_END, true).minorFade).toBe(1)
    expect(lodAt(MINOR_CLUSTERS_END, false).minorFade).toBe(0)
    expect(MINOR_CLUSTERS_START).toBeGreaterThan(CLUSTER_LEVEL_ABOVE_FIT)
    expect(MINOR_CLUSTERS_END).toBeLessThan(MAP_TO_NETWORK_START)
    expect(lodAt(MAP_TO_NETWORK_END, true).minorFade).toBe(0)
  })

  it('le bouton Cluster force l’échelle', () => {
    expect(forcedLOD('cluster')).toMatchObject({ level: 'cluster', clusterFade: 1, mapFade: 0, networkFade: 0 })
  })

  it('le glissement des bulles commence avant leur effacement ; le palier couvre toute la bande', () => {
    expect(BUBBLE_GLIDE_START).toBeLessThan(MAP_TO_CLUSTER_START)
    expect(lodStep(MAP_TO_NETWORK_END)).toBe(Math.round(MAP_TO_NETWORK_END * 10))
    expect(lodStep(NETWORK_MAX_ZOOM_ABOVE_FIT)).toBe(lodStep(MAP_TO_NETWORK_END + 1))
    expect(LINES_FROM_ABOVE_FIT).toBeGreaterThan(MAP_TO_NETWORK_END)
  })
})

describe('C5 : les rayons (la route), ∝ √taille', () => {
  it('une constante commune : la médiane de médiane / √taille', () => {
    const radii = clusterRadii([
      { size: 100, median: 0.01 },
      { size: 400, median: 0.02 },
      { size: 900, median: 0.06 }, // porosité : sa médiane ne fausse pas les autres
    ])
    const k = 0.02 / 20
    expect(radii[0]).toBeCloseTo(CLUSTER_RADIUS_PER_MEDIAN * k * 10, 12)
    expect(radii[1]).toBeCloseTo(CLUSTER_RADIUS_PER_MEDIAN * k * 20, 12)
    expect(radii[2] / radii[0]).toBeCloseTo(3, 12)
  })

  it('taille nulle ou aucune médiane lisible : rayon nul (la sous-communauté est écartée)', () => {
    expect(clusterRadii([{ size: 0, median: 0.1 }])).toEqual([0])
    expect(clusterRadii([{ size: 10, median: 0 }])).toEqual([0])
  })
})

describe('C5 : géométrie', () => {
  it('clés rangées par communauté puis par numéro', () => {
    expect(['3.10', '1.2', '3.9', '1.10'].sort(compareClusterKeys)).toEqual(['1.2', '1.10', '3.9', '3.10'])
  })

  it('dans l’espace de la carte (tourné), une ligne illisible écartée', () => {
    const map = clustersInMapSpace([cluster('2.1', 0.3, 0.4, 0.01), cluster('1.0', 0.5, 0.6, 0.02), { ...cluster('1.1', Number.NaN, 0.1, 0.01) }, cluster('1.2', 0.1, 0.1, 0)])
    expect(map.map((c) => c.key)).toEqual(['1.0', '2.1'])
    expect([map[0].x, map[0].y]).toEqual(toMapSpace(0.5, 0.6))
  })

  it('le seuil : la part des comptes classés de sa communauté, sous CLUSTER_MIN_SHARE = petite', () => {
    const map = clustersInMapSpace([cluster('1.0', 0.5, 0.5, 0.05, 960), cluster('1.1', 0.6, 0.5, 0.01, 40), cluster('2.0', 0.1, 0.1, 0.03, 10)])
    const byKey = new Map(map.map((c) => [c.key, c]))
    expect(byKey.get('1.0')).toMatchObject({ share: 0.96, minor: false })
    expect(byKey.get('1.1')).toMatchObject({ share: 0.04, minor: true })
    expect(byKey.get('2.0')).toMatchObject({ share: 1, minor: false })
    expect(clustersInMapSpace([cluster('1.0', 0.5, 0.5, 0.05, 960), cluster('1.1', 0.6, 0.5, 0.01, 40)], 0.03)[1].minor).toBe(false)
  })

  it('le seuil sur le 22/07 : 77 bulles à l’entrée de l’échelle, 52 en zoomant, chaque communauté garde au moins une bulle', () => {
    expect(CLUSTER_MIN_SHARE).toBe(0.05)
    const map = clustersInMapSpace(DEV_CLUSTERS)
    expect(map.filter((c) => !c.minor)).toHaveLength(77)
    expect(map.filter((c) => c.minor)).toHaveLength(52)
    for (const community of new Set(map.map((c) => c.community))) {
      expect(map.some((c) => c.community === community && !c.minor)).toBe(true)
    }
  })

  it('le cercle d’une communauté contient tous ses disques, centré sur son centroïde', () => {
    const map = clustersInMapSpace([cluster('1.0', 0.5, 0.5, 0.05), cluster('1.1', 0.7, 0.5, 0.02), cluster('2.0', 0.1, 0.1, 0.03)])
    const centre = toMapSpace(0.55, 0.5)
    const [g1] = clusterGroups(map, new Map([[1, centre]]))
    expect([g1.x, g1.y]).toEqual(centre)
    for (const c of map.filter((x) => x.community === 1)) expect(Math.hypot(c.x - g1.x, c.y - g1.y) + c.r).toBeLessThanOrEqual(g1.r)
    expect(g1.keys).toEqual(['1.0', '1.1'])
  })

  it('la sortie : au centre de la communauté et petite, puis à sa place et à sa taille', () => {
    const c = { x: 1, y: 2 }
    expect(burstPosition(c, [0, 0], 0)).toEqual([0, 0])
    expect(burstPosition(c, [0, 0], 1)).toEqual([1, 2])
    expect(burstRadius(10, 0)).toBeCloseTo(10 * CLUSTER_STYLE.burstMinScale, 12)
    expect(burstRadius(10, 1)).toBe(10)
  })

  it('le tap : la sous-communauté dont le disque contient le point ; la communauté du centre de l’écran', () => {
    const map = [
      { key: '1.0', x: 0, y: 0, r: 1 },
      { key: '1.1', x: 1.5, y: 0, r: 1 },
    ]
    expect(clusterAt([1.2, 0], map)).toBe('1.1')
    expect(clusterAt([5, 5], map)).toBeNull()
    const groups = [
      { community: 1, x: 0, y: 0, r: 2, size: 1, keys: [] },
      { community: 2, x: 3, y: 0, r: 2, size: 1, keys: [] },
    ]
    expect(groupAt([2.6, 0], groups)).toBe(2)
    expect(groupAt([10, 10], groups)).toBeNull()
  })
})

describe('C5 : les noms des bulles', () => {
  it('les noms des bulles, centrés sur leur point, sans chevauchement', () => {
    const view = { target: [0, 0] as const, zoom: 0, width: 400, height: 400 }
    const candidates = [
      { x: 0, y: 0, text: 'Universités et recherche' },
      { x: 10, y: 0, text: 'Biologie' }, // chevauche le premier, centré
      { x: 0, y: 100, text: 'Climat' },
    ]
    expect(placeLabels(candidates, view, { fontPx: 13, offsetPx: 0, anchor: 'middle' })).toEqual([0, 2])
  })
})

/*
 * Simulation avec les vraies données (leçon de C1) : les 129 disques du 22/07 (sub_layout.csv,
 * devClusters.ts) sur un téléphone de 412 × 780, la vue d'ensemble cadrée sur les bulles des
 * communautés (centroïdes = moyenne des centres pondérée par la taille).
 */
describe('C5 : simulé sur un téléphone avec les sous-communautés du 22/07', () => {
  const PHONE = { width: 412, height: 780 }
  const byCommunity = new Map<number, GraphMapCluster[]>()
  for (const c of DEV_CLUSTERS) byCommunity.set(c.community, [...(byCommunity.get(c.community) ?? []), c])
  const communities: GraphMapCommunity[] = [...byCommunity].map(([id, list]) => {
    const size = list.reduce((sum, c) => sum + c.size, 0)
    return {
      id,
      size,
      cx: list.reduce((sum, c) => sum + c.cx * c.size, 0) / size,
      cy: list.reduce((sum, c) => sum + c.cy * c.size, 0) / size,
      spread: 0.05,
    }
  })
  const bubbles = layoutBubbles(communitiesInMapSpace(communities))
  const fit = fitZoom(mapBounds(bubbles)!, PHONE.width, PHONE.height)
  const clusters = clustersInMapSpace(DEV_CLUSTERS)
  const radiiPx = (aboveFit: number) => clusters.map((c) => c.r * 2 ** (fit + aboveFit)).sort((a, b) => a - b)

  it('129 sous-communautés, aucune paire de disques ne se recouvre', () => {
    expect(clusters).toHaveLength(129)
    let overlaps = 0
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        if (Math.hypot(clusters[i].x - clusters[j].x, clusters[i].y - clusters[j].y) < (clusters[i].r + clusters[j].r) * 0.99) overlaps++
      }
    }
    expect(overlaps).toBe(0)
  })

  it('au milieu de l’échelle Clusters, une sous-communauté moyenne se tape du doigt', () => {
    const middle = radiiPx(CLUSTER_LEVEL_ABOVE_FIT)
    const median = middle[Math.floor(middle.length / 2)]
    // Un doigt ≈ 44 px : la médiane a au moins ce diamètre ; la plus petite reste visible.
    expect(median * 2).toBeGreaterThanOrEqual(44)
    expect(middle[0]).toBeGreaterThan(4)
  })

  it('à l’entrée de l’échelle Réseau, les plus grosses dépassent l’écran mais la médiane y tient', () => {
    const atNetwork = radiiPx(MAP_TO_NETWORK_START)
    expect(atNetwork[Math.floor(atNetwork.length / 2)] * 2).toBeLessThan(PHONE.width)
  })
})

describe('C5 : les noms des sous-communautés dans le catalogue', () => {
  it('le nom dans la langue de l’écran ; sans ligne en base, pas de nom', async () => {
    const { communityLookup } = await import('@/lib/v3/communities')
    const catalog = {
      version: 4,
      communities: [{ id: 1, name: { fr: 'Recherche', en: 'Research' }, hue: 7 }],
      subCommunities: [{ key: '1.1', community: 1, name: { fr: 'Universités et recherche', en: 'Universities and research' } }],
    }
    expect(communityLookup(catalog, 'fr').subName('1.1')).toBe('Universités et recherche')
    expect(communityLookup(catalog, 'en').subName('1.1')).toBe('Universities and research')
    expect(communityLookup(catalog, 'fr').subName('1.99')).toBeNull()
    expect(communityLookup(null, 'fr').subName('1.1')).toBeNull()
  })

  it('le cache du catalogue : les sous-communautés relues si elles ont leur forme, sinon tout est relu en base', async () => {
    const { parseCatalog } = await import('@/lib/services/communityCatalogService')
    const base = { version: 4, communities: [{ id: 1, name: { fr: 'Recherche', en: 'Research' }, hue: 7 }] }
    expect(parseCatalog(JSON.stringify(base))).toEqual(base)
    const withSubs = { ...base, subCommunities: [{ key: '1.1', community: 1, name: { fr: 'A', en: 'A' } }] }
    expect(parseCatalog(JSON.stringify(withSubs))).toEqual(withSubs)
    expect(parseCatalog(JSON.stringify({ ...base, subCommunities: [{ key: '1.1', community: 'x', name: { fr: 'A' } }] }))).toBeNull()
  })
})
