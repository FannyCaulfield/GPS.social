import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/graph/v3/communities (carte v3, C1) — la route, le service (cache Redis par version) et
 * ce que le repository envoie à la base. Base, Redis et logger mockés : aucune base n'est touchée.
 */

const mockQueryGraph = vi.fn()
const mockClientQuery = vi.fn()
vi.mock('@/lib/database', () => ({
  queryGraph: mockQueryGraph,
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
const redisStore = new Map<string, string>()
const mockRedisSet = vi.fn(async (key: string, value: string) => {
  redisStore.set(key, value)
  return true
})
vi.mock('@/lib/redis', () => ({
  redis: { get: vi.fn(async (key: string) => redisStore.get(key) ?? null), set: mockRedisSet },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
// Le middleware (auth, limite de débit, filtres d'URL) est testé ailleurs : ici, le handler seul.
vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: unknown) => handler,
}))
// Les communautés masquées (159) viennent du catalogue, testé à part : aucune par défaut.
const mockHidden = vi.fn(async (): Promise<ReadonlySet<number>> => new Set())
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { hidden: mockHidden } }))

const { GET } = await import('@/app/api/graph/v3/communities/route')
const { graphMapService } = await import('@/lib/services/graphMapService')
const { GRAPH_CURRENT_RELATION, pgGraphMapRepository } = await import('@/lib/repositories/graph/pg-graph-map-repository')

type Reply = { data: any; status?: number; headers?: Record<string, string> }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const call = async (query: string) => (await GET(request(query))) as unknown as Reply
/** Les requêtes envoyées dans la transaction, hors plafond de temps et point de reprise. */
const sentSql = () =>
  mockClientQuery.mock.calls.map((c) => String(c[0])).filter((text) => !text.startsWith('SET LOCAL') && !/SAVEPOINT/.test(text))

const VERSION_ROW = { id: 3, calculated_at: new Date('2025-11-02T23:00:00Z') }
const COMMUNITY_ROWS = [
  { ...VERSION_ROW, community: '0', size: '41000', cx: 0.21, cy: 0.33, spread: 0.07 },
  { ...VERSION_ROW, community: '11', size: '900', cx: '0.8', cy: '0.6', spread: '0.02' },
]

beforeEach(() => {
  redisStore.clear()
  mockRedisSet.mockClear()
  mockQueryGraph.mockReset()
  mockClientQuery.mockReset()
  mockQueryGraph.mockResolvedValue({ rows: [VERSION_ROW] })
  mockHidden.mockResolvedValue(new Set())
  mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows: COMMUNITY_ROWS }))
})

describe('repository : ce qui part à la base', () => {
  it('la version en cours : la ligne is_current de graph.versions', async () => {
    expect(await pgGraphMapRepository.currentVersion()).toEqual({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
    expect(String(mockQueryGraph.mock.calls[0][0])).toMatch(/FROM graph\.versions WHERE is_current/)
  })

  it('les communautés : plafond de temps, la vue graph_current, version lue dans la même requête', async () => {
    const response = await pgGraphMapRepository.communities()
    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 10000')
    const sql = sentSql()[0]
    expect(GRAPH_CURRENT_RELATION).toBe('graph.graph_current')
    expect(sql).toContain('FROM graph.graph_current')
    expect(sql).toContain('graph.versions WHERE is_current')
    expect(sql).not.toMatch(/graph_nodes_\d/)
    expect(response).toEqual({
      version: { id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' },
      communities: [
        { id: 0, size: 41000, cx: 0.21, cy: 0.33, spread: 0.07 },
        { id: 11, size: 900, cx: 0.8, cy: 0.6, spread: 0.02 },
      ],
    })
  })

  it('vie privée : ni id ni label de nœud, seulement des agrégats par communauté', async () => {
    await pgGraphMapRepository.communities()
    const sql = sentSql()[0]
    expect(sql).not.toMatch(/\blabel\b|graph_label|twitter_id/)
    expect(sql).toMatch(/GROUP BY community/)
    const response = await pgGraphMapRepository.communities()
    for (const row of response!.communities) expect(Object.keys(row).sort()).toEqual(['cx', 'cy', 'id', 'size', 'spread'])
  })

  it('le centre : barycentre des sous-communautés pondéré par leur taille, disque du calcul sinon moyenne, bruit exclu', async () => {
    await pgGraphMapRepository.communities()
    const sql = sentSql()[0]
    expect(sentSql()).toHaveLength(1)
    expect(sql).toContain('GROUP BY sub_community')
    expect(sql).toMatch(/WHERE sub_community IS NOT NULL/)
    expect(sql).toContain('graph.sub_communities sc ON sc.nodes_table = v.nodes_table')
    // Les colonnes du disque (085) lues par to_jsonb : la requête marche avant 085.
    expect(sql).toContain("to_jsonb(sc) ->> 'cx'")
    expect(sql).toMatch(/sum\(s\.size \* CASE WHEN disc\.cx IS NOT NULL AND disc\.cy IS NOT NULL THEN disc\.cx ELSE s\.cx END\) \/ sum\(s\.size\)/)
    // Une communauté sans sous-communauté garde la moyenne de tous ses comptes.
    expect(sql).toContain('COALESCE(b.cx, c.cx) AS cx')
  })

  it('version sans sous-communautés (42703) ou sans 081 (42P01) : la moyenne de tous les comptes, après retour au point de reprise', async () => {
    for (const code of ['42703', '42P01']) {
      mockClientQuery.mockReset()
      mockClientQuery.mockImplementation(async (text: string) => {
        if (text.startsWith('SET LOCAL') || /SAVEPOINT/.test(text)) return { rows: [] }
        if (text.includes('sub_community')) throw Object.assign(new Error('undefined'), { code })
        return { rows: COMMUNITY_ROWS }
      })
      const response = await pgGraphMapRepository.communities()
      expect(response!.communities.map((c) => c.id)).toEqual([0, 11])
      const texts = mockClientQuery.mock.calls.map((c) => String(c[0]))
      expect(texts[1]).toBe('SAVEPOINT communities_barycentre')
      expect(texts).toContain('ROLLBACK TO SAVEPOINT communities_barycentre')
      const fallback = texts[texts.length - 1]
      expect(fallback).not.toContain('sub_community')
      expect(fallback).toMatch(/GROUP BY community/)
    }
    // Une autre erreur n'est pas avalée.
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL') || /SAVEPOINT/.test(text)) return { rows: [] }
      throw Object.assign(new Error('boom'), { code: '57014' })
    })
    await expect(pgGraphMapRepository.communities()).rejects.toMatchObject({ code: '57014' })
  })

  it('aucune version en cours : null ; une ligne illisible est écartée', async () => {
    mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows: [] }))
    expect(await pgGraphMapRepository.communities()).toBeNull()
    mockClientQuery.mockImplementation(async (text: string) =>
      text.startsWith('SET LOCAL') ? { rows: [] } : { rows: [...COMMUNITY_ROWS, { ...VERSION_ROW, community: '2', size: '5', cx: null, cy: 0.1, spread: 0 }] },
    )
    expect((await pgGraphMapRepository.communities())!.communities.map((c) => c.id)).toEqual([0, 11])
  })

  it('le catalogue (083) : le nom court s’affiche, le long devient la description ; sans nom court, le long', async () => {
    mockQueryGraph.mockResolvedValueOnce({
      rows: [
        { version: 2, community: 0, name_fr: 'Médias indépendants et luttes sociales', name_en: 'Independent media and social struggles', short_fr: 'Médias indépendants', short_en: 'Independent media', hue: 9 },
        { version: 2, community: 16, name_fr: 'Sport', name_en: 'Sports', short_fr: null, short_en: null, hue: 17 },
      ],
    })
    mockQueryGraph.mockResolvedValueOnce({ rows: [] })
    expect(await pgGraphMapRepository.communityCatalog()).toEqual({
      version: 2,
      communities: [
        {
          id: 0,
          name: { fr: 'Médias indépendants', en: 'Independent media' },
          description: { fr: 'Médias indépendants et luttes sociales', en: 'Independent media and social struggles' },
          hue: 9,
        },
        { id: 16, name: { fr: 'Sport', en: 'Sports' }, description: null, hue: 17 },
      ],
      subCommunities: [],
      hidden: [],
    })
    // Lus par to_jsonb : la requête marche avant 083 (colonnes absentes → null → noms longs).
    expect(String(mockQueryGraph.mock.calls[0][0])).toContain("to_jsonb(c) ->> 'short_fr'")
  })

  it('159 : une communauté masquée sort du catalogue, ses sous-communautés aussi, son numéro va dans hidden', async () => {
    mockQueryGraph.mockResolvedValueOnce({
      rows: [
        { version: 2, community: 0, name_fr: 'Écologie', name_en: 'Ecology', short_fr: null, short_en: null, hue: 1, hidden: false },
        { version: 2, community: 13, name_fr: 'Contenus adultes', name_en: 'Adult content', short_fr: 'Adultes', short_en: 'Adult', hue: 5, hidden: true },
      ],
    })
    mockQueryGraph.mockResolvedValueOnce({
      rows: [
        { key: '0.1', community: 0, name_fr: 'Climat', name_en: 'Climate' },
        { key: '13.0', community: 13, name_fr: 'Contenus adultes', name_en: 'Adult content' },
      ],
    })
    const catalog = await pgGraphMapRepository.communityCatalog()
    expect(catalog!.communities.map((c) => c.id)).toEqual([0])
    expect(catalog!.subCommunities!.map((s) => s.key)).toEqual(['0.1'])
    expect(catalog!.hidden).toEqual([13])
    // Lue par to_jsonb : une base sans 159 ne masque rien (et la requête marche).
    expect(String(mockQueryGraph.mock.calls[0][0])).toContain("COALESCE((to_jsonb(c) ->> 'hidden')::boolean, false)")
  })
})

describe('C5 : les noms des sous-communautés dans le catalogue (081)', () => {
  const COMMUNITY_ROW = { version: 2, community: 1, name_fr: 'Recherche, université et éducation', name_en: 'Research, academia and education', short_fr: 'Recherche', short_en: 'Research', hue: 7 }

  it('rangés par communauté puis par numéro (1.10 après 1.9) ; une ligne illisible écartée', async () => {
    mockQueryGraph.mockResolvedValueOnce({ rows: [COMMUNITY_ROW] })
    mockQueryGraph.mockResolvedValueOnce({
      rows: [
        { key: '1.10', community: 1, name_fr: 'Neurosciences', name_en: 'Neuroscience' },
        { key: '1.9', community: 1, name_fr: 'Physique et chimie', name_en: 'Physics and chemistry' },
        { key: 'x', community: 1, name_fr: 'Illisible', name_en: 'Unreadable' },
        { key: '1.2', community: 1, name_fr: null, name_en: 'Schools' },
      ],
    })
    const catalog = await pgGraphMapRepository.communityCatalog()
    expect(catalog!.subCommunities).toEqual([
      { key: '1.9', community: 1, name: { fr: 'Physique et chimie', en: 'Physics and chemistry' } },
      { key: '1.10', community: 1, name: { fr: 'Neurosciences', en: 'Neuroscience' } },
    ])
    const sql = String(mockQueryGraph.mock.calls[1][0])
    expect(sql).toContain('graph.sub_communities')
    expect(sql).toContain('v.is_current')
  })

  it('sans 081 (42P01) : aucun nom, le catalogue des communautés reste', async () => {
    mockQueryGraph.mockResolvedValueOnce({ rows: [COMMUNITY_ROW] })
    mockQueryGraph.mockRejectedValueOnce(Object.assign(new Error('relation "graph.sub_communities" does not exist'), { code: '42P01' }))
    const catalog = await pgGraphMapRepository.communityCatalog()
    expect(catalog!.communities.map((c) => c.id)).toEqual([1])
    expect(catalog!.subCommunities).toEqual([])
  })
})

describe('service : cache Redis par version', () => {
  it('premier appel : la base, puis gardé sous la clé de SA version', async () => {
    await graphMapService.communities()
    expect(mockClientQuery).toHaveBeenCalled()
    expect(redisStore.has('graph:map:communities:3:r3')).toBe(true)
    expect(redisStore.has('graph:map:current_version')).toBe(true)

    mockClientQuery.mockClear()
    mockQueryGraph.mockClear()
    const again = await graphMapService.communities()
    expect(mockClientQuery).not.toHaveBeenCalled()
    expect(mockQueryGraph).not.toHaveBeenCalled()
    expect(again?.communities).toHaveLength(2)
  })

  it('159 : sans les communautés masquées (après Redis) ; allCommunities les garde', async () => {
    mockHidden.mockResolvedValue(new Set([11]))
    expect((await graphMapService.communities())?.communities.map((c) => c.id)).toEqual([0])
    expect((await graphMapService.allCommunities())?.communities.map((c) => c.id)).toEqual([0, 11])
    // Redis garde la réponse entière : le masquage se lit à chaque appel.
    expect(JSON.parse(redisStore.get('graph:map:communities:3:r3')!).communities).toHaveLength(2)
    expect((await call('v=3&r=3')).data.communities.map((c: { id: number }) => c.id)).toEqual([0])
  })

  it('une nouvelle version : une autre clé, l’ancienne réponse n’est pas servie', async () => {
    await graphMapService.communities()
    redisStore.delete('graph:map:current_version')
    mockQueryGraph.mockResolvedValue({ rows: [{ id: 4, calculated_at: VERSION_ROW.calculated_at }] })
    mockClientQuery.mockImplementation(async (text: string) =>
      text.startsWith('SET LOCAL') ? { rows: [] } : { rows: [{ ...COMMUNITY_ROWS[0], id: 4 }] },
    )
    const response = await graphMapService.communities()
    expect(response?.version.id).toBe(4)
    expect(redisStore.has('graph:map:communities:4:r3')).toBe(true)
  })

  it('GROUP BY au-delà du plafond (57014) : 503', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
    })
    await expect(graphMapService.communities()).rejects.toMatchObject({ status: 503, code: 'ERR_SRV_UNAVAILABLE' })
  })

  it('version illisible (071 pas appliquée) : null, jamais d’exception', async () => {
    mockQueryGraph.mockRejectedValue(Object.assign(new Error('relation does not exist'), { code: '42703' }))
    expect(await graphMapService.currentVersion()).toBeNull()
  })
})

describe('route GET /api/graph/v3/communities', () => {
  it('200 : la réponse du service, en cache public long (la version est dans l’URL)', async () => {
    const reply = await call('v=3')
    expect(reply.data.version).toEqual({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
    expect(reply.data.communities).toHaveLength(2)
    expect(reply.headers?.['Cache-Control']).toBe('public, max-age=3600, s-maxage=604800')
  })

  it('la révision du centre dans l’URL (r=3) ; sans elle, une page d’avant le changement est servie', async () => {
    expect((await call('v=3&r=3')).data.communities).toHaveLength(2)
    expect((await call('v=3')).data.communities).toHaveLength(2)
  })

  it('400 : version absente, pas un entier, autre révision, ou paramètre inconnu', async () => {
    for (const query of ['', 'v=abc', 'v=0', 'v=3&x=1', 'v=1e3', 'v=-1', 'v=3&r=2', 'v=3&r=4']) {
      const reply = await call(query)
      expect(reply.status).toBe(400)
      expect(reply.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('une page restée sur une ancienne version reçoit la version en cours, qui dit son numéro, jamais gardée', async () => {
    const reply = await call('v=1')
    expect(reply.data.version.id).toBe(3)
    expect(reply.headers?.['Cache-Control']).toBe('no-store')
  })

  it('un numéro de version pas encore attribué : no-store (nginx ne garde pas le graphe en cours sous son URL)', async () => {
    const reply = await call('v=4&r=3')
    expect(reply.data.version.id).toBe(3)
    expect(reply.headers?.['Cache-Control']).toBe('no-store')
    expect((await call('v=3&r=3')).headers?.['Cache-Control']).toBe('public, max-age=3600, s-maxage=604800')
  })

  it('un 400 n’est jamais gardé par un cache partagé', async () => {
    expect((await call('v=abc')).headers?.['Cache-Control']).toBe('private, no-store')
  })

  it('503 jamais gardé (private, no-store) : aucune version en cours, ou plafond dépassé', async () => {
    mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows: [] }))
    const none = await call('v=3')
    expect(none.status).toBe(503)
    expect(none.data.code).toBe('ERR_SRV_UNAVAILABLE')
    expect(none.headers).toEqual({ 'Cache-Control': 'private, no-store' })

    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('timeout'), { code: '57014' })
    })
    const slow = await call('v=3')
    expect(slow.status).toBe(503)
  })

  it('500 sans détail technique pour une erreur imprévue', async () => {
    mockClientQuery.mockImplementation(async () => {
      throw new Error('secret SQL detail')
    })
    const reply = await call('v=3')
    expect(reply.status).toBe(500)
    expect(reply.data.code).toBe('ERR_SRV_INTERNAL')
    expect(JSON.stringify(reply.data)).not.toContain('secret SQL detail')
  })
})
