import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/communities/cards (vue Liste de la carte, C4). Route et service réels ; middleware,
 * communautés du graphe, stats d'abonnés, feed, signalements, repository, Redis et logger mockés
 * (`TEST_SKIP_DB=1`). Le contenu d'une carte est celui de la fiche (community-card-route.test.ts).
 */

const mockCommunities = vi.fn()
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

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { communities: mockCommunities } }))
vi.mock('@/lib/services/searchService', () => ({ searchService: { communitySize: vi.fn() } }))
vi.mock('@/lib/services/followerCommunityStats', () => ({ getOwnFollowerCommunityStats: mockStats }))
vi.mock('@/lib/services/feedService', () => ({ feedService: { getFeed: mockGetFeed } }))
vi.mock('@/lib/services/feedReportService', () => ({ feedReportService: { reportedByAnyoneAmong: mockReportedByAnyone } }))
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({ pgSearchRepository: { communityTopCandidates: mockCandidates, communityTopAccountsAmong: mockAmong } }))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet, setNxEx: mockRedisSetNxEx, del: mockRedisDel } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const request = (params: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function cards(params: Record<string, string> = {}, session: any = SESSION) {
  const { GET } = await import('@/app/api/communities/cards/route')
  return (GET as any)(request(params), {}, session)
}

const community = (id: number, size: number) => ({ id, size, cx: 0.5, cy: 0.5, spread: 0.1 })
const post = (uri: string, likes: number) => ({
  uri, likes, reposts: 0, createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  actions: { liked: true, reposted: false }, twin: null,
})
const row = (community: number) => ({
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Martin', avatar_url: null, community, relation: null,
  accounts: [], follow: null, handle: 'martin.bsky.social', handle_network: 'bluesky', level: 'graph', common_relations: 0, followers: 7,
})

beforeEach(() => {
  vi.clearAllMocks()
  // Onze communautés : la liste suit la version, jamais dix en dur.
  mockCommunities.mockResolvedValue({
    version: { id: 3, calculatedAt: '2025-11-02T23:00:00Z' },
    communities: [community(0, 50_000), community(6, 141_794), community(5, 42_931), community(10, 900)],
  })
  mockStats.mockResolvedValue({
    data: { communities: [{ community: 5, count: 10, percentage: 20 }, { community: 6, count: 40, percentage: 51 }], totalFollowersInGraph: 200 },
    error: null,
  })
  mockGetFeed.mockImplementation(async (_user: string, _mode: string, id: number) => ({ mode: 'community', posts: [post(`p${id}`, id)], meta: {} }))
  mockReportedByAnyone.mockResolvedValue(new Set())
  mockCandidates.mockResolvedValue([{ identityId: IDENTITY, followers: 7 }])
  mockAmong.mockImplementation(async (_user: string, candidates: Array<{ community: number }>) => candidates.map((c) => row(c.community)))
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
  mockRedisSetNxEx.mockResolvedValue(true)
  mockRedisDel.mockResolvedValue(true)
})

describe('GET /api/communities/cards', () => {
  it('401 sans session, sans rien lire', async () => {
    const res = await cards({}, { user: null })
    expect(res.status).toBe(401)
    expect(mockCommunities).not.toHaveBeenCalled()
  })

  it('400 sur un paramètre inconnu', async () => {
    const res = await cards({ community: '6' })
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_VALIDATION')
  })

  it('200 : toutes les communautés de la version, triées par part de mon réseau, en un appel', async () => {
    const res = await cards()
    expect(res.status).toBeUndefined()
    expect(res.headers['Cache-Control']).toBe('private, no-store')
    expect(res.data.version).toEqual({ id: 3 })
    expect(res.data.cards.map((c: any) => [c.community, c.rank, c.share])).toEqual([
      [6, 1, 51], [5, 2, 20], [0, 3, 0], [10, 4, 0],
    ])
    const six = res.data.cards[0]
    expect(six.size).toBe(141_794)
    expect(six.post.uri).toBe('p6')
    expect(six.influencers[0]).toMatchObject({ identityId: IDENTITY, followers: 7 })
    // Un seul calcul de la part ; la liste commune et un post par communauté ; UN appel pour ce qui est à moi (189).
    expect(mockStats).toHaveBeenCalledTimes(1)
    expect(mockCandidates).toHaveBeenCalledTimes(4)
    expect(mockCandidates).toHaveBeenCalledWith(10, 16)
    expect(mockAmong).toHaveBeenCalledTimes(1)
    expect(mockAmong.mock.calls[0][0]).toBe('user-1')
    expect(mockAmong.mock.calls[0][1].map((c: any) => c.community).sort((a: number, b: number) => a - b)).toEqual([0, 5, 6, 10])
    expect(mockAmong.mock.calls[0][2]).toBe(8)
    expect(mockGetFeed).toHaveBeenCalledTimes(4)
  })

  it('sans réseau dans le graphe : par taille, sans rang', async () => {
    mockStats.mockResolvedValue({ data: { communities: [], totalFollowersInGraph: 0 }, error: null })
    const res = await cards()
    expect(res.data.cards.map((c: any) => [c.community, c.rank])).toEqual([[6, null], [0, null], [5, null], [10, null]])
  })

  it('ce qui est à moi est gardé 5 minutes par personne et par version ; le post reste dans son cache commun', async () => {
    await cards()
    const personal = mockRedisSet.mock.calls.find(([key]) => String(key).startsWith('community:cards:'))
    expect(personal?.[0]).toBe('community:cards:user-1:3')
    expect(personal?.[2]).toBe(300)
    const value = JSON.parse(personal?.[1])
    expect(value.shares).toContainEqual([6, 51])
    expect(JSON.stringify(value)).not.toContain('p6')
    // Le post : clé par version ET par numéro (C6).
    expect(mockRedisSet).toHaveBeenCalledWith('community:top_post:3:6', expect.any(String), 300)
    // La liste commune des comptes influents : une heure, par version et par communauté, sans personne (189).
    expect(mockRedisSet).toHaveBeenCalledWith('community:top_candidates:3:6', JSON.stringify([{ identityId: IDENTITY, followers: 7 }]), 3600)
  })

  it('en cache : ni la part ni les comptes influents ne sont relus', async () => {
    mockRedisGet.mockImplementation(async (key: string) =>
      key === 'community:cards:user-1:3'
        ? JSON.stringify({ shares: [[0, 1], [6, 2], [5, 3], [10, 4]], influencers: [[6, [{ id: 'x', followers: 1 }]]] })
        : null,
    )
    const res = await cards()
    expect(mockStats).not.toHaveBeenCalled()
    expect(mockCandidates).not.toHaveBeenCalled()
    expect(mockAmong).not.toHaveBeenCalled()
    expect(res.data.cards.map((c: any) => c.community)).toEqual([10, 5, 6, 0])
    expect(res.data.cards.find((c: any) => c.community === 6).influencers).toEqual([{ id: 'x', followers: 1 }])
  })

  it('un bloc en échec : la liste part quand même, et n’est pas gardée', async () => {
    // Sans la migration 189 : les fonctions n'existent pas.
    mockCandidates.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    mockGetFeed.mockRejectedValue(new Error('feed down'))
    const res = await cards()
    expect(res.status).toBeUndefined()
    expect(res.data.cards).toHaveLength(4)
    for (const c of res.data.cards) {
      expect(c.post).toBeNull()
      expect(c.influencers).toEqual([])
    }
    expect(mockRedisSet.mock.calls.some(([key]) => String(key).startsWith('community:cards:'))).toBe(false)
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('liste commune en cache : la base ne la recalcule pas, seul ce qui est à moi est relu', async () => {
    mockRedisGet.mockImplementation(async (key: string) =>
      key.startsWith('community:top_candidates:3:') ? JSON.stringify([{ identityId: IDENTITY, followers: 9 }]) : null,
    )
    const res = await cards()
    expect(mockCandidates).not.toHaveBeenCalled()
    expect(mockAmong).toHaveBeenCalledTimes(1)
    expect(mockAmong.mock.calls[0][1]).toContainEqual({ identityId: IDENTITY, followers: 9, community: 6 })
    expect(res.data.cards[0].influencers).toHaveLength(1)
  })

  it('ce qui est à moi en échec : la liste part sans comptes influents, rien de personnel gardé', async () => {
    mockAmong.mockRejectedValue(new Error('down'))
    const res = await cards()
    for (const c of res.data.cards) expect(c.influencers).toEqual([])
    expect(mockRedisSet.mock.calls.some(([key]) => String(key).startsWith('community:cards:'))).toBe(false)
    // La liste commune, elle, est bonne : gardée.
    expect(mockRedisSet.mock.calls.some(([key]) => String(key).startsWith('community:top_candidates:'))).toBe(true)
  })

  it('posts en cache : UNE requête de signalements pour toutes les communautés ; un post signalé depuis est recalculé (15/12/2026)', async () => {
    mockRedisGet.mockImplementation(async (key: string) => {
      const match = /^community:top_post:3:(\d+)$/.exec(key)
      return match ? JSON.stringify(post(`cached${match[1]}`, 1)) : null
    })
    // Le post gardé de la communauté 5 a été signalé depuis sa mise en cache.
    mockReportedByAnyone.mockImplementation(async (uris: string[]) => new Set(uris.filter((uri) => uri === 'cached5')))
    const res = await cards()
    const byCommunity = new Map(res.data.cards.map((c: any) => [c.community, c.post?.uri]))
    expect(byCommunity.get(6)).toBe('cached6')
    expect(byCommunity.get(0)).toBe('cached0')
    // Signalé : effacé et relu ; le mock de Redis rend encore le vieux post (gardé par un autre entre-temps) : revérifié, écarté.
    expect(mockRedisDel).toHaveBeenCalledWith('community:top_post:3:5')
    expect(mockRedisDel.mock.calls.filter(([key]) => String(key).startsWith('community:top_post:'))).toHaveLength(1)
    expect(byCommunity.get(5)).toBeUndefined()
    // Une requête pour les quatre posts gardés, pas une par communauté (plus celle du post relu).
    expect(mockReportedByAnyone).toHaveBeenCalledTimes(2)
    expect([...mockReportedByAnyone.mock.calls[0][0]].sort()).toEqual(['cached0', 'cached10', 'cached5', 'cached6'])
    expect(mockReportedByAnyone.mock.calls[1][0]).toEqual(['cached5'])
    expect(mockGetFeed).not.toHaveBeenCalled()
  })

  it('signalements illisibles : aucun post gardé n’est montré sans revérification, la liste part quand même', async () => {
    mockRedisGet.mockImplementation(async (key: string) => (key.startsWith('community:top_post:3:') ? JSON.stringify(post('cached', 1)) : null))
    mockReportedByAnyone.mockRejectedValue(new Error('down'))
    const res = await cards()
    expect(res.data.cards).toHaveLength(4)
    for (const c of res.data.cards) expect(c.post).toBeNull()
  })

  it('503 sans version en cours', async () => {
    mockCommunities.mockResolvedValue(null)
    const res = await cards()
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('a sa limite de débit', () => {
    expect(RATE_LIMIT_CONFIGS['/api/communities/cards']).toMatchObject({ maxRequests: 30, windowMs: 5 * 60 * 1000, identifier: 'userId' })
  })
})
