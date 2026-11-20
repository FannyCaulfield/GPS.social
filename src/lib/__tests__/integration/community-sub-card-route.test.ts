import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/communities/card?community=<C>&sub=<C.k> (C5) : la fiche d'une sous-communauté — sa
 * taille (route des sous-communautés), la part de mes abonnés et ses comptes influents (084), sans
 * post (19/10). Route et service réels ; middleware, catalogue, sous-communautés, stats,
 * repositories, Redis et logger mockés (`TEST_SKIP_DB=1`).
 */

const mockHas = vi.fn()
const mockClusters = vi.fn()
const mockCurrentVersion = vi.fn()
const mockSubStats = vi.fn()
const mockSubTopAccounts = vi.fn()
const mockTopAccounts = vi.fn()
const mockGetFeed = vi.fn()
const mockLogWarning = vi.fn()
const redisStore = new Map<string, string>()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { has: mockHas , hidden: async () => new Set<number>() } }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { clusters: mockClusters, currentVersion: mockCurrentVersion } }))
vi.mock('@/lib/services/searchService', () => ({ searchService: { communitySize: vi.fn() } }))
vi.mock('@/lib/services/feedService', () => ({ feedService: { getFeed: mockGetFeed } }))
vi.mock('@/lib/services/feedReportService', () => ({ feedReportService: { reportedByAnyoneAmong: vi.fn(async () => new Set()) } }))
// Les icônes LinkedIn / YouTube des lignes : testées dans search-route.test.ts.
vi.mock('@/lib/services/searchRowNetworks', async () => {
  const { toSearchAccount } = await import('@/lib/v3/search')
  return { toSearchAccountsWithNetworks: async (_user: string, rows: any[]) => rows.map(toSearchAccount) }
})
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({
  pgSearchRepository: { communityTopAccounts: mockTopAccounts, subCommunityTopAccounts: mockSubTopAccounts },
}))
vi.mock('@/lib/repositories/network/pg-matching-hash-repository', () => ({
  pgMatchingHashRepository: { getFollowerSubCommunityStats: mockSubStats, getFollowerCommunityStats: vi.fn() },
}))
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: vi.fn(async () => 'fp') },
}))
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
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function card(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/communities/card/route')
  return (GET as any)(request(params), {}, session)
}

const row = {
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Martin', avatar_url: null, community: 1, relation: null,
  accounts: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [] },
  handle: 'martin.bsky.social', handle_network: 'bluesky', level: 'graph', common_relations: null, followers: 7,
}

beforeEach(() => {
  vi.clearAllMocks()
  redisStore.clear()
  mockHas.mockImplementation(async (community: number) => community >= 0 && community <= 17)
  mockCurrentVersion.mockResolvedValue({ id: 4, calculatedAt: '2026-07-22T00:00:00.000Z' })
  mockClusters.mockResolvedValue({
    version: { id: 4, calculatedAt: '2026-07-22T00:00:00.000Z' },
    clusters: [
      { key: '1.1', community: 1, size: 19_823, noise: 10, cx: 0.5, cy: 0.5, r: 0.03 },
      { key: '1.10', community: 1, size: 900, noise: 0, cx: 0.6, cy: 0.5, r: 0.01 },
    ],
    noise: [],
    noiseCell: 1 / 64,
    estimated: 0,
  })
  // Mes abonnés : 40 dans 1.1, 10 dans le bruit de la 1, 50 ailleurs (total 100).
  mockSubStats.mockResolvedValue([
    { community: 1, sub: '1.1', count: 40 },
    { community: 1, sub: null, count: 10 },
    { community: 2, sub: '2.0', count: 50 },
  ])
  mockSubTopAccounts.mockResolvedValue([row])
})

describe('GET /api/communities/card — une sous-communauté (C5)', () => {
  it('sa taille, la part de mes abonnés (sur le même total que les communautés), ses comptes influents, pas de post', async () => {
    const res = await card({ community: '1', sub: '1.1' })
    expect(res.status ?? 200).toBe(200)
    expect(res.data).toMatchObject({ community: 1, sub: '1.1', size: 19_823, share: 40, post: null })
    expect(res.data.influencers).toHaveLength(1)
    expect(res.data.influencers[0]).toMatchObject({ followers: 7 })
    expect(mockSubTopAccounts).toHaveBeenCalledWith('user-1', '1.1', 8)
    // Le post d'une sous-communauté : un prochain chantier — le feed n'est pas lu.
    expect(mockGetFeed).not.toHaveBeenCalled()
    expect(mockTopAccounts).not.toHaveBeenCalled()
  })

  it('400 : clé illisible, d’une autre communauté, ou absente de la version en cours', async () => {
    for (const params of [
      { community: '1', sub: '1' },
      { community: '1', sub: '1.1.1' },
      { community: '2', sub: '1.1' },
      { community: '1', sub: '1.99' },
    ]) {
      const res = await card(params)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockSubTopAccounts).not.toHaveBeenCalled()
  })

  it('sous-communautés illisibles : 400, sans rien lire d’autre', async () => {
    mockClusters.mockRejectedValue(new Error('down'))
    expect((await card({ community: '1', sub: '1.1' })).status).toBe(400)
    expect(mockSubStats).not.toHaveBeenCalled()
  })

  it('sans 084 : la fiche part sans la part ni les comptes influents', async () => {
    mockSubStats.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    mockSubTopAccounts.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    const res = await card({ community: '1', sub: '1.10' })
    expect(res.data).toMatchObject({ community: 1, sub: '1.10', size: 900, share: null, post: null, influencers: [] })
    expect(mockLogWarning).toHaveBeenCalled()
  })

  it('la part est gardée 10 min par version, personne et empreinte des jobs', async () => {
    await card({ community: '1', sub: '1.1' })
    expect(redisStore.has('graph:followers-sub-communities:4:user-1:fp')).toBe(true)
    mockSubStats.mockClear()
    await card({ community: '1', sub: '1.1' })
    expect(mockSubStats).not.toHaveBeenCalled()
  })
})
