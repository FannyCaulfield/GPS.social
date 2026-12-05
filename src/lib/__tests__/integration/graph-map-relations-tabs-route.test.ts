import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { MAP_RELATION_NAMES_MAX, MAP_RELATION_TAB_POINT_STRIDE, MAP_RELATION_TAB_POINTS_MAX } from '@/lib/types/graphMap'

/**
 * Desktop DK5, les onglets (06/11 ; migration 123) — GET /api/graph/v3/map/relations?tab=
 * (les pourcentages sous les bulles suivent l'onglet) et GET /api/graph/v3/map/relations/tab-points
 * (l'onglet ouvert allume ses personnes, 20 000 au plus, et les noms de ses 1 000 plus gros degrés
 * qui en ont un — migration 124).
 * Routes, service (mapRelationsService, followerCommunityStats) et repository de la carte réels ;
 * middleware, base, Redis, logger, version mockés (`TEST_SKIP_DB=1`). Qui est dans un onglet et
 * qui est « retrouvé » se décide dans les fonctions SQL (123) : leurs preuves sur la vraie base
 * sont en fin de migration et dans schema_db/explain/desktop_DK5_tabs.explain.sql.
 * À suivre (09/11 ; migration 125) : le quatrième onglet, vide (pas une erreur) tant que 125
 * n'est pas appliquée (22023) ; ses preuves : fin de 125 et desktop_DK5_to_follow.explain.sql.
 */

const mockClientQuery = vi.fn()
const mockLogWarning = vi.fn()
const mockCommunityStats = vi.fn()
const mockSubStats = vi.fn()
const mockVersion = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockQueryNetwork = vi.fn()
const mockLogError = vi.fn()
const mockFollowJobStatus = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryNetwork: mockQueryNetwork,
  queryNextAuth: vi.fn(),
  queryPublic: vi.fn(),
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/repositories/network/pg-matching-hash-repository', () => ({
  pgMatchingHashRepository: { getFollowerCommunityStats: mockCommunityStats, getFollowerSubCommunityStats: mockSubStats },
}))
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: vi.fn(async () => 'empreinte') },
}))
// L'empreinte de « Mes relations (x/y) » (relationsCountsService) : la clé des parts d'À suivre (125).
vi.mock('@/lib/repositories/jobs/pg-follow-jobs-repository', () => ({
  pgFollowJobsRepository: { getStatus: mockFollowJobStatus },
}))
const mockHidden = vi.fn()
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { current: vi.fn() , hidden: () => mockHidden() } }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockVersion, clusters: vi.fn() } }))

const relationsRoute = await import('@/app/api/graph/v3/map/relations/route')
const tabPointsRoute = await import('@/app/api/graph/v3/map/relations/tab-points/route')
const { tabShares } = await import('@/lib/services/mapRelationsService')

const SESSION = { user: { id: '11111111-1111-4111-8111-111111111111' } }
const VERSION = { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' }
const VERSION_ROW = { id: 7, calculated_at: new Date('2026-07-22T00:00:00Z') }

const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as any
async function call(route: { GET: unknown }, params: Record<string, string>, session: any = SESSION) {
  // next/server est simulé (setup.ts) : NextResponse.json rend { data, status?, headers? }.
  const res = await (route.GET as any)(request(params), {}, session)
  return { status: (res.status ?? 200) as number, body: res.data, cache: (res.headers?.['Cache-Control'] ?? null) as string | null }
}

/** Les lignes que rend la requête (hors SET LOCAL) ; celles de map_relation_names (124) à part. */
let rows: any[] = []
let nameRows: any[] = []
beforeEach(() => {
  vi.clearAllMocks()
  mockHidden.mockResolvedValue(new Set<number>())
  rows = []
  nameRows = []
  mockClientQuery.mockImplementation(async (text: string) => {
    if (text.startsWith('SET LOCAL')) return { rows: [] }
    return { rows: text.includes('map_relation_names') ? nameRows : rows }
  })
  // Aucun membre (102) par défaut.
  mockQueryNetwork.mockResolvedValue({ rows: [] })
  mockVersion.mockResolvedValue(VERSION)
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
  mockFollowJobStatus.mockResolvedValue(null)
  mockCommunityStats.mockResolvedValue({
    data: {
      communities: [
        { community: 17, count: 600, percentage: 60 },
        { community: 1, count: 400, percentage: 40 },
      ],
      totalFollowersInGraph: 1000,
    },
    error: null,
  })
  mockSubStats.mockResolvedValue([
    { community: 17, sub: '17.2', count: 333 },
    { community: 17, sub: null, count: 267 },
    { community: 1, sub: null, count: 400 },
  ])
})

const sqlCalls = () => mockClientQuery.mock.calls.map(([text]) => String(text))
const lastSql = () => String(mockClientQuery.mock.calls.at(-1)?.[0])
const lastParams = () => mockClientQuery.mock.calls.at(-1)?.[1]
/** Le dernier appel (texte, paramètres) de map_relation_points / map_relation_names : la route lit les deux en parallèle. */
const lastCallOf = (fn: string) => {
  const found = [...mockClientQuery.mock.calls].reverse().find(([text]) => String(text).includes(fn))
  return [String(found?.[0]), found?.[1]] as const
}
const pointsCall = () => lastCallOf('map_relation_points')
const namesCall = () => lastCallOf('map_relation_names')
const failWith = (error: Error) =>
  mockClientQuery.mockImplementation(async (text: string) => {
    if (text.startsWith('SET LOCAL')) return { rows: [] }
    throw error
  })

/** Comptes de Suivi : 17 → 300 (dont 100 de bruit), 1 → 100 ; 400 en tout. */
const FOLLOWING_COUNTS = [
  { community: 17, sub_community: '17.2', n: '150' },
  { community: 17, sub_community: null, n: '100' },
  { community: 1, sub_community: '1.0', n: 100 },
  { community: 17, sub_community: '17.3', n: 50 },
]

describe('GET /api/graph/v3/map/relations?tab= (les parts suivent l’onglet)', () => {
  it('tab absent : le comportement d’avant (046 / 084), sans lire map_relation_counts ; tab=followers : la même réponse', async () => {
    const before = await call(relationsRoute, { v: '7' })
    expect(before.status).toBe(200)
    expect(before.cache).toBe('private, no-store')
    expect(before.body).toEqual({
      version: VERSION,
      tab: 'followers',
      communities: [{ community: 17, share: 60 }, { community: 1, share: 40 }],
      subs: [{ key: '17.2', share: 33.3 }],
    })
    const explicit = await call(relationsRoute, { v: '7', tab: 'followers' })
    expect(explicit.body).toEqual(before.body)
    expect(mockClientQuery).not.toHaveBeenCalled()
    expect(mockCommunityStats).toHaveBeenCalledTimes(2)
  })

  it('401 sans session ; 400 sur un onglet inconnu — sans rien lire', async () => {
    expect((await call(relationsRoute, { v: '7', tab: 'following' }, { user: null })).status).toBe(401)
    for (const tab of ['To_follow', 'recent', 'Following', '', 'followers,mutual', '1']) {
      const res = await call(relationsRoute, { v: '7', tab })
      expect(res.status, tab).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
    expect(mockCommunityStats).not.toHaveBeenCalled()
  })

  it('Suivi : les parts depuis map_relation_counts, le bruit dans sa communauté et dans le dénominateur, private no-store, 10 s au plus', async () => {
    rows = FOLLOWING_COUNTS
    const res = await call(relationsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({
      version: VERSION,
      tab: 'following',
      communities: [{ community: 17, share: 75 }, { community: 1, share: 25 }],
      subs: [{ key: '17.2', share: 37.5 }, { key: '1.0', share: 25 }, { key: '17.3', share: 12.5 }],
    })
    expect(sqlCalls()).toContain('SET LOCAL statement_timeout = 10000')
    expect(lastSql()).toContain('network.map_relation_counts($1::uuid, $2::text)')
    expect(lastParams()).toEqual([SESSION.user.id, 'following'])
    // Vous suit (046 / 084) n'est pas lu pour un autre onglet.
    expect(mockCommunityStats).not.toHaveBeenCalled()
    expect(mockSubStats).not.toHaveBeenCalled()
  })

  it('Lien mutuel : l’onglet passe au SQL et revient dans la réponse', async () => {
    rows = [{ community: 0, sub_community: '0.1', n: 3 }]
    const res = await call(relationsRoute, { v: '7', tab: 'mutual' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: VERSION, tab: 'mutual', communities: [{ community: 0, share: 100 }], subs: [{ key: '0.1', share: 100 }] })
    expect(lastParams()).toEqual([SESSION.user.id, 'mutual'])
  })

  it('onglet vide : listes vides', async () => {
    rows = []
    const res = await call(relationsRoute, { v: '7', tab: 'mutual' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: VERSION, tab: 'mutual', communities: [], subs: [] })
  })

  it('Redis 10 min par version, personne, onglet et empreinte des jobs ; une entrée lue ne relit pas la base', async () => {
    rows = FOLLOWING_COUNTS
    await call(relationsRoute, { v: '7', tab: 'following' })
    const key = `graph:map:relations:following:7:${SESSION.user.id}:empreinte`
    expect(mockRedisGet).toHaveBeenCalledWith(key)
    expect(mockRedisSet).toHaveBeenCalledWith(key, expect.any(String), 600)
    const stored = JSON.parse(mockRedisSet.mock.calls[0][1])
    expect(Object.keys(stored).sort()).toEqual(['communities', 'subs'])

    mockClientQuery.mockClear()
    mockRedisGet.mockResolvedValue(JSON.stringify(stored))
    const cached = await call(relationsRoute, { v: '7', tab: 'following' })
    expect(cached.body).toEqual({ version: VERSION, tab: 'following', ...stored })
    expect(mockClientQuery).not.toHaveBeenCalled()

    // Un autre onglet = une autre clé.
    mockRedisGet.mockResolvedValue(null)
    await call(relationsRoute, { v: '7', tab: 'mutual' })
    expect(mockRedisGet).toHaveBeenLastCalledWith(`graph:map:relations:mutual:7:${SESSION.user.id}:empreinte`)
  })

  it('Redis en panne : on calcule, rien ne casse', async () => {
    rows = FOLLOWING_COUNTS
    mockRedisGet.mockRejectedValue(new Error('redis down'))
    mockRedisSet.mockRejectedValue(new Error('redis down'))
    const res = await call(relationsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.body.communities).toHaveLength(2)
  })

  it('plafond (57014), 123 absente (42883, avertissement) : 503 ; une autre panne : 500', async () => {
    for (const code of ['57014', '42883']) {
      failWith(Object.assign(new Error(code), { code }))
      const res = await call(relationsRoute, { v: '7', tab: 'following' })
      expect(res.status, code).toBe(503)
      expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
    }
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationCounts',
      'network.map_relation_counts missing (123 not applied)', SESSION.user.id, { tab: 'following' })
    failWith(new Error('boom'))
    const res = await call(relationsRoute, { v: '7', tab: 'mutual' })
    expect(res.status).toBe(500)
    expect(res.body.code).toBe('ERR_SRV_INTERNAL')
    expect(mockRedisSet).not.toHaveBeenCalled()
  })

  it('aucune version en cours : 503, sans lire la base', async () => {
    mockVersion.mockResolvedValue(null)
    const res = await call(relationsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(503)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('vie privée : ni id ni label dans le SQL, rien que des nombres et des clés `C.k` dans la réponse', async () => {
    rows = FOLLOWING_COUNTS
    const res = await call(relationsRoute, { v: '7', tab: 'following' })
    for (const text of sqlCalls()) {
      expect(text).not.toMatch(/\bg\.id\b|\blabel\b|graph_label|twitter_id|identity|platform_account|node_id/)
    }
    expect(JSON.stringify(res.body)).not.toMatch(/name|label|twitter|identity|count|"n"/)
  })

  it('tabShares : une décimale, les plus grosses parts d’abord, le bruit hors des sous-communautés', () => {
    expect(tabShares([])).toEqual({ communities: [], subs: [] })
    expect(tabShares([
      { community: 2, sub: null, n: 1 },
      { community: 3, sub: '3.0', n: 1 },
      { community: 3, sub: '3.1', n: 1 },
    ])).toEqual({
      communities: [{ community: 3, share: 66.7 }, { community: 2, share: 33.3 }],
      subs: [{ key: '3.0', share: 33.3 }, { key: '3.1', share: 33.3 }],
    })
  })
})

describe('GET /api/graph/v3/map/relations/tab-points (l’onglet ouvert sur la carte)', () => {
  it('les constantes exportées : 20 000 points au plus, pas de 4', () => {
    expect(MAP_RELATION_TAB_POINTS_MAX).toBe(20_000)
    expect(MAP_RELATION_TAB_POINT_STRIDE).toBe(4)
  })

  it('401 sans session, sans lire la base', async () => {
    expect((await call(tabPointsRoute, { v: '7', tab: 'following' }, { user: null })).status).toBe(401)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : onglet manquant ou inconnu, version absente ou illisible, paramètre en trop — sans lire la base', async () => {
    const cases: Record<string, string>[] = [
      { v: '7' },
      { v: '7', tab: '' },
      { v: '7', tab: 'TO_FOLLOW' },
      { v: '7', tab: 'recent' },
      { v: '7', tab: 'FOLLOWERS' },
      { tab: 'following' },
      { v: '0', tab: 'following' },
      { v: 'abc', tab: 'following' },
      { v: '7', tab: 'following', community: '1' },
      { v: '7', tab: 'following', limit: '100' },
    ]
    for (const params of cases) {
      const res = await call(tabPointsRoute, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('à plat [x, y, community, f], 5 décimales, plafond passé au SQL, 10 s au plus, private no-store', async () => {
    rows = [
      { ...VERSION_ROW, x: 0.1234567891, y: '0.5', community: 17, is_found: true },
      { ...VERSION_ROW, x: 0.2, y: 0.300004, community: '1', is_found: false },
      { ...VERSION_ROW, x: '0.9', y: 0.1, community: 0, is_found: null },
    ]
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({
      version: VERSION,
      tab: 'following',
      total: 3,
      truncated: false,
      points: [0.12346, 0.5, 17, 1, 0.2, 0.3, 1, 0, 0.9, 0.1, 0, 0],
      names: [],
    })
    expect(sqlCalls()).toContain('SET LOCAL statement_timeout = 10000')
    const points = pointsCall()
    expect(points[0]).toContain('network.map_relation_points($1::uuid, $2::text, $3::integer)')
    expect(points[0]).toContain('graph.versions WHERE is_current')
    expect(points[1]).toEqual([SESSION.user.id, 'following', 20_000])
  })

  it('les quatre onglets passent au SQL tels quels (À suivre compris, 125)', async () => {
    for (const tab of ['followers', 'following', 'mutual', 'to_follow']) {
      rows = [{ ...VERSION_ROW, x: 0.1, y: 0.2, community: 3, is_found: true }]
      const res = await call(tabPointsRoute, { v: '7', tab })
      expect(res.status, tab).toBe(200)
      expect(res.body.tab).toBe(tab)
      expect(pointsCall()[1]).toEqual([SESSION.user.id, tab, MAP_RELATION_TAB_POINTS_MAX])
      expect(namesCall()[1]).toEqual([SESSION.user.id, tab, MAP_RELATION_NAMES_MAX])
    }
  })

  it('159 (05/12) : Vous suit et À suivre sans les comptes d’une communauté masquée (ni point ni nom) ; Suivi et Lien mutuel les gardent', async () => {
    mockHidden.mockResolvedValue(new Set([13]))
    const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    for (const tab of ['followers', 'to_follow', 'following', 'mutual']) {
      rows = [
        { ...VERSION_ROW, x: 0.1, y: 0.2, community: 13, is_found: true },
        { ...VERSION_ROW, x: 0.3, y: 0.4, community: 2, is_found: false },
      ]
      nameRows = [
        { identity_id: A, name: 'Caché', avatar_url: null, x: 0.1, y: 0.2, community: 13 },
        { identity_id: B, name: 'Bob', avatar_url: null, x: 0.3, y: 0.4, community: 2 },
      ]
      const res = await call(tabPointsRoute, { v: '7', tab })
      expect(res.status, tab).toBe(200)
      const kept = tab === 'following' || tab === 'mutual'
      expect(res.body.points, tab).toEqual(kept ? [0.1, 0.2, 13, 1, 0.3, 0.4, 2, 0] : [0.3, 0.4, 2, 0])
      expect(res.body.total, tab).toBe(kept ? 2 : 1)
      expect(res.body.names.map((n: { name: string }) => n.name), tab).toEqual(kept ? ['Caché', 'Bob'] : ['Bob'])
    }
  })

  it('autant de lignes que le plafond : truncated', async () => {
    rows = Array.from({ length: MAP_RELATION_TAB_POINTS_MAX }, (_, i) => ({ ...VERSION_ROW, x: i / 1e5, y: 0.5, community: 2, is_found: i % 2 === 0 }))
    const res = await call(tabPointsRoute, { v: '7', tab: 'followers' })
    expect(res.status).toBe(200)
    expect(res.body.truncated).toBe(true)
    expect(res.body.total).toBe(MAP_RELATION_TAB_POINTS_MAX)
    expect(res.body.points).toHaveLength(MAP_RELATION_TAB_POINTS_MAX * 4)
  })

  it('onglet vide : la ligne de la version seule → 0 point', async () => {
    rows = [{ ...VERSION_ROW, x: null, y: null, community: null, is_found: null }]
    const res = await call(tabPointsRoute, { v: '7', tab: 'mutual' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: VERSION, tab: 'mutual', total: 0, truncated: false, points: [], names: [] })
  })

  it('aucune version en cours : 503', async () => {
    rows = []
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('plafond (57014), 123 absente (42883, avertissement) : 503 ; une autre panne : 500', async () => {
    for (const code of ['57014', '42883']) {
      failWith(Object.assign(new Error(code), { code }))
      const res = await call(tabPointsRoute, { v: '7', tab: 'mutual' })
      expect(res.status, code).toBe(503)
      expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
    }
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationTabPoints',
      'network.map_relation_points missing (123 not applied)', SESSION.user.id, { tab: 'mutual' })
    failWith(new Error('boom'))
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(500)
    expect(res.body.code).toBe('ERR_SRV_INTERNAL')
  })

  it('vie privée : ni id ni label dans le SQL, rien que des nombres dans `points`', async () => {
    rows = [
      { ...VERSION_ROW, x: 0.1, y: 0.2, community: 4, is_found: true },
      { ...VERSION_ROW, x: 0.3, y: 0.4, community: 5, is_found: false },
    ]
    const res = await call(tabPointsRoute, { v: '7', tab: 'followers' })
    for (const text of sqlCalls().filter((text) => text.includes('map_relation_points'))) {
      expect(text).not.toMatch(/\bg\.id\b|\blabel\b|graph_label|twitter_id|identity|platform_account|node_id/)
    }
    expect(pointsCall()[0]).toContain('p.x, p.y, p.community, p.is_found')
    expect(res.body.points.every((n: unknown) => typeof n === 'number')).toBe(true)
    expect(res.body.points.length % MAP_RELATION_TAB_POINT_STRIDE).toBe(0)
    expect(Object.keys(res.body).sort()).toEqual(['names', 'points', 'tab', 'total', 'truncated', 'version'])
    const { names, ...rest } = res.body
    expect(names).toEqual([])
    expect(JSON.stringify(rest)).not.toMatch(/name|label|twitter|identity|"id":(?!7)/)
  })

  it('la réponse porte la version EN COURS, quelle que soit celle demandée', async () => {
    rows = [{ ...VERSION_ROW, x: 0.4, y: 0.6, community: 1, is_found: true }]
    expect((await call(tabPointsRoute, { v: '6', tab: 'following' })).body.version.id).toBe(7)
  })

  it('jamais dans Redis', async () => {
    rows = [{ ...VERSION_ROW, x: 0.4, y: 0.6, community: 1, is_found: true }]
    await call(tabPointsRoute, { v: '7', tab: 'following' })
    await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(mockRedisGet).not.toHaveBeenCalled()
    expect(mockRedisSet).not.toHaveBeenCalled()
    expect(sqlCalls().filter((text) => text.includes('map_relation_points'))).toHaveLength(2)
  })

  it('une limite de débit explicite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/relations/tab-points']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
  })
})

describe('GET /api/graph/v3/map/relations/tab-points — les noms de l’onglet (124)', () => {
  const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const POINT = { ...VERSION_ROW, x: 0.4, y: 0.6, community: 1, is_found: true }
  const failNamesWith = (error: Error) =>
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      if (text.includes('map_relation_names')) throw error
      return { rows }
    })
  const memberRow = (identityId: string, extra: Record<string, unknown> = {}) => ({
    user_id: `9${identityId.slice(1)}`,
    identity_id: identityId,
    separate: false,
    name: 'Nom choisi',
    name_is_handle: false,
    name_network: 'bluesky',
    name_account_id: 'did:plc:membre',
    avatar_url: 'https://cdn.example/choisie.jpg',
    avatar_network: 'bluesky',
    avatar_account_id: 'did:plc:membre',
    ...extra,
  })

  it('la constante exportée : 1 000 noms au plus, passée au SQL avec l’onglet et l’id de la session', async () => {
    expect(MAP_RELATION_NAMES_MAX).toBe(1_000)
    rows = [POINT]
    for (const tab of ['followers', 'following', 'mutual']) {
      await call(tabPointsRoute, { v: '7', tab })
      const [text, params] = namesCall()
      expect(text).toContain('network.map_relation_names($1::uuid, $2::text, $3::integer)')
      expect(params).toEqual([SESSION.user.id, tab, 1000])
    }
  })

  it('clé TOUJOURS `i:<identité>` : jamais `x:` ni un id X ; une ligne sans identité lisible est sautée', async () => {
    rows = [POINT]
    nameRows = [
      { identity_id: ID_A.toUpperCase(), name: '  Alice Martin ', avatar_url: ' https://cdn.example/a.jpg ', x: 0.1234567891, y: '0.5', community: 17 },
      { identity_id: '1234567890123456789', name: 'Un id X', avatar_url: null, x: 0.2, y: 0.2, community: 1 },
      { identity_id: 'x:1234567890123456789', name: 'Une clé x:', avatar_url: null, x: 0.2, y: 0.2, community: 1 },
      { identity_id: null, name: 'Sans identité', avatar_url: null, x: 0.2, y: 0.2, community: 1 },
      { identity_id: ID_B, name: '@bob', avatar_url: '', x: '0.300004', y: 0.7, community: '2' },
      { identity_id: ID_C, name: '   ', avatar_url: null, x: 0.3, y: 0.3, community: 3 },
      { identity_id: ID_C, name: 'Position illisible', avatar_url: null, x: null, y: 0.3, community: 3 },
    ]
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body.points).toEqual([0.4, 0.6, 1, 1])
    expect(res.body.names).toEqual([
      { key: `i:${ID_A}`, name: 'Alice Martin', avatarUrl: 'https://cdn.example/a.jpg', x: 0.12346, y: 0.5, community: 17 },
      { key: `i:${ID_B}`, name: '@bob', avatarUrl: null, x: 0.3, y: 0.7, community: 2 },
    ])
    for (const name of res.body.names) {
      expect(name.key).toMatch(/^i:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
      expect(Object.keys(name).sort()).toEqual(['avatarUrl', 'community', 'key', 'name', 'x', 'y'])
    }
    expect(JSON.stringify(res.body)).not.toMatch(/x:|1234567890123456789|"id":(?!7)/)
    // Le SQL des noms ne lit que l'identité, jamais un id de nœud ou de compte X.
    expect(namesCall()[0]).toContain('n.identity_id, n.name, n.avatar_url, n.x, n.y, n.community')
    expect(namesCall()[0]).not.toMatch(/node_id|twitter|platform_account|label/)
  })

  it('les deux lectures en parallèle, chacune plafonnée à 10 s dans sa transaction', async () => {
    rows = [POINT]
    nameRows = [{ identity_id: ID_A, name: 'Alice', avatar_url: null, x: 0.1, y: 0.1, community: 1 }]
    await call(tabPointsRoute, { v: '7', tab: 'mutual' })
    expect(sqlCalls().filter((text) => text === 'SET LOCAL statement_timeout = 10000')).toHaveLength(2)
    expect(sqlCalls().filter((text) => text.includes('map_relation_points'))).toHaveLength(1)
    expect(sqlCalls().filter((text) => text.includes('map_relation_names'))).toHaveLength(1)
  })

  it('plus de 1 000 lignes : 1 000 noms au plus', async () => {
    rows = [POINT]
    nameRows = Array.from({ length: MAP_RELATION_NAMES_MAX + 5 }, (_, i) => ({
      identity_id: `${String(i).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, name: `P${i}`, avatar_url: null, x: i / 1e4, y: 0.5, community: 1,
    }))
    const res = await call(tabPointsRoute, { v: '7', tab: 'followers' })
    expect(res.body.names).toHaveLength(MAP_RELATION_NAMES_MAX)
  })

  it('124 absente (42883) : `names: []`, un avertissement, les points sortent quand même', async () => {
    rows = [POINT]
    failNamesWith(Object.assign(new Error('function network.map_relation_names does not exist'), { code: '42883' }))
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({ version: VERSION, tab: 'following', total: 1, truncated: false, points: [0.4, 0.6, 1, 1], names: [] })
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationTabNames',
      'network.map_relation_names missing (124 not applied)', SESSION.user.id, { tab: 'following' })
  })

  it('un échec des noms seul (délai 57014, autre panne) ne fait pas tomber les points', async () => {
    rows = [POINT]
    for (const error of [Object.assign(new Error('canceled'), { code: '57014' }), new Error('boom')]) {
      failNamesWith(error)
      const res = await call(tabPointsRoute, { v: '7', tab: 'mutual' })
      expect(res.status, error.message).toBe(200)
      expect(res.body.points).toEqual([0.4, 0.6, 1, 1])
      expect(res.body.names).toEqual([])
    }
  })

  it('les points en échec (123 absente) : 503, même si les noms se lisent', async () => {
    nameRows = [{ identity_id: ID_A, name: 'Alice', avatar_url: null, x: 0.1, y: 0.1, community: 1 }]
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      if (text.includes('map_relation_points')) throw Object.assign(new Error('42883'), { code: '42883' })
      return { rows: nameRows }
    })
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('un membre : le nom et la photo de son identité (102) ; « séparément » ou un contact : la règle de la liste', async () => {
    rows = [POINT]
    nameRows = [
      { identity_id: ID_A, name: 'alice.bsky.social', avatar_url: 'https://cdn.example/liste-a.jpg', x: 0.1, y: 0.1, community: 1 },
      { identity_id: ID_B, name: 'Bob (liste)', avatar_url: 'https://cdn.example/liste-b.jpg', x: 0.2, y: 0.2, community: 2 },
      { identity_id: ID_C, name: 'Carole (liste)', avatar_url: 'https://cdn.example/liste-c.jpg', x: 0.3, y: 0.3, community: 3 },
      { identity_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Dan (liste)', avatar_url: 'https://cdn.example/liste-d.jpg', x: 0.4, y: 0.4, community: 4 },
    ]
    mockQueryNetwork.mockResolvedValue({
      rows: [
        memberRow(ID_A),
        // « Séparément » : la règle de la liste.
        memberRow(ID_B, { separate: true, name: 'Bob choisi' }),
        // La photo suit l'identité, même absente.
        memberRow('dddddddd-dddd-4ddd-8ddd-dddddddddddd', { name: 'Dan choisi', avatar_url: null, avatar_network: null }),
      ],
    })
    const res = await call(tabPointsRoute, { v: '7', tab: 'followers' })
    expect(res.status).toBe(200)
    expect(res.body.names).toEqual([
      { key: `i:${ID_A}`, name: 'Nom choisi', avatarUrl: 'https://cdn.example/choisie.jpg', x: 0.1, y: 0.1, community: 1 },
      { key: `i:${ID_B}`, name: 'Bob (liste)', avatarUrl: 'https://cdn.example/liste-b.jpg', x: 0.2, y: 0.2, community: 2 },
      { key: `i:${ID_C}`, name: 'Carole (liste)', avatarUrl: 'https://cdn.example/liste-c.jpg', x: 0.3, y: 0.3, community: 3 },
      { key: 'i:dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Dan choisi', avatarUrl: null, x: 0.4, y: 0.4, community: 4 },
    ])
    // Une lecture pour tous les noms, par identité.
    expect(mockQueryNetwork).toHaveBeenCalledTimes(1)
    expect(String(mockQueryNetwork.mock.calls[0][0])).toContain('network.member_identity')
    expect(mockQueryNetwork.mock.calls[0][1]).toEqual([[ID_A, ID_B, ID_C, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd']])
  })

  it('l’identité des membres illisible (102 absente) : les noms de la liste, sans bloquer', async () => {
    rows = [POINT]
    nameRows = [{ identity_id: ID_A, name: 'Alice (liste)', avatar_url: null, x: 0.1, y: 0.1, community: 1 }]
    mockQueryNetwork.mockRejectedValue(Object.assign(new Error('function network.member_identity does not exist'), { code: '42883' }))
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(200)
    expect(res.body.names).toEqual([{ key: `i:${ID_A}`, name: 'Alice (liste)', avatarUrl: null, x: 0.1, y: 0.1, community: 1 }])
    expect(mockLogWarning).toHaveBeenCalledWith('Service', 'mapRelationsService.tabPoints',
      'Member identities unavailable, served per account', SESSION.user.id, expect.any(Object))
  })

  it('aucun nom : `names: []`, sans lire l’identité des membres', async () => {
    rows = [POINT]
    nameRows = []
    const res = await call(tabPointsRoute, { v: '7', tab: 'following' })
    expect(res.body.names).toEqual([])
    expect(mockQueryNetwork).not.toHaveBeenCalled()
  })
})

describe('À suivre sur la carte (09/11 ; migration 125)', () => {
  const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const POINT = { ...VERSION_ROW, x: 0.4, y: 0.6, community: 1, is_found: true }
  const refused = () => Object.assign(new Error('map_relation_points: unknown tab to_follow'), { code: '22023' })

  it('tab-points : `to_follow` accepté, passé au SQL des points et des noms ; clés `i:`, des nombres dans `points`', async () => {
    rows = [POINT, { ...VERSION_ROW, x: 0.1, y: 0.2, community: 3, is_found: false }]
    nameRows = [{ identity_id: ID_A, name: 'Alice', avatar_url: null, x: 0.4, y: 0.6, community: 1 }]
    const res = await call(tabPointsRoute, { v: '7', tab: 'to_follow' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({
      version: VERSION,
      tab: 'to_follow',
      total: 2,
      truncated: false,
      points: [0.4, 0.6, 1, 1, 0.1, 0.2, 3, 0],
      names: [{ key: `i:${ID_A}`, name: 'Alice', avatarUrl: null, x: 0.4, y: 0.6, community: 1 }],
    })
    expect(pointsCall()[1]).toEqual([SESSION.user.id, 'to_follow', MAP_RELATION_TAB_POINTS_MAX])
    expect(namesCall()[1]).toEqual([SESSION.user.id, 'to_follow', MAP_RELATION_NAMES_MAX])
    expect(mockLogWarning).not.toHaveBeenCalled()
  })

  it('tab-points sans 125 (22023 sur les points et les noms) : 200, onglet vide dans la version en cours, deux avertissements, aucune erreur au journal', async () => {
    failWith(refused())
    const res = await call(tabPointsRoute, { v: '7', tab: 'to_follow' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({ version: VERSION, tab: 'to_follow', total: 0, truncated: false, points: [], names: [] })
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationTabPoints',
      'network.map_relation_points refuses to_follow (125 not applied)', SESSION.user.id, { tab: 'to_follow' })
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationTabNames',
      'network.map_relation_names refuses to_follow (125 not applied)', SESSION.user.id, { tab: 'to_follow' })
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('tab-points sans 125 et sans version en cours : 503, comme les autres onglets', async () => {
    failWith(refused())
    mockVersion.mockResolvedValue(null)
    const res = await call(tabPointsRoute, { v: '7', tab: 'to_follow' })
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('les autres onglets inchangés : un 22023 y reste une panne (500, erreur au journal, aucun avertissement « 125 »)', async () => {
    for (const tab of ['followers', 'following', 'mutual']) {
      vi.clearAllMocks()
      mockVersion.mockResolvedValue(VERSION)
      failWith(refused())
      const res = await call(tabPointsRoute, { v: '7', tab })
      expect(res.status, tab).toBe(500)
      expect(res.body.code).toBe('ERR_SRV_INTERNAL')
      expect(mockLogError).toHaveBeenCalled()
      expect(mockLogWarning.mock.calls.some(([, , message]) => String(message).includes('125'))).toBe(false)
    }
  })

  it('relations?tab=to_follow : les parts depuis map_relation_counts, sous la clé de « Mes relations (x/y) » (le dernier job de follow change la clé)', async () => {
    rows = FOLLOWING_COUNTS
    const res = await call(relationsRoute, { v: '7', tab: 'to_follow' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body).toEqual({
      version: VERSION,
      tab: 'to_follow',
      communities: [{ community: 17, share: 75 }, { community: 1, share: 25 }],
      subs: [{ key: '17.2', share: 37.5 }, { key: '1.0', share: 25 }, { key: '17.3', share: 12.5 }],
    })
    expect(lastSql()).toContain('network.map_relation_counts($1::uuid, $2::text)')
    expect(lastParams()).toEqual([SESSION.user.id, 'to_follow'])
    const key = String(mockRedisGet.mock.calls[0][0])
    expect(key).toMatch(new RegExp(`^graph:map:relations:to_follow:7:${SESSION.user.id}:[0-9a-f]{32}$`))
    expect(mockRedisSet).toHaveBeenCalledWith(key, expect.any(String), 600)
    expect(mockFollowJobStatus).toHaveBeenCalledWith(SESSION.user.id, null)

    // Un job de follow qui avance : une autre clé.
    mockFollowJobStatus.mockResolvedValue({ id: 'job-1', status: 'running', done: 3 })
    await call(relationsRoute, { v: '7', tab: 'to_follow' })
    expect(String(mockRedisGet.mock.calls.at(-1)?.[0])).not.toBe(key)
    // Vous suit (046 / 084) n'est pas lu.
    expect(mockCommunityStats).not.toHaveBeenCalled()
  })

  it('relations?tab=to_follow sans 125 (22023) : 200, listes vides, un avertissement, rien en cache', async () => {
    failWith(refused())
    const res = await call(relationsRoute, { v: '7', tab: 'to_follow' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: VERSION, tab: 'to_follow', communities: [], subs: [] })
    expect(mockLogWarning).toHaveBeenCalledWith('Repository', 'pgGraphMapRepository.relationCounts',
      'network.map_relation_counts refuses to_follow (125 not applied)', SESSION.user.id, { tab: 'to_follow' })
    expect(mockLogError).not.toHaveBeenCalled()
    expect(mockRedisSet).not.toHaveBeenCalled()
  })

  it('relations : un 22023 sur Suivi reste une panne (500), la clé de Suivi ne change pas', async () => {
    failWith(refused())
    const res = await call(relationsRoute, { v: '7', tab: 'following' })
    expect(res.status).toBe(500)
    expect(mockRedisGet).toHaveBeenCalledWith(`graph:map:relations:following:7:${SESSION.user.id}:empreinte`)
    expect(mockFollowJobStatus).not.toHaveBeenCalled()
  })
})
