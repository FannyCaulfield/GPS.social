import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * Desktop DK5 — GET /api/graph/v3/map/relations (la carte de Relations en pourcentages) et
 * GET /api/graph/v3/map/relations/points (les points de la modale « Vos relations dans <nom> »).
 * Routes, services (mapRelationsService, followerCommunityStats) et repository de la carte réels ;
 * middleware, base, Redis, logger, catalogue, version et sous-communautés mockés (`TEST_SKIP_DB=1`).
 * Qui est un point et qui est « retrouvé » se décide dans la fonction SQL (122) : ses preuves sur
 * la vraie base sont en fin de migration et dans schema_db/explain/desktop_DK5_relations.explain.sql.
 */

const mockClientQuery = vi.fn()
const mockLogWarning = vi.fn()
const mockCommunityStats = vi.fn()
const mockSubStats = vi.fn()
const mockCatalog = vi.fn()
const mockVersion = vi.fn()
const mockClusters = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryNetwork: vi.fn(),
  queryPublic: vi.fn(),
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(async () => null), set: vi.fn(async () => true) } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/repositories/network/pg-matching-hash-repository', () => ({
  pgMatchingHashRepository: { getFollowerCommunityStats: mockCommunityStats, getFollowerSubCommunityStats: mockSubStats },
}))
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: vi.fn(async () => 'empreinte') },
}))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: {
  current: mockCatalog,
  // 159 : les numéros masqués, lus dans le catalogue simulé.
  hidden: async () => new Set<number>(((await mockCatalog()) as { hidden?: number[] } | null)?.hidden ?? []),
} }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockVersion, clusters: mockClusters } }))

const relationsRoute = await import('@/app/api/graph/v3/map/relations/route')
const pointsRoute = await import('@/app/api/graph/v3/map/relations/points/route')
const { subCommunityShare } = await import('@/lib/services/followerCommunityStats')

const SESSION = { user: { id: '11111111-1111-4111-8111-111111111111' } }
const VERSION = { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' }
const VERSION_ROW = { id: 7, calculated_at: new Date('2026-07-22T00:00:00Z') }
/** Le catalogue de la version 7 : communautés 0, 1 et 17. */
const CATALOG = { version: 7, communities: [0, 1, 17].map(id => ({ id, name: { fr: `C${id}`, en: `C${id}` }, hue: id })) }
/** Les sous-communautés de la version 7 (nommées ou non). */
const CLUSTERS = {
  version: VERSION,
  estimated: 0,
  clusters: [
    { key: '17.2', community: 17, size: 120, noise: 0, cx: 0.4, cy: 0.4, r: 0.01 },
    { key: '17.3', community: 17, size: 80, noise: 0, cx: 0.5, cy: 0.5, r: 0.01 },
    { key: '1.0', community: 1, size: 500, noise: 0, cx: 0.2, cy: 0.2, r: 0.02 },
  ],
}

const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as any
async function call(route: { GET: unknown }, params: Record<string, string>, session: any = SESSION) {
  // next/server est simulé (setup.ts) : NextResponse.json rend { data, status?, headers? }.
  const res = await (route.GET as any)(request(params), {}, session)
  return { status: (res.status ?? 200) as number, body: res.data, cache: (res.headers?.['Cache-Control'] ?? null) as string | null }
}

let rows: any[] = []
beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows }))
  mockCatalog.mockResolvedValue(CATALOG)
  mockVersion.mockResolvedValue(VERSION)
  mockClusters.mockResolvedValue(CLUSTERS)
  mockCommunityStats.mockResolvedValue({
    data: {
      communities: [
        { community: 17, count: 600, percentage: 60 },
        { community: 1, count: 399, percentage: 39.9 },
        { community: 0, count: 1, percentage: 0.1 },
      ],
      totalFollowersInGraph: 1000,
    },
    error: null,
  })
  mockSubStats.mockResolvedValue([
    { community: 17, sub: '17.2', count: 333 },
    { community: 1, sub: '1.0', count: 250 },
    { community: 17, sub: null, count: 267 },
    { community: 1, sub: null, count: 150 },
  ])
})

const lastSql = () => String(mockClientQuery.mock.calls.at(-1)?.[0])

describe('GET /api/graph/v3/map/relations (pourcentages)', () => {
  it('401 sans session, sans rien lire', async () => {
    expect((await call(relationsRoute, { v: '7' }, { user: null })).status).toBe(401)
    expect(mockCommunityStats).not.toHaveBeenCalled()
  })

  it('400 : version absente ou illisible, paramètre en trop', async () => {
    for (const params of [{}, { v: '0' }, { v: 'abc' }, { v: '7', community: '1' }] as Record<string, string>[]) {
      const res = await call(relationsRoute, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockCommunityStats).not.toHaveBeenCalled()
  })

  it('159 : une communauté masquée et ses sous-communautés ne sortent pas', async () => {
    mockCatalog.mockResolvedValue({ ...CATALOG, communities: CATALOG.communities.filter((c) => c.id !== 17), hidden: [17] })
    const res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(200)
    expect(res.body.communities.map((c: { community: number }) => c.community)).toEqual([1, 0])
    expect(res.body.subs.map((s: { key: string }) => s.key)).toEqual(['1.0'])
  })

  it('les parts des pastilles (046) et de la fiche d’une sous-communauté (084), private no-store', async () => {
    const res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body.version).toEqual(VERSION)
    expect(res.body.communities).toEqual([
      { community: 17, share: 60 },
      { community: 1, share: 39.9 },
      { community: 0, share: 0.1 },
    ])
    // Même dénominateur que la fiche : tous mes abonnés du graphe, bruit compris (1 000).
    expect(res.body.subs).toEqual([
      { key: '17.2', share: 33.3 },
      { key: '1.0', share: 25 },
    ])
    const stats = { subs: [{ sub: '17.2', count: 333 }, { sub: '1.0', count: 250 }], totalFollowersInGraph: 1000 }
    expect(res.body.subs.map((s: { key: string }) => subCommunityShare(stats, s.key))).toEqual([33.3, 25])
    expect(mockCommunityStats).toHaveBeenCalledWith(SESSION.user.id)
    expect(mockSubStats).toHaveBeenCalledWith(SESSION.user.id)
  })

  it('ni id ni nom dans la réponse', async () => {
    const res = await call(relationsRoute, { v: '7' })
    // `tab` (123) : la réponse dit son onglet, `followers` sans paramètre.
    expect(Object.keys(res.body).sort()).toEqual(['communities', 'subs', 'tab', 'version'])
    expect(res.body.tab).toBe('followers')
    expect(JSON.stringify(res.body)).not.toMatch(/name|label|twitter|identity|count/)
  })

  it('sans abonné dans le graphe : listes vides', async () => {
    mockCommunityStats.mockResolvedValue({ data: { communities: [], totalFollowersInGraph: 0 }, error: null })
    mockSubStats.mockResolvedValue([])
    const res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: VERSION, tab: 'followers', communities: [], subs: [] })
  })

  it('084 en échec : subs vide et un avertissement, les communautés sortent', async () => {
    mockSubStats.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    const res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(200)
    expect(res.body.communities).toHaveLength(3)
    expect(res.body.subs).toEqual([])
    expect(mockLogWarning).toHaveBeenCalledWith('Service', 'mapRelationsService.relations', expect.any(String), SESSION.user.id, expect.any(Object))
  })

  it('046 en échec : 503 ERR_SRV_UNAVAILABLE ; aucune version : 503', async () => {
    mockCommunityStats.mockResolvedValue({ data: null, error: new Error('boom') })
    let res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')

    mockCommunityStats.mockResolvedValue({ data: { communities: [], totalFollowersInGraph: 0 }, error: null })
    mockVersion.mockResolvedValue(null)
    res = await call(relationsRoute, { v: '7' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('la réponse porte la version EN COURS, quelle que soit celle demandée', async () => {
    expect((await call(relationsRoute, { v: '6' })).body.version.id).toBe(7)
  })

  it('une limite de débit explicite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/relations']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
  })
})

describe('GET /api/graph/v3/map/relations/points (les points de la modale)', () => {
  it('401 sans session, sans lire la base', async () => {
    expect((await call(pointsRoute, { v: '7', community: '17' }, { user: null })).status).toBe(401)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : paramètres mal formés, communauté hors catalogue, sous-communauté d’une autre communauté ou absente de la version — sans lire la base', async () => {
    const cases: Record<string, string>[] = [
      { community: '17' },
      { v: '7' },
      { v: '7', community: '' },
      { v: '7', community: 'abc' },
      { v: '7', community: '1e1' },
      { v: '7', community: '-1' },
      { v: '7', community: '1.5' },
      { v: '7', community: '5' },
      { v: '7', community: '17', sub: 'abc' },
      { v: '7', community: '17', sub: '17' },
      { v: '7', community: '17', sub: '1.0' },
      { v: '7', community: '1', sub: '17.2' },
      { v: '7', community: '17', sub: '17.9' },
      { v: '7', community: '17', x: '1' },
    ]
    for (const params of cases) {
      const res = await call(pointsRoute, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('tous mes abonnés de la communauté, à plat [x, y, f], 5 décimales, en 10 s au plus, private no-store', async () => {
    rows = [
      { ...VERSION_ROW, x: 0.1234567891, y: '0.5', is_found: true },
      { ...VERSION_ROW, x: 0.2, y: 0.300004, is_found: false },
      { ...VERSION_ROW, x: '0.9', y: 0.1, is_found: null },
    ]
    const res = await call(pointsRoute, { v: '7', community: '17' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({
      version: VERSION,
      tab: 'followers',
      community: 17,
      sub: null,
      total: 3,
      found: 1,
      points: [0.12346, 0.5, 1, 0.2, 0.3, 0, 0.9, 0.1, 0],
    })
    expect(mockClientQuery).toHaveBeenCalledWith(expect.stringContaining('statement_timeout = 10000'))
    expect(lastSql()).toContain('network.map_follower_points($1::uuid, $2::integer, $3::text)')
    expect(lastSql()).toContain('graph.versions WHERE is_current')
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([SESSION.user.id, 17, null])
    // Sans sous-communauté, la liste des sous-communautés n'est pas lue.
    expect(mockClusters).not.toHaveBeenCalled()
  })

  it('la communauté 0 est une communauté', async () => {
    rows = [{ ...VERSION_ROW, x: 0.1, y: 0.1, is_found: true }]
    const res = await call(pointsRoute, { v: '7', community: '0' })
    expect(res.status).toBe(200)
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([SESSION.user.id, 0, null])
  })

  it('une sous-communauté de la communauté, dans la version : `sub` passe au SQL et revient dans la réponse', async () => {
    rows = [{ ...VERSION_ROW, x: 0.4, y: 0.4, is_found: true }]
    const res = await call(pointsRoute, { v: '7', community: '17', sub: '17.3' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ community: 17, sub: '17.3', total: 1, found: 1, points: [0.4, 0.4, 1] })
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([SESSION.user.id, 17, '17.3'])
  })

  it('vie privée : ni id ni label dans le SQL, rien que des nombres dans `points`', async () => {
    rows = [
      { ...VERSION_ROW, x: 0.1, y: 0.2, is_found: true },
      { ...VERSION_ROW, x: 0.3, y: 0.4, is_found: false },
    ]
    const res = await call(pointsRoute, { v: '7', community: '17', sub: '17.2' })
    for (const [text] of mockClientQuery.mock.calls) {
      expect(String(text)).not.toMatch(/\bg\.id\b|\blabel\b|graph_label|twitter_id|identity|platform_account/)
    }
    expect(lastSql()).toContain('p.x, p.y, p.is_found')
    expect(res.body.points.every((n: unknown) => typeof n === 'number')).toBe(true)
    expect(res.body.points.length % 3).toBe(0)
    expect(Object.keys(res.body).sort()).toEqual(['community', 'found', 'points', 'sub', 'tab', 'total', 'version'])
    expect(JSON.stringify(res.body)).not.toMatch(/name|label|twitter|identity|"id":(?!7)/)
  })

  it('la modale suit l’onglet ouvert (10/11) : Vous suit lit 122, les autres onglets 129 ; un onglet inconnu → 400', async () => {
    rows = [{ ...VERSION_ROW, x: 0.1, y: 0.2, is_found: true }]
    const followers = await call(pointsRoute, { v: '7', community: '17' })
    expect(followers.body.tab).toBe('followers')
    expect(lastSql()).toContain('network.map_follower_points($1::uuid, $2::integer, $3::text)')
    for (const tab of ['following', 'mutual', 'to_follow']) {
      const res = await call(pointsRoute, { v: '7', community: '17', sub: '17.2', tab })
      expect(res.status, tab).toBe(200)
      expect(res.body).toMatchObject({ tab, community: 17, sub: '17.2', total: 1, found: 1 })
      expect(lastSql()).toContain('network.map_relation_bubble_points($1::uuid, $4::text, $2::integer, $3::text)')
      expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([SESSION.user.id, 17, '17.2', tab])
    }
    expect((await call(pointsRoute, { v: '7', community: '17', tab: 'recent' })).status).toBe(400)
  })

  it('aucun abonné dans la communauté : la ligne de la version seule → 0 point', async () => {
    rows = [{ ...VERSION_ROW, x: null, y: null, found: null }]
    const res = await call(pointsRoute, { v: '7', community: '17' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ total: 0, found: 0, points: [] })
  })

  it('aucune version en cours : 503', async () => {
    rows = []
    const res = await call(pointsRoute, { v: '7', community: '17' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('catalogue ou sous-communautés illisibles : 503, sans lire la base', async () => {
    mockCatalog.mockResolvedValue(null)
    let res = await call(pointsRoute, { v: '7', community: '17' })
    expect(res.status).toBe(503)
    mockCatalog.mockResolvedValue(CATALOG)
    mockClusters.mockRejectedValue(new Error('boom'))
    res = await call(pointsRoute, { v: '7', community: '17', sub: '17.2' })
    expect(res.status).toBe(503)
    mockClusters.mockResolvedValue(null)
    res = await call(pointsRoute, { v: '7', community: '17', sub: '17.2' })
    expect(res.status).toBe(503)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('plafond (57014), 122 absente (42883, avertissement), version sans sous-communautés (42703) : 503 ; une autre panne : 500', async () => {
    const failWith = (error: Error) =>
      mockClientQuery.mockImplementation(async (text: string) => {
        if (text.startsWith('SET LOCAL')) return { rows: [] }
        throw error
      })
    for (const code of ['57014', '42883', '42703']) {
      failWith(Object.assign(new Error(code), { code }))
      const res = await call(pointsRoute, { v: '7', community: '17', sub: '17.2' })
      expect(res.status, code).toBe(503)
      expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
    }
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.followerPoints',
      'network.map_follower_points missing (122 not applied)', SESSION.user.id, expect.any(Object))
    failWith(new Error('boom'))
    const res = await call(pointsRoute, { v: '7', community: '17' })
    expect(res.status).toBe(500)
    expect(res.body.code).toBe('ERR_SRV_INTERNAL')
  })

  it('la réponse porte la version EN COURS, quelle que soit celle demandée', async () => {
    rows = [{ ...VERSION_ROW, x: 0.4, y: 0.6, is_found: true }]
    expect((await call(pointsRoute, { v: '6', community: '17' })).body.version.id).toBe(7)
  })

  it('jamais dans Redis (les points changent avec mes abonnés)', async () => {
    const { redis } = await import('@/lib/redis')
    rows = [{ ...VERSION_ROW, x: 0.4, y: 0.6, is_found: true }]
    await call(pointsRoute, { v: '7', community: '17' })
    await call(pointsRoute, { v: '7', community: '17' })
    expect(redis.get).not.toHaveBeenCalled()
    expect(redis.set).not.toHaveBeenCalled()
    expect(mockClientQuery.mock.calls.filter(([text]) => String(text).includes('map_follower_points'))).toHaveLength(2)
  })

  it('une limite de débit explicite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/relations/points']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
  })
})
