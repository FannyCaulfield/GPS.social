import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/communities/card (fiche d'une communauté, lots 1 et 2 du 13/10). Route et service
 * réels ; middleware, comptage, stats d'abonnés, feed, signalements, repository, Redis et logger
 * mockés (`TEST_SKIP_DB=1`). Les fonctions SQL des comptes influents (067, 189) sont testées sur
 * vraie base dans pg-community-top-accounts.test.ts.
 */

const mockCommunitySize = vi.fn()
const mockStats = vi.fn()
const mockGetFeed = vi.fn()
const mockReportedByAnyone = vi.fn()
const mockCandidates = vi.fn()
const mockAmong = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockRedisSetNxEx = vi.fn()
const mockRedisDel = vi.fn()
const mockLogError = vi.fn()
const mockLogWarning = vi.fn()
const mockHas = vi.fn()
const mockCurrentVersion = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/services/searchService', () => ({ searchService: { communitySize: mockCommunitySize } }))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { has: mockHas , hidden: async () => new Set<number>() } }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockCurrentVersion } }))
vi.mock('@/lib/services/followerCommunityStats', () => ({ getOwnFollowerCommunityStats: mockStats }))
vi.mock('@/lib/services/feedService', () => ({ feedService: { getFeed: mockGetFeed } }))
vi.mock('@/lib/services/feedReportService', () => ({ feedReportService: { reportedByAnyoneAmong: mockReportedByAnyone } }))
// Les icônes LinkedIn / YouTube des lignes : testées dans search-route.test.ts.
vi.mock('@/lib/services/searchRowNetworks', async () => {
  const { toSearchAccount } = await import('@/lib/v3/search')
  return { toSearchAccountsWithNetworks: async (_user: string, rows: any[]) => rows.map(toSearchAccount) }
})
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({ pgSearchRepository: { communityTopCandidates: mockCandidates, communityTopAccountsAmong: mockAmong } }))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet, setNxEx: mockRedisSetNxEx, del: mockRedisDel } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function card(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/communities/card/route')
  return (GET as any)(request(params), {}, session)
}

const post = (uri: string, likes: number, hoursAgo: number, over: Record<string, unknown> = {}) => ({
  uri, likes, reposts: 0, createdAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  actions: { liked: true, reposted: true }, twin: null, ...over,
})

const row = (over: Record<string, unknown> = {}) => ({
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Martin', avatar_url: null, community: 6, relation: 'following',
  accounts: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, status: 'followed' }] },
  handle: 'martin.bsky.social', handle_network: 'bluesky', level: 'graph', common_relations: 2, followers: 42,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockCommunitySize.mockResolvedValue(141_794)
  mockStats.mockResolvedValue({ data: { communities: [{ community: 6, count: 153, percentage: 51 }], totalFollowersInGraph: 300 }, error: null })
  mockGetFeed.mockResolvedValue({ mode: 'community', posts: [post('a', 3, 1), post('b', 40, 5), post('c', 900, 80)], meta: {} })
  mockReportedByAnyone.mockResolvedValue(new Set())
  mockCandidates.mockResolvedValue([{ identityId: IDENTITY, followers: 42 }])
  // Comme la vraie : rien à relire sans candidat.
  mockAmong.mockImplementation(async (_user: string, candidates: Array<{ community: number }>) => candidates.map((c) => row({ community: c.community })))
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
  mockRedisSetNxEx.mockResolvedValue(true)
  mockRedisDel.mockResolvedValue(true)
  // Le catalogue de la version en cours (C6) : 0 à 9 et 14, une communauté au-delà de dix.
  mockHas.mockImplementation(async (community: number) => (community >= 0 && community <= 9) || community === 14)
  mockCurrentVersion.mockResolvedValue({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
})

describe('GET /api/communities/card', () => {
  it('401 sans session, sans rien lire', async () => {
    const res = await card({ community: '6' }, { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockCommunitySize).not.toHaveBeenCalled()
    expect(mockGetFeed).not.toHaveBeenCalled()
    expect(mockAmong).not.toHaveBeenCalled()
  })

  it('400 : communauté absente, hors de la version en cours, pas un nombre, paramètre inconnu', async () => {
    for (const params of [{}, { community: '10' }, { community: '-1' }, { community: 'six' }, { community: '12345' }, { community: '6', viewer: 'x' }]) {
      const res = await card(params as Record<string, string>)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockGetFeed).not.toHaveBeenCalled()
  })

  it('200 : tout numéro de la version en cours, même au-delà de dix (C6)', async () => {
    const res = await card({ community: '14' })
    expect(res.status).toBeUndefined()
    expect(res.data.community).toBe(14)
    expect(mockHas).toHaveBeenCalledWith(14)
    expect(mockGetFeed).toHaveBeenCalledWith('user-1', 'community', 14)
  })

  it('200 : la taille, la part de mes abonnés, le post le plus populaire sur 48 h, les comptes influents', async () => {
    const res = await card({ community: '6' })
    expect(res.status).toBeUndefined()
    expect(res.data).toMatchObject({ community: 6, size: 141_794, share: 51 })
    expect(res.data.post.uri).toBe('b')
    expect(mockGetFeed).toHaveBeenCalledWith('user-1', 'community', 6)
    expect(mockStats).toHaveBeenCalledWith('user-1')
    // Huit comptes lus (09/11 : la mosaïque desktop de 4 × 2 ; le mobile en montre trois), parmi seize de
    // la liste commune (189).
    expect(mockCandidates).toHaveBeenCalledWith(6, 16)
    expect(mockAmong).toHaveBeenCalledWith('user-1', [{ identityId: IDENTITY, followers: 42, community: 6 }], 8)
    // Une ligne de la recherche (S8 : ce qu'elle affiche) + followers ; un compte déjà suivi y est.
    expect(res.data.influencers).toHaveLength(1)
    expect(res.data.influencers[0]).toMatchObject({
      id: `i:${IDENTITY}`, identityId: IDENTITY, handle: 'martin.bsky.social', handleNetwork: 'bluesky',
      level: 'graph', relation: 'following', followers: 42,
    })
    for (const gone of ['accounts', 'follow', 'commonRelations']) expect(res.data.influencers[0]).not.toHaveProperty(gone)
  })

  it('le post : jamais un post signalé par quelqu’un, ni son jumeau', async () => {
    mockGetFeed.mockResolvedValue({
      mode: 'community',
      posts: [post('a', 3, 1), post('b', 40, 5), post('d', 30, 2, { twin: { platform: 'mastodon', uri: 'd-twin', url: 'https://x.test', actions: { liked: false, reposted: false } } })],
      meta: {},
    })
    mockReportedByAnyone.mockResolvedValue(new Set(['b', 'd-twin']))
    const res = await card({ community: '6' })
    expect(res.data.post.uri).toBe('a')
    expect(mockReportedByAnyone).toHaveBeenCalledWith(['a', 'b', 'd', 'd-twin'])
  })

  it('le post : jamais une vidéo YouTube (Y3), même seule dans le feed de la communauté', async () => {
    const video = (uri: string, hoursAgo: number) => post(uri, 0, hoursAgo, { platform: 'youtube', actions: { liked: false, reposted: false } })
    mockGetFeed.mockResolvedValue({ mode: 'community', posts: [video('v1', 1), post('a', 0, 3), video('v2', 2)], meta: {} })
    expect((await card({ community: '6' })).data.post.uri).toBe('a')
    mockGetFeed.mockResolvedValue({ mode: 'community', posts: [video('v1', 1), video('v2', 2)], meta: {} })
    expect((await card({ community: '5' })).data.post).toBeNull()
  })

  it('le post est mis en cache 5 minutes, sans l’état de la lectrice', async () => {
    const res = await card({ community: '6' })
    expect(res.data.post.actions).toEqual({ liked: false, reposted: false })
    const postSets = mockRedisSet.mock.calls.filter(([key]) => String(key).startsWith('community:top_post:'))
    expect(postSets).toHaveLength(1)
    const [key, value, ttl] = postSets[0]
    expect(key).toBe('community:top_post:3:6')
    expect(ttl).toBe(300)
    expect(JSON.parse(value)).toMatchObject({ uri: 'b', actions: { liked: false, reposted: false } })
  })

  it('post en cache : le feed n’est pas relu, mais les signalements le sont', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify(post('z', 5, 1, { actions: { liked: false, reposted: false } })))
    const res = await card({ community: '6' })
    expect(res.data.post.uri).toBe('z')
    expect(mockGetFeed).not.toHaveBeenCalled()
    expect(mockReportedByAnyone).toHaveBeenCalledWith(['z'])
    expect(mockRedisSet.mock.calls.filter(([key]) => String(key).startsWith('community:top_post:'))).toHaveLength(0)
  })

  it('les comptes influents gardés 5 minutes par personne, version et communauté (09/11) ; relus sans la base ; une lecture en échec n’est pas gardée', async () => {
    await card({ community: '6' })
    const sets = mockRedisSet.mock.calls.filter(([key]) => String(key).startsWith('community:card:influencers:'))
    expect(sets).toHaveLength(1)
    expect(sets[0][0]).toBe('community:card:influencers:user-1:3:6')
    expect(sets[0][2]).toBe(300)
    // En cache : la base n'est pas relue pour eux.
    const cached = JSON.parse(sets[0][1])
    mockAmong.mockClear()
    mockRedisGet.mockImplementation(async (key: string) => (key.startsWith('community:card:influencers:') ? JSON.stringify(cached) : null))
    const again = await card({ community: '6' })
    expect(mockAmong).not.toHaveBeenCalled()
    expect(again.data.influencers).toEqual(cached)
    // En échec : servie sans eux, rien de gardé.
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockClear()
    mockAmong.mockRejectedValue(new Error('down'))
    expect((await card({ community: '6' })).data.influencers).toEqual([])
    expect(mockRedisSet.mock.calls.filter(([key]) => String(key).startsWith('community:card:influencers:'))).toHaveLength(0)
  })

  it('la vue Liste déjà gardée : la fiche y prend les comptes influents, sans calcul (15/12/2026)', async () => {
    const listed = [{ id: 'x', followers: 1 }]
    mockRedisGet.mockImplementation(async (key: string) =>
      key === 'community:cards:user-1:3' ? JSON.stringify({ shares: [[6, 51]], influencers: [[6, listed], [5, []]] }) : null,
    )
    const res = await card({ community: '6' })
    expect(res.data.influencers).toEqual(listed)
    expect(mockCandidates).not.toHaveBeenCalled()
    expect(mockAmong).not.toHaveBeenCalled()
    expect(mockRedisSet.mock.calls.filter(([key]) => String(key).startsWith('community:card:influencers:'))).toHaveLength(0)
    // Une communauté absente de la liste gardée : calculée comme avant.
    mockHas.mockResolvedValue(true)
    await card({ community: '7' })
    expect(mockAmong).toHaveBeenCalledTimes(1)
  })

  it('post en cache signalé depuis : recalculé', async () => {
    // Comme Redis : la clé effacée n'est plus lue.
    let stale: string | null = JSON.stringify(post('b', 40, 5))
    mockRedisGet.mockImplementation(async (key: string) => (key === 'community:top_post:3:6' ? stale : null))
    mockRedisDel.mockImplementation(async (key: string) => {
      if (key === 'community:top_post:3:6') stale = null
      return true
    })
    mockReportedByAnyone.mockImplementation(async (uris: string[]) => new Set(uris.includes('b') ? ['b'] : []))
    const res = await card({ community: '6' })
    expect(mockGetFeed).toHaveBeenCalledTimes(1)
    expect(res.data.post.uri).toBe('a')
  })

  it('« aucun post » est gardé aussi : le feed n’est pas relu', async () => {
    mockRedisGet.mockResolvedValue('none')
    const res = await card({ community: '6' })
    expect(res.data.post).toBeNull()
    expect(mockGetFeed).not.toHaveBeenCalled()
  })

  it('un bloc en échec vaut null (ou []), la fiche part quand même', async () => {
    mockGetFeed.mockRejectedValue(new Error('feed down'))
    mockStats.mockResolvedValue({ data: null, error: new Error('db down') })
    mockCommunitySize.mockResolvedValue(null)
    // Sans la migration 189 : les fonctions n'existent pas.
    mockCandidates.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    const res = await card({ community: '6' })
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({ community: 6, size: null, share: null, post: null, influencers: [] })
    expect(mockLogWarning).toHaveBeenCalledTimes(3)
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('Redis en panne : le post est calculé, la fiche part', async () => {
    mockRedisGet.mockRejectedValue(new Error('redis down'))
    mockRedisSet.mockRejectedValue(new Error('redis down'))
    const res = await card({ community: '6' })
    expect(res.data.post.uri).toBe('b')
  })

  it('feed vide, aucun abonné dans le graphe, aucun compte influent', async () => {
    mockGetFeed.mockResolvedValue({ mode: 'community', posts: [], meta: {} })
    mockStats.mockResolvedValue({ data: { communities: [], totalFollowersInGraph: 0 }, error: null })
    mockCandidates.mockResolvedValue([])
    const res = await card({ community: '0' })
    expect(res.data).toEqual({ community: 0, size: 141_794, share: null, post: null, influencers: [] })
    expect(mockRedisSet).toHaveBeenCalledWith('community:top_post:3:0', 'none', 300)
  })

  it('le post : un seul appel au service feed pour des fiches ouvertes en même temps (14/12)', async () => {
    let release!: () => void
    mockGetFeed.mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({ mode: 'community', posts: [post('b', 40, 5)], meta: {} })
    }))
    const pending = Promise.all([card({ community: '6' }), card({ community: '6' }), card({ community: '6' })])
    await vi.waitFor(() => expect(mockGetFeed).toHaveBeenCalled())
    release()
    const results = await pending
    expect(mockGetFeed).toHaveBeenCalledTimes(1)
    for (const res of results) expect(res.data.post.uri).toBe('b')
  })

  it('a sa limite de débit', () => {
    expect(RATE_LIMIT_CONFIGS['/api/communities/card']).toMatchObject({ maxRequests: 60, windowMs: 5 * 60 * 1000 })
  })
})
