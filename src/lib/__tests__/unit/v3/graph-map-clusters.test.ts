import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/graph/v3/map/clusters (carte v3, C5) — la route, le service (cache Redis par version) et
 * ce que le repository envoie à la base. Base, Redis et logger mockés : aucune base n'est touchée.
 */

const mockQueryGraph = vi.fn()
const mockClientQuery = vi.fn()
vi.mock('@/lib/database', () => ({
  queryGraph: mockQueryGraph,
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
const redisStore = new Map<string, string>()
vi.mock('@/lib/redis', () => ({
  redis: {
    get: vi.fn(async (key: string) => redisStore.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      redisStore.set(key, value)
      return true
    }),
    setNxEx: vi.fn(async (key: string, value: string) => {
      if (redisStore.has(key)) return false
      redisStore.set(key, value)
      return true
    }),
    del: vi.fn(async (key: string) => redisStore.delete(key)),
  },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: unknown) => handler,
}))

const { GET } = await import('@/app/api/graph/v3/map/clusters/route')
const { pgGraphMapRepository } = await import('@/lib/repositories/graph/pg-graph-map-repository')
const { RATE_LIMIT_CONFIGS } = await import('@/lib/validation/rate-limit')
const { MAP_CLUSTERS_REVISION } = await import('@/lib/types/graphMap')
const Q = `v=4&r=${MAP_CLUSTERS_REVISION}`

type Reply = { data: any; status?: number; headers?: Record<string, string> }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const call = async (query: string) => (await GET(request(query))) as unknown as Reply

const VERSION_ROW = { id: 4, calculated_at: new Date('2026-07-22T00:00:00Z') }
const NO_DISC = { disc_cx: null, disc_cy: null, disc_r: null }
// Sans disque en base (085 pas appliquée) : tout est estimé.
const CLUSTER_ROWS = [
  { key: '1.10', community: '1', size: '900', cx: 0.5, cy: 0.4, median: 0.006, noise: '12', ...NO_DISC },
  { key: '1.2', community: 1, size: 400, cx: '0.52', cy: '0.41', median: '0.004', noise: null, ...NO_DISC },
  { key: '0.0', community: 0, size: 3600, cx: 0.2, cy: 0.8, median: 0.012, noise: 400, ...NO_DISC },
  { key: 'bruit', community: 0, size: 5, cx: 0.1, cy: 0.1, median: 0.01, noise: 0, ...NO_DISC },
]
let clusterRows: Record<string, unknown>[] = CLUSTER_ROWS
function reply(text: string) {
  if (text.startsWith('SET LOCAL')) return { rows: [] }
  if (text.includes('to_regclass')) return { rows: [{ ok: true }] }
  if (text.includes('FROM graph.versions WHERE is_current')) return { rows: [VERSION_ROW] }
  if (text.includes('percentile_cont')) return { rows: clusterRows }
  return { rows: [] }
}

beforeEach(() => {
  clusterRows = CLUSTER_ROWS
  redisStore.clear()
  mockQueryGraph.mockReset()
  mockClientQuery.mockReset()
  mockQueryGraph.mockResolvedValue({ rows: [VERSION_ROW] })
  mockClientQuery.mockImplementation(async (text: string) => reply(text))
})

describe('repository : les sous-communautés de la version en cours', () => {
  it('rayons ∝ √taille, rangées par clé, une clé illisible écartée', async () => {
    const response = await pgGraphMapRepository.clusters()
    expect(response!.version).toEqual({ id: 4, calculatedAt: '2026-07-22T00:00:00.000Z' })
    expect(response!.clusters.map((c) => c.key)).toEqual(['0.0', '1.2', '1.10'])
    expect(response!.estimated).toBe(3)
    const byKey = new Map(response!.clusters.map((c) => [c.key, c]))
    expect(byKey.get('0.0')!.r / byKey.get('1.2')!.r).toBeCloseTo(3, 4)
    expect(byKey.get('1.10')).toMatchObject({ community: 1, size: 900, noise: 12, cx: 0.5, cy: 0.4 })
    expect(byKey.get('1.2')!.noise).toBe(0)
  })

  it('vie privée : des agrégats sur graph.graph_current, ni id ni label', async () => {
    await pgGraphMapRepository.clusters()
    const sqls = mockClientQuery.mock.calls.map((call) => String(call[0]))
    // Les requêtes qui lisent les nœuds (la version, elle, a son propre `id`).
    for (const sql of sqls.filter((text) => text.includes('graph_current'))) {
      expect(sql).not.toMatch(/\blabel\b|graph_label|twitter_id|\bid\b,|g\.id/)
      expect(sql).not.toMatch(/graph_nodes_\d/)
    }
    expect(sqls.some((sql) => /FROM graph\.graph_current[\s\S]*GROUP BY sub_community/.test(sql))).toBe(true)
    expect(sqls.some((sql) => /sub_host/.test(sql))).toBe(true)
    const response = await pgGraphMapRepository.clusters()
    for (const c of response!.clusters) expect(Object.keys(c).sort()).toEqual(['community', 'cx', 'cy', 'key', 'noise', 'r', 'size'])
  })

  it('une version sans la colonne sub_community (le 03/11, 42703) : aucune sous-communauté', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.includes('percentile_cont')) throw Object.assign(new Error('column "sub_community" does not exist'), { code: '42703' })
      return reply(text)
    })
    expect(await pgGraphMapRepository.clusters()).toEqual({
      version: { id: 4, calculatedAt: '2026-07-22T00:00:00.000Z' },
      clusters: [],
      estimated: 0,
    })
  })

  it('le disque du calcul (085) quand il est en base ; sinon estimé, et compté', async () => {
    clusterRows = [
      { ...CLUSTER_ROWS[0], disc_cx: 0.61, disc_cy: '0.42', disc_r: '0.0123' },
      ...CLUSTER_ROWS.slice(1),
    ]
    const response = await pgGraphMapRepository.clusters()
    expect(response!.clusters.find((c) => c.key === '1.10')).toMatchObject({ cx: 0.61, cy: 0.42, r: 0.0123 })
    expect(response!.clusters.find((c) => c.key === '1.2')).toMatchObject({ cx: 0.52, cy: 0.41 })
    expect(response!.estimated).toBe(2)
    const sql = mockClientQuery.mock.calls.map((call) => String(call[0])).find((text) => text.includes('percentile_cont'))!
    expect(sql).toContain('graph.sub_communities')
    expect(sql).toContain("to_jsonb(sc) ->> 'r'")
  })

  it('sans 081 : aucune lecture des disques, tout estimé', async () => {
    mockClientQuery.mockImplementation(async (text: string) => (text.includes('to_regclass') ? { rows: [{ ok: false }] } : reply(text)))
    const response = await pgGraphMapRepository.clusters()
    expect(response!.estimated).toBe(3)
    const sql = mockClientQuery.mock.calls.map((call) => String(call[0])).find((text) => text.includes('percentile_cont'))!
    expect(sql).not.toContain('graph.sub_communities')
  })

  it('aucune version en cours : null', async () => {
    mockClientQuery.mockImplementation(async (text: string) => (text.includes('graph.versions') ? { rows: [] } : reply(text)))
    expect(await pgGraphMapRepository.clusters()).toBeNull()
  })
})

describe('GET /api/graph/v3/map/clusters', () => {
  it('tous les disques en base : 200, cache public long, gardé dans Redis sous sa version et sa révision', async () => {
    clusterRows = CLUSTER_ROWS.map((row, i) => ({ ...row, disc_cx: 0.1 * (i + 1), disc_cy: 0.2, disc_r: 0.01 }))
    const res = await call(Q)
    expect(res.status ?? 200).toBe(200)
    expect(res.headers?.['Cache-Control']).toBe('public, max-age=3600, s-maxage=604800')
    expect(res.data.clusters).toHaveLength(3)
    expect(res.data.estimated).toBe(0)
    expect(redisStore.has(`graph:map:clusters:4:r${MAP_CLUSTERS_REVISION}`)).toBe(true)
    mockClientQuery.mockClear()
    await call(Q)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('quelques disques estimés (des sous-communautés sans nom) : gardée comme les autres, Redis 24 h', async () => {
    const { redis } = await import('@/lib/redis')
    clusterRows = [CLUSTER_ROWS[0], ...CLUSTER_ROWS.slice(1).map((row, i) => ({ ...row, disc_cx: 0.1 * (i + 1), disc_cy: 0.2, disc_r: 0.01 }))]
    const res = await call(Q)
    expect(res.data.estimated).toBe(1)
    expect(res.headers?.['Cache-Control']).toBe('public, max-age=3600, s-maxage=604800')
    expect(redis.set).toHaveBeenLastCalledWith(`graph:map:clusters:4:r${MAP_CLUSTERS_REVISION}`, expect.any(String), 24 * 3600)
  })

  it('tous les disques estimés : cache de 5 minutes seulement (la réponse se corrige seule après 085)', async () => {
    const res = await call(Q)
    expect(res.data.estimated).toBe(3)
    expect(res.headers?.['Cache-Control']).toBe('public, max-age=300, s-maxage=300')
  })

  it('charge (14/12) : dix lectures à la fois, cache vide — UN calcul, tous servis ; durée selon les disques', async () => {
    const { redis } = await import('@/lib/redis')
    const replies = await Promise.all(Array.from({ length: 10 }, () => call(Q)))
    expect(replies.every((r) => (r.status ?? 200) === 200 && r.data.clusters.length === 3)).toBe(true)
    const computed = mockClientQuery.mock.calls.filter(([text]) => String(text).includes('percentile_cont'))
    expect(computed).toHaveLength(1)
    const key = `graph:map:clusters:4:r${MAP_CLUSTERS_REVISION}`
    expect(redis.set).toHaveBeenCalledWith(key, expect.any(String), 300)
    expect(redisStore.has(`${key}:lock`)).toBe(false)

    redisStore.clear()
    clusterRows = CLUSTER_ROWS.map((row, i) => ({ ...row, disc_cx: 0.1 * (i + 1), disc_cy: 0.2, disc_r: 0.01 }))
    await call(Q)
    expect(redis.set).toHaveBeenCalledWith(key, expect.any(String), 24 * 3600)
  })

  it('`v` d’une autre version : la version en cours, en no-store (disques du calcul ou estimés)', async () => {
    const other = `v=5&r=${MAP_CLUSTERS_REVISION}`
    expect((await call(other)).headers?.['Cache-Control']).toBe('no-store')
    clusterRows = CLUSTER_ROWS.map((row, i) => ({ ...row, disc_cx: 0.1 * (i + 1), disc_cy: 0.2, disc_r: 0.01 }))
    redisStore.clear()
    const res = await call(other)
    expect(res.data.version.id).toBe(4)
    expect(res.headers?.['Cache-Control']).toBe('no-store')
  })

  it('400 : version absente, illisible, paramètre en trop', async () => {
    for (const query of ['', 'v=abc', 'v=4', 'v=4&r=1', `${Q}&x=1`]) expect((await call(query)).status).toBe(400)
  })

  it('503 au-delà du plafond (57014) ; 503 sans version en cours', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.includes('percentile_cont')) throw Object.assign(new Error('canceling statement'), { code: '57014' })
      return reply(text)
    })
    expect((await call(Q)).status).toBe(503)
    mockQueryGraph.mockResolvedValue({ rows: [] })
    mockClientQuery.mockImplementation(async (text: string) => (text.includes('graph.versions') ? { rows: [] } : reply(text)))
    expect((await call(Q)).status).toBe(503)
  })

  it('une limite de débit explicite, par IP', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/clusters']).toMatchObject({ maxRequests: 120, identifier: 'ip' })
  })
})
