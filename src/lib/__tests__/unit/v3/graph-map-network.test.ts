import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Carte v3, C2 — les routes de l'échelle Réseau : fond, tuiles (publiques), noms et ma position
 * (authentifiées, no-store). Base, Redis et logger mockés : aucune base n'est touchée. Ce qui est
 * vérifié d'abord : aucune réponse publique ne porte un id ou un nom, aucune réponse personnelle
 * ne va dans un cache HTTP.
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
  },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
// L'empreinte des jobs de la personne (185 : dans la clé de ma position).
const mockFingerprint = vi.fn(async (_userId: string) => 'fp1')
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: (userId: string) => mockFingerprint(userId) },
}))
// Le middleware (auth, limite de débit, filtres d'URL) est testé ailleurs : ici, le handler seul.
vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: unknown) => handler,
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))

const base = await import('@/app/api/graph/v3/map/base/route')
const tiles = await import('@/app/api/graph/v3/map/tiles/route')
const names = await import('@/app/api/graph/v3/map/names/route')
const me = await import('@/app/api/graph/v3/map/me/route')
const { graphMapService } = await import('@/lib/services/graphMapService')
const { pgGraphMapRepository, MAP_RELATIONS_LIMIT } = await import('@/lib/repositories/graph/pg-graph-map-repository')

type Reply = { data: any; status?: number; headers?: Record<string, string> }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const SESSION = { user: { id: '11111111-1111-1111-1111-111111111111' } }
const callPublic = async (route: { GET: any }, query: string) => (await route.GET(request(query))) as Reply
const callAuth = async (route: { GET: any }, query: string, session: any = SESSION) =>
  (await route.GET(request(query), {}, session)) as Reply

const VERSION_ROW = { id: 3, calculated_at: new Date('2025-11-02T23:00:00Z') }
const NODE_ROWS = [
  { ...VERSION_ROW, x: 0.1234567891, y: '0.5', community: 2, degree: 4.567 },
  { ...VERSION_ROW, x: 0.2, y: 0.3, community: '11', degree: null },
  { ...VERSION_ROW, x: null, y: 0.3, community: 1, degree: 1 },
]
const NAME_ROWS = [
  { ...VERSION_ROW, person_key: 'i:22222222-2222-2222-2222-222222222222', name: ' CNRS ', x: 0.4, y: 0.6, community: 3 },
  { ...VERSION_ROW, person_key: 'x:12345', name: 'Le Monde', x: 0.41, y: 0.61, community: 0 },
  { ...VERSION_ROW, person_key: 'b:did:plc:zzz', name: 'Pas une clé de carte', x: 0.1, y: 0.1, community: 0 },
  { ...VERSION_ROW, person_key: 'x:99', name: '', x: 0.1, y: 0.1, community: 0 },
]
const ME_ROWS = [
  { ...VERSION_ROW, kind: 'node', x: 0.5, y: 0.5, community: 4, found: null },
  { ...VERSION_ROW, kind: 'relation', x: 0.51, y: 0.49, community: 4, found: true },
  { ...VERSION_ROW, kind: 'relation', x: 0.7, y: 0.2, community: 1, found: false },
]

let rows: any[] = NODE_ROWS
// Ma place (185, network.member_place), lue pour la sous-communauté de « Vous ».
let placeRows: any[] = [{ source: 'node', community: 4, sub_community: '4.2' }]
beforeEach(() => {
  redisStore.clear()
  mockQueryGraph.mockReset()
  mockClientQuery.mockReset()
  mockFingerprint.mockReset()
  mockFingerprint.mockResolvedValue('fp1')
  mockQueryGraph.mockResolvedValue({ rows: [VERSION_ROW] })
  rows = NODE_ROWS
  placeRows = [{ source: 'node', community: 4, sub_community: '4.2' }]
  mockClientQuery.mockImplementation(async (text: string) =>
    text.startsWith('SET LOCAL') ? { rows: [] } : String(text).includes('network.member_place') ? { rows: placeRows } : { rows })
})

const lastSql = () => String(mockClientQuery.mock.calls.at(-1)?.[0])

describe('fond et tuiles : publics, quatre nombres par nœud', () => {
  it('le fond : graph_current, plus gros degrés, version dans la même requête, 10 s', async () => {
    const reply = await callPublic(base, 'v=3')
    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 10000')
    const sql = lastSql()
    expect(sql).toContain('FROM graph.graph_current')
    expect(sql).toContain('graph.versions WHERE is_current')
    expect(sql).toMatch(/ORDER BY g\.degree DESC NULLS LAST/)
    expect(sql).toContain('LIMIT 8000')
    expect(reply.data.version.id).toBe(3)
    // x arrondi à 1e-6, degré absent → 0, ligne sans x sautée
    expect(reply.data.nodes).toEqual([0.123457, 0.5, 2, 4.57, 0.2, 0.3, 11, 0])
    expect(reply.headers?.['Cache-Control']).toBe('public, max-age=3600, s-maxage=604800')
  })

  it('vie privée : ni id ni label dans le SQL, rien d’autre que des nombres dans la réponse', async () => {
    const replyBase = await callPublic(base, 'v=3')
    const replyTile = await callPublic(tiles, 'v=3&z=4&tx=3&ty=7')
    for (const call of mockClientQuery.mock.calls) {
      const sql = String(call[0])
      expect(sql).not.toMatch(/\bg\.id\b|\blabel\b|graph_label|twitter_id|coord_hash/)
      if (sql.includes('graph_current')) expect(sql).toContain('SELECT g.x, g.y, g.community, g.degree')
    }
    for (const reply of [replyBase, replyTile]) {
      expect(reply.data.nodes.every((n: unknown) => typeof n === 'number')).toBe(true)
      expect(JSON.stringify(reply.data)).not.toMatch(/label|name|twitter|"id":(?!3)/)
    }
  })

  it('une tuile : la fenêtre en coordonnées du graphe, sans Redis', async () => {
    const reply = await callPublic(tiles, 'v=3&z=4&tx=3&ty=7')
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([3 / 16, 4 / 16, 7 / 16, 8 / 16])
    expect(lastSql()).toMatch(/g\.x >= \$1 AND g\.x < \$2 AND g\.y >= \$3 AND g\.y < \$4/)
    expect(reply.data).toMatchObject({ z: 4, tx: 3, ty: 7, version: { id: 3 } })
    expect([...redisStore.keys()].some((k) => k.includes('tile'))).toBe(false)
  })

  it('159 (05/12) : les comptes d’une communauté masquée ne sont plus des points — filtre en base, avant la coupe', async () => {
    for (const reply of [await callPublic(base, 'v=3&r=1'), await callPublic(tiles, 'v=3&z=4&tx=3&ty=7&r=1')]) {
      expect(reply.status).toBeUndefined()
      const sql = lastSql()
      expect(sql).toContain("(to_jsonb(c) ->> 'hidden')::boolean IS TRUE")
      expect(sql).toContain('JOIN v ON c.nodes_table = v.nodes_table')
      // dans la sous-requête, avant ORDER BY … LIMIT : la place libérée va aux degrés suivants
      expect(sql.indexOf('g.community <> ALL (h.ids)')).toBeGreaterThan(-1)
      expect(sql.indexOf('g.community <> ALL (h.ids)')).toBeLessThan(sql.indexOf('LIMIT'))
    }
  })

  it('`r` (MAP_NODES_REVISION) : facultatif ; une autre révision → 400', async () => {
    expect((await callPublic(base, 'v=3')).status).toBeUndefined()
    expect((await callPublic(base, 'v=3&r=2')).status).toBe(400)
    expect((await callPublic(tiles, 'v=3&z=3&tx=0&ty=0&r=0')).status).toBe(400)
  })

  it('400 : niveau ou tuile hors bornes, paramètre manquant ou inconnu', async () => {
    for (const query of ['v=3&z=1&tx=0&ty=0', 'v=3&z=9&tx=0&ty=0', 'v=3&z=2&tx=4&ty=0', 'v=3&z=3&tx=8&ty=0', 'v=3&z=3&tx=0',
      'v=3&z=3&tx=0&ty=0&limit=20000', 'v=3&z=3&tx=-1&ty=0', 'z=3&tx=0&ty=0']) {
      const reply = await callPublic(tiles, query)
      expect(reply.status).toBe(400)
      expect(reply.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect((await callPublic(base, 'v=3&limit=1')).status).toBe(400)
  })

  it('relief (18/12) : tuiles dès le niveau 2 (quatre tuiles), toujours sans id', async () => {
    const reply = await callPublic(tiles, 'v=3&z=2&tx=3&ty=1')
    expect(reply.status).toBeUndefined()
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([3 / 4, 4 / 4, 1 / 4, 2 / 4])
    expect(reply.data).toMatchObject({ z: 2, tx: 3, ty: 1 })
    expect(lastSql()).not.toMatch(/\bg\.id\b|node_degrees_bm/)
  })

  it('relief (18/12) : `deg=bm` lit le degré Bluesky + Mastodon (199) à côté, la coupe reste sur le degré Twitter', async () => {
    const PUBLIC = 'public, max-age=3600, s-maxage=604800'
    for (const reply of [await callPublic(base, 'v=3&deg=bm'), await callPublic(tiles, 'v=3&z=2&tx=0&ty=0&deg=bm')]) {
      const sql = lastSql()
      expect(sql).toContain('LEFT JOIN graph.node_degrees_bm d ON d.nodes_table = v.nodes_table AND d.id = n.id')
      expect(sql).toContain('COALESCE(d.degree, 0) AS degree')
      expect(sql).toMatch(/ORDER BY g\.degree DESC NULLS LAST/)
      expect(reply.data.degree).toBe('bm')
      expect(reply.headers?.['Cache-Control']).toBe(PUBLIC)
      // l'id sert à la jointure, il ne sort pas
      expect(reply.data.nodes.every((n: unknown) => typeof n === 'number')).toBe(true)
      expect(JSON.stringify(reply.data)).not.toMatch(/label|name|twitter|"id":(?!3)/)
    }
    // Redis : une clé à part, le fond Twitter n'est pas servi à la place
    expect([...redisStore.keys()].filter((k) => k.startsWith('graph:map:base:'))).toEqual(['graph:map:base:3:r1:bm'])
    expect((await callPublic(base, 'v=3')).data.degree).toBeUndefined()
    expect(lastSql()).not.toContain('node_degrees_bm')
  })

  it('relief (18/12) : 199 pas appliquée → le degré Twitter, en no-store, rien en Redis sous la clé bm', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      if (text.includes('node_degrees_bm')) throw Object.assign(new Error('relation does not exist'), { code: '42P01' })
      return { rows }
    })
    for (const reply of [await callPublic(base, 'v=3&deg=bm'), await callPublic(tiles, 'v=3&z=3&tx=0&ty=0&deg=bm')]) {
      expect(reply.status).toBeUndefined()
      expect(reply.data.degree).toBeUndefined()
      expect(reply.data.nodes).toEqual([0.123457, 0.5, 2, 4.57, 0.2, 0.3, 11, 0])
      expect(reply.headers?.['Cache-Control']).toBe('no-store')
    }
    expect([...redisStore.keys()].some((k) => k.endsWith(':bm'))).toBe(false)
  })

  it('relief (18/12) : `deg` ne connaît que `bm`', async () => {
    for (const query of ['v=3&deg=twitter', 'v=3&deg=', 'v=3&deg=BM']) {
      expect((await callPublic(base, query)).status).toBe(400)
    }
  })

  it('`v` d’une autre version : la version en cours, en no-store ; `v` en cours : cache public long', async () => {
    const PUBLIC = 'public, max-age=3600, s-maxage=604800'
    expect((await callPublic(base, 'v=3')).headers?.['Cache-Control']).toBe(PUBLIC)
    expect((await callPublic(tiles, 'v=3&z=3&tx=0&ty=0')).headers?.['Cache-Control']).toBe(PUBLIC)
    for (const reply of [await callPublic(base, 'v=4'), await callPublic(tiles, 'v=2&z=3&tx=0&ty=0')]) {
      expect(reply.data.version.id).toBe(3)
      expect(reply.headers?.['Cache-Control']).toBe('no-store')
    }
  })

  it('le fond est gardé dans Redis sous la clé de sa version', async () => {
    await graphMapService.base()
    expect(redisStore.has('graph:map:base:3:r1')).toBe(true)
    mockClientQuery.mockClear()
    await graphMapService.base()
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('au-delà du plafond (57014) : 503 ; aucune version : 503', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('canceling statement'), { code: '57014' })
    })
    expect((await callPublic(tiles, 'v=3&z=3&tx=0&ty=0')).status).toBe(503)
    rows = []
    mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows }))
    expect((await callPublic(base, 'v=3')).status).toBe(503)
  })
})

describe('noms : authentifiée, no-store, 5 minutes dans Redis', () => {
  beforeEach(() => {
    rows = NAME_ROWS
  })

  it('401 sans session ; no-store ; seulement des clés de carte de profil', async () => {
    expect((await callAuth(names, 'v=3', null)).status).toBe(401)
    const reply = await callAuth(names, 'v=3')
    expect(reply.headers?.['Cache-Control']).toBe('private, no-store')
    expect(reply.data.names).toEqual([
      { key: 'i:22222222-2222-2222-2222-222222222222', name: 'CNRS', x: 0.4, y: 0.6, community: 3 },
      { key: 'x:12345', name: 'Le Monde', x: 0.41, y: 0.61, community: 0 },
    ])
    expect(lastSql()).toContain('network.map_names($1::integer)')
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([4000])
  })

  it('Redis : une clé par version, 5 minutes', async () => {
    const redis = (await import('@/lib/redis')).redis as any
    await graphMapService.names()
    expect(redis.set).toHaveBeenCalledWith('graph:map:names:3', expect.any(String), 300)
  })
})

describe('ma position et mes relations : authentifiée, no-store, Redis par personne', () => {
  beforeEach(() => {
    rows = ME_ROWS
  })

  it('mon nœud, mes relations à plat (found 1 / 0), ni id ni nom', async () => {
    const reply = await callAuth(me, 'v=3')
    expect(reply.headers?.['Cache-Control']).toBe('private, no-store')
    expect(reply.data.position).toEqual({ x: 0.5, y: 0.5, community: 4, source: 'node' })
    expect(reply.data.relations).toEqual([0.51, 0.49, 4, 1, 0.7, 0.2, 1, 0])
    expect(reply.data.truncated).toBe(false)
    const call = mockClientQuery.mock.calls.find((c) => String(c[0]).includes('network.map_me($1::uuid, $2::integer)'))
    expect(call?.[1]).toEqual([SESSION.user.id, MAP_RELATIONS_LIMIT + 1])
  })

  it('la médiane quand je n’ai pas de nœud ; aucune position : null', async () => {
    rows = [{ ...VERSION_ROW, kind: 'median', x: '0.3', y: '0.4', community: null, found: null }]
    expect((await pgGraphMapRepository.me('u'))!.position).toEqual({ x: 0.3, y: 0.4, community: null, source: 'median' })
    rows = [{ ...VERSION_ROW, kind: null, x: null, y: null, community: null, found: null }]
    expect(await pgGraphMapRepository.me('u')).toMatchObject({ position: null, relations: [] })
  })

  it('coupée au plafond : truncated', async () => {
    rows = Array.from({ length: MAP_RELATIONS_LIMIT + 1 }, () => ({ ...VERSION_ROW, kind: 'relation', x: 0.1, y: 0.1, community: 1, found: false }))
    const response = await pgGraphMapRepository.me('u')
    expect(response!.relations.length).toBe(MAP_RELATIONS_LIMIT * 4)
    expect(response!.truncated).toBe(true)
  })

  it('Redis : la clé porte la version, la règle (r3, 185), la personne ET l’empreinte de ses jobs, 30 minutes', async () => {
    const redis = (await import('@/lib/redis')).redis as any
    await callAuth(me, 'v=3')
    expect(redis.set).toHaveBeenCalledWith(`graph:map:me:3:r3:${SESSION.user.id}:fp1`, expect.any(String), 1800)
    expect(redisStore.has(`graph:map:me:3:r3:${SESSION.user.id}:fp1`)).toBe(true)
    await callAuth(me, 'v=3', { user: { id: 'autre' } })
    expect(redisStore.has('graph:map:me:3:r3:autre:fp1')).toBe(true)
  })

  it('une synchro ou un import qui finit change l’empreinte : la position est relue', async () => {
    await callAuth(me, 'v=3')
    const reads = () => mockClientQuery.mock.calls.filter((c) => String(c[0]).includes('network.map_me')).length
    expect(reads()).toBe(1)
    await callAuth(me, 'v=3')
    expect(reads()).toBe(1)
    mockFingerprint.mockResolvedValue('fp2')
    await callAuth(me, 'v=3')
    expect(reads()).toBe(2)
  })

  it('empreinte illisible : ni lecture ni écriture dans Redis, la position est lue', async () => {
    const redis = (await import('@/lib/redis')).redis as any
    mockFingerprint.mockRejectedValue(new Error('jobs down'))
    const reply = await callAuth(me, 'v=3')
    expect(reply.data.position).toEqual({ x: 0.5, y: 0.5, community: 4, source: 'node' })
    expect([...redisStore.keys()].some((k) => k.startsWith('graph:map:me:'))).toBe(false)
    expect(redis.set).not.toHaveBeenCalledWith(expect.stringMatching(/^graph:map:me:/), expect.anything(), expect.anything())
  })

  it('la sous-communauté de mon nœud (04/12, 185 : lue dans member_place) : avec source node seulement, jamais dans Redis', async () => {
    const reply = await callAuth(me, 'v=3')
    expect(reply.data.sub).toBe('4.2')
    expect(redisStore.get(`graph:map:me:3:r3:${SESSION.user.id}:fp1`)).not.toContain('4.2')
    // Relue depuis Redis : toujours là.
    expect((await callAuth(me, 'v=3')).data.sub).toBe('4.2')
    // La personne morale dont j'ai lié le compte : son nœud, sa sous-communauté.
    placeRows = [{ source: 'public_account', community: 4, sub_community: '4.7' }]
    expect((await callAuth(me, 'v=3')).data.sub).toBe('4.7')
    // Une autre communauté que celle de « Vous » : rien.
    placeRows = [{ source: 'node', community: 1, sub_community: '1.0' }]
    expect((await callAuth(me, 'v=3')).data.sub).toBeNull()
    // Une place d'après mes abonnements : rien, même si la base en donnait une.
    placeRows = [{ source: 'median', community: 4, sub_community: '4.2' }]
    expect((await callAuth(me, 'v=3')).data.sub).toBeNull()
  })

  it('posé d’après mes abonnements (median) : pas de sous-communauté', async () => {
    rows = [{ ...VERSION_ROW, kind: 'median', x: '0.3', y: '0.4', community: 4, found: null }]
    expect((await callAuth(me, 'v=3')).data.sub).toBeUndefined()
    expect(mockClientQuery.mock.calls.some((c) => String(c[0]).includes('network.member_place'))).toBe(false)
  })

  it('401 sans session, 400 sans version', async () => {
    expect((await callAuth(me, 'v=3', {})).status).toBe(401)
    expect((await callAuth(me, '')).status).toBe(400)
  })
})
