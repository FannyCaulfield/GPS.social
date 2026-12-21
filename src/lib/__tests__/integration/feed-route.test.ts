import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { ERROR_RECOVERY } from '@/lib/api-errors-recovery'
import { verifyFeedAuthorProof } from '@/lib/services/feedAuthorProof'
import { feedAuthorLookup } from '@/lib/v3/feedAuthor'

/**
 * GET /api/contents/feed, /community et /communities — les routes qui servent le feed (F6).
 * Routes, service et client du service réels ; middleware, lecture du graphe, Redis, état des
 * actions (F10), logger et `fetch` mockés (`TEST_SKIP_DB=1`). Rien ne parle au service feed. La
 * règle de la communauté (185, `network.member_place`) est testée sur vraie base dans
 * pg-member-place.test.ts. `NextResponse.json` est mocké par setup.ts : la réponse
 * est `{ data, status? }` (pas de `status` = 200).
 */

const mockResolveCommunity = vi.fn()
const mockCatalog = vi.fn()
const mockCurrentVersion = vi.fn()
/** Le catalogue de la version en cours (C6) pour ces numéros. */
const catalogOf = (ids: number[]) => ({ version: 3, communities: ids.map((id) => ({ id, name: { fr: `C${id}`, en: `C${id}` }, hue: id % 12 })) })
const mockStatesFor = vi.fn()
const mockListReported = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockFetch = vi.fn()
const mockVideoAuthors = vi.fn()
const mockPublicAuthors = vi.fn()
const mockFeedAuthors = vi.fn()
const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }
/** Le choix des certificateurs de la lectrice (200, 21/12) : le défaut, sauf mention. */
const mockCertifierFilter = vi.fn()

const mockListBookmarks = vi.fn()
vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
// L'empreinte des jobs (185 : dans la clé de ma communauté).
const mockFingerprint = vi.fn(async () => 'fp')
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: () => mockFingerprint() },
}))
vi.mock('@/lib/repositories/graph/pg-viewer-community-repository', () => ({
  pgViewerCommunityRepository: { resolveViewerCommunity: mockResolveCommunity },
}))
vi.mock('@/lib/services/feedActionService', () => ({
  feedActionService: { statesFor: mockStatesFor },
}))
vi.mock('@/lib/repositories/network/pg-feed-bookmarks-repository', () => ({
  pgFeedBookmarksRepository: { listForUris: mockListBookmarks },
}))
vi.mock('@/lib/repositories/network/pg-feed-reports-repository', () => ({
  pgFeedReportsRepository: { create: vi.fn(), listReportedUris: mockListReported },
}))
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({
  pgVideoAuthorRepository: { findByXUsernames: mockVideoAuthors, findPublicAccountsByIds: mockPublicAuthors },
}))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: {
  current: mockCatalog,
  // 159 : les numéros masqués, lus dans le catalogue simulé.
  hidden: async () => new Set<number>(((await mockCatalog()) as { hidden?: number[] } | null)?.hidden ?? []),
} }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockCurrentVersion, feedAuthors: mockFeedAuthors } }))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))
vi.mock('@/lib/log_utils', () => ({ default: log }))
vi.mock('@/lib/services/certifierService', () => ({
  certifierFilterOf: (...args: unknown[]) => mockCertifierFilter(...args),
  collectedMemberProofs: async () => [],
  collectedPublicAccountProofs: async () => [],
}))

const SESSION = { user: { id: 'user-1' } }
// La preuve de chaque auteur servi est signée avec le secret de NextAuth.
process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'
const SECRET = 'secret-de-lecture-a-ne-jamais-journaliser'
const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const STATUS = 'https://mamot.fr/@mediapart/113000000000000042'

const BLUESKY_POST = {
  platform: 'bluesky', uri: AT_URI, url: 'https://bsky.app/profile/mediapart.fr/post/3lpost', handle: 'mediapart.fr',
  display_name: 'Mediapart', text: 'Un article', created_at: '2026-10-06T11:07:21Z',
  likes: 12, reposts: 3, replies: 1, score: 1759748841,
  twin: { platform: 'mastodon', uri: STATUS, url: STATUS },
}
const MASTODON_POST = {
  platform: 'mastodon', uri: 'https://piaille.fr/@ldh/114', url: 'https://piaille.fr/@ldh/114', handle: 'ldh@piaille.fr',
  text: '<p>L&#39;appel</p>', created_at: '2026-10-06T10:00:00Z', likes: 0, reposts: 0, replies: 0, score: 1,
}

/** Une vidéo YouTube d'une personne morale (`feed_item` du service, Y1). */
const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const VIDEO = {
  platform: 'youtube', uri: VIDEO_URL, url: VIDEO_URL, handle: 'FRANCE24', display_name: 'FRANCE 24',
  text: 'Le journal', created_at: '2026-10-06T10:30:00Z', likes: 0, reposts: 0, replies: 0, score: 2, views: 4321,
  media: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', type: 'video/youtube' }],
}

const request = (query: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(query) } })

async function getFeed(query: Record<string, string> = {}, session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/feed/route')
  return (GET as any)(request(query), {}, session)
}
async function getCommunity(session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/community/route')
  return (GET as any)(request(), {}, session)
}
async function getCommunities(session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/communities/route')
  return (GET as any)(request(), {}, session)
}

function service(status: number, body: unknown, headers: Record<string, string> = {}) {
  mockFetch.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
  })
}

/** Les paramètres du dernier appel au service. */
const sent = () => Object.fromEntries(new URL(mockFetch.mock.calls.at(-1)![0]).searchParams)
/** La lectrice envoyée au service : en-tête de requête `X-Feed-Viewer-Id` (F15 C1), jamais l'URL. */
const sentViewer = () => mockFetch.mock.calls.at(-1)![1].headers['X-Feed-Viewer-Id']

beforeEach(() => {
  vi.stubEnv('FEED_API_URL', 'https://feed.example.org')
  vi.stubEnv('FEED_READ_SECRET', SECRET)
  vi.stubGlobal('fetch', mockFetch)
  for (const mock of [mockResolveCommunity, mockCatalog, mockCurrentVersion, mockStatesFor, mockListReported, mockRedisGet, mockRedisSet, mockFetch, mockVideoAuthors, mockPublicAuthors, mockFeedAuthors, mockCertifierFilter, ...Object.values(log)]) {
    mock.mockReset()
  }
  mockCertifierFilter.mockResolvedValue({ hidden: new Set(), shown: new Set() })
  mockVideoAuthors.mockResolvedValue([])
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
  mockStatesFor.mockResolvedValue({})
  mockListBookmarks.mockResolvedValue([])
  mockListReported.mockResolvedValue([])
  mockResolveCommunity.mockResolvedValue(3)
  mockCatalog.mockResolvedValue(catalogOf([0, 1, 2, 3, 4]))
  mockCurrentVersion.mockResolvedValue({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('GET /api/contents/feed', () => {
  it('401 sans session, aucun appel au service', async () => {
    const response = await getFeed({}, null)
    expect(response.status).toBe(401)
    expect((response.data).code).toBe('ERR_AUTH_REQUIRED')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('Personnel par défaut : viewer = la session, fallback, 200 posts', async () => {
    service(200, [BLUESKY_POST, MASTODON_POST], {
      'X-Feed-Viewer': 'follows', 'X-Feed-Computed-At': '2026-10-06T11:09:17Z', 'X-Feed-Window-Posts': '1803',
    })
    const response = await getFeed()
    expect(response.status ?? 200).toBe(200)
    expect(sent()).toEqual({ limit: '200', fallback: '1' })
    expect(sentViewer()).toBe('user-1')

    const body = response.data
    expect(body.mode).toBe('personal')
    expect(body.meta).toEqual({
      served: 'personal', fallbackReason: null, community: null,
      computedAt: '2026-10-06T11:09:17Z', windowPosts: 1803, snapshot: false,
    })
    expect(body.posts).toHaveLength(2)
    expect(body.posts[0]).toMatchObject({ platform: 'bluesky', uri: AT_URI, displayName: 'Mediapart', createdAt: '2026-10-06T11:07:21Z' })
    expect(body.posts[0]).not.toHaveProperty('score')
    expect(body.posts[0]).not.toHaveProperty('created_at')
    // Le HTML d'un post Mastodon est nettoyé par la route.
    expect(body.posts[1].text).toBe("L'appel")
    expect(body.posts[1].twin).toBeNull()
    // Chaque auteur servi porte sa preuve, à cette personne (sa carte ne s'ouvre qu'avec elle).
    const lookup = feedAuthorLookup('bluesky', AT_URI, body.posts[0].handle)!
    expect(verifyFeedAuthorProof(body.posts[0].authorProof, 'user-1', lookup)).toBe(true)
    expect(verifyFeedAuthorProof(body.posts[0].authorProof, 'user-2', lookup)).toBe(false)
    expect(body.posts[1].authorProof).toMatch(/^\d+\.[0-9a-f]{64}$/)
  })

  it.each(['viewer', 'limit', 'fallback', 'sub_community', 'platform'])('paramètre %s refusé : 400, aucun appel au service', async name => {
    const response = await getFeed({ mode: 'personal', [name]: '1' })
    expect(response.status).toBe(400)
    expect((response.data).code).toBe('ERR_SRV_VALIDATION')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  describe('positions=1 (desktop, DK4) : la place des auteurs sur la carte', () => {
    const PLACES = { version: 3, authors: { 'b:did:plc:abcdefghijklmnopqrstuvwx': { x: 0.4, y: 0.6, community: 2, sub: '2.1' } } }

    it('sans le paramètre (mobile) : aucune lecture de plus, pas de clé `positions`', async () => {
      service(200, [BLUESKY_POST, MASTODON_POST])
      const body = (await getFeed()).data
      expect(body).not.toHaveProperty('positions')
      expect(mockFeedAuthors).not.toHaveBeenCalled()
    })

    it('avec : les places rendues par le service, pour la session et les posts servis seulement', async () => {
      mockListReported.mockResolvedValue([MASTODON_POST.uri])
      mockFeedAuthors.mockResolvedValue(PLACES)
      service(200, [BLUESKY_POST, MASTODON_POST])
      const body = (await getFeed({ mode: 'global', positions: '1' })).data
      expect(body.positions).toEqual(PLACES)
      expect(mockFeedAuthors).toHaveBeenCalledTimes(1)
      const [user, posts] = mockFeedAuthors.mock.calls[0]
      expect(user).toBe('user-1')
      // Le post signalé n'est pas servi : son auteur n'est pas cherché.
      expect(posts.map((post: any) => post.uri)).toEqual([AT_URI])
      // Le paramètre ne part pas au service feed.
      expect(sent()).not.toHaveProperty('positions')
    })

    it('lecture en échec : jamais bloquant, le feed est servi avec `positions: null`', async () => {
      mockFeedAuthors.mockRejectedValue(new Error('canceling statement due to statement timeout'))
      service(200, [BLUESKY_POST, MASTODON_POST])
      const response = await getFeed({ positions: '1' })
      expect(response.status ?? 200).toBe(200)
      expect(response.data.posts).toHaveLength(2)
      expect(response.data.positions).toBeNull()
      expect(log.logWarning).toHaveBeenCalledWith('Service', 'feedService.getFeed', expect.stringContaining('Feed author positions unavailable'), 'user-1')
    })

    it.each(['0', 'true', '2'])('positions=%s refusé : 400, aucun appel au service', async value => {
      const response = await getFeed({ positions: value })
      expect(response.status).toBe(400)
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })

  it('un viewer passé en paramètre ne remplace jamais celui de la session', async () => {
    await getFeed({ viewer: 'user-2' })
    expect(mockFetch).not.toHaveBeenCalled()
    service(200, [])
    await getFeed({ mode: 'personal' }, { user: { id: 'user-9' } })
    expect(sentViewer()).toBe('user-9')
    expect(sent().viewer).toBeUndefined()
  })

  it.each([
    [{ mode: 'autre' }],
    [{ mode: 'community', community: '-1' }],
    [{ mode: 'community', community: '3.14' }],
    [{ mode: 'community', community: '' }],
    [{ mode: 'global', community: '3' }],
    [{ community: '3' }],
  ])('validation : %o → 400', async query => {
    const response = await getFeed(query as Record<string, string>)
    expect(response.status).toBe(400)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it.each(['no_posts', 'no_consent', 'empty'])('Personnel vide (%s) : le Global est servi, la raison est dite', async reason => {
    service(200, [BLUESKY_POST], { 'X-Feed-Viewer': reason, 'X-Feed-Fallback': 'global' })
    const body = (await getFeed({ mode: 'personal' })).data
    expect(body.mode).toBe('personal')
    expect(body.meta.served).toBe('global')
    expect(body.meta.fallbackReason).toBe(reason)
    expect(body.posts).toHaveLength(1)
  })

  it('Global : aucun paramètre de personne envoyé au service', async () => {
    service(200, [BLUESKY_POST], { 'X-Feed-Computed-At': '2026-10-06T11:03:55Z' })
    const body = (await getFeed({ mode: 'global' })).data
    expect(sent()).toEqual({ limit: '200' })
    expect(sentViewer()).toBeUndefined()
    expect(body.meta).toMatchObject({ served: 'global', fallbackReason: null, community: null })
    expect(mockResolveCommunity).not.toHaveBeenCalled()
  })

  it('Communauté demandée : son id, sans viewer ni fallback ; ma communauté n’est pas lue', async () => {
    service(200, [BLUESKY_POST], { 'X-Feed-Community': 'ranked' })
    const body = (await getFeed({ mode: 'community', community: '6' })).data
    expect(sent()).toEqual({ limit: '200', community: '6' })
    expect(sentViewer()).toBeUndefined()
    expect(body.meta).toMatchObject({ served: 'community', fallbackReason: null, community: { id: 6, state: 'ranked' } })
    expect(mockResolveCommunity).not.toHaveBeenCalled()
  })

  it('Communauté 0 et un id hors de toute table (11) sont servis : aucun numéro en dur', async () => {
    service(200, [], { 'X-Feed-Community': 'empty' })
    await getFeed({ mode: 'community', community: '0' })
    expect(sent().community).toBe('0')
    const response = await getFeed({ mode: 'community', community: '11' })
    expect(response.status ?? 200).toBe(200)
    expect((response.data).meta.community).toEqual({ id: 11, state: 'empty' })
  })

  it('Communauté sans id : la mienne', async () => {
    service(200, [BLUESKY_POST], { 'X-Feed-Community': 'ranked' })
    const body = (await getFeed({ mode: 'community' })).data
    expect(mockResolveCommunity).toHaveBeenCalledWith('user-1')
    expect(sent()).toEqual({ limit: '200', community: '3' })
    expect(body.meta.community).toEqual({ id: 3, state: 'ranked' })
  })

  it('Communauté sans id et sans communauté : le Global, no_community', async () => {
    mockResolveCommunity.mockResolvedValue(null)
    service(200, [BLUESKY_POST])
    const body = (await getFeed({ mode: 'community' })).data
    expect(sent()).toEqual({ limit: '200' })
    expect(body.meta).toMatchObject({ served: 'global', fallbackReason: 'no_community', community: null })
  })

  it('159 : ma communauté masquée = sans communauté (le Global) ; une masquée demandée par son id = comme aucune', async () => {
    mockCatalog.mockResolvedValue({ ...catalogOf([0, 1, 2, 4]), hidden: [3] })
    service(200, [BLUESKY_POST])
    expect((await getFeed({ mode: 'community' })).data.meta).toMatchObject({ served: 'global', fallbackReason: 'no_community', community: null })
    expect(sent()).toEqual({ limit: '200' })

    mockResolveCommunity.mockResolvedValue(1)
    service(200, [BLUESKY_POST], { 'X-Feed-Community': 'ranked' })
    expect((await getFeed({ mode: 'community', community: '3' })).data.meta.community).toEqual({ id: 1, state: 'ranked' })
  })

  it('Communauté sans post récent : liste vide et son état, pas de repli', async () => {
    service(200, [], { 'X-Feed-Community': 'members' })
    const body = (await getFeed({ mode: 'community', community: '7' })).data
    expect(body.posts).toEqual([])
    expect(body.meta).toMatchObject({ served: 'community', fallbackReason: null, community: { id: 7, state: 'members' } })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('réponse de secours : snapshot = true', async () => {
    service(200, [BLUESKY_POST], { 'X-Feed-Source': 'snapshot' })
    expect(((await getFeed({ mode: 'global' })).data).meta.snapshot).toBe(true)
  })

  it('état des actions : demandé pour les posts ET leurs jumeaux, posé sur chacun', async () => {
    mockStatesFor.mockResolvedValue({
      [AT_URI]: { liked: true, reposted: false },
      [STATUS]: { liked: false, reposted: true },
    })
    service(200, [BLUESKY_POST, MASTODON_POST])
    const body = (await getFeed({ mode: 'global' })).data

    expect(mockStatesFor).toHaveBeenCalledWith('user-1', [AT_URI, STATUS, MASTODON_POST.uri])
    expect(body.posts[0].actions).toEqual({ liked: true, reposted: false })
    expect(body.posts[0].twin).toEqual({ platform: 'mastodon', uri: STATUS, url: STATUS, actions: { liked: false, reposted: true }, bookmarked: false })
    expect(body.posts[1].actions).toEqual({ liked: false, reposted: false })
  })

  it('signets (167) : lus pour les posts, les jumeaux et les vidéos, posés sur chacun ; jamais bloquant', async () => {
    mockListBookmarks.mockResolvedValue([STATUS])
    service(200, [BLUESKY_POST, MASTODON_POST])
    const body = (await getFeed({ mode: 'global' })).data
    expect(mockListBookmarks).toHaveBeenCalledWith('user-1', [AT_URI, STATUS, MASTODON_POST.uri])
    expect(body.posts[0].bookmarked).toBe(false)
    expect(body.posts[0].twin.bookmarked).toBe(true)

    mockListBookmarks.mockRejectedValue(new Error('relation "network.feed_bookmarks" does not exist'))
    service(200, [BLUESKY_POST])
    const served = (await getFeed({ mode: 'global' })).data
    expect(served.posts).toHaveLength(1)
    expect(served.posts[0].bookmarked).toBe(false)
  })

  it('état des actions en échec : jamais bloquant, posts servis avec des boutons vides', async () => {
    mockStatesFor.mockRejectedValue(new Error('relation network.feed_actions does not exist'))
    service(200, [BLUESKY_POST])
    const response = await getFeed({ mode: 'global' })
    expect(response.status ?? 200).toBe(200)
    expect((response.data).posts[0].actions).toEqual({ liked: false, reposted: false })
    expect(log.logWarning).toHaveBeenCalled()
  })

  it('liste vide : l’état des actions n’est pas lu', async () => {
    service(200, [])
    await getFeed({ mode: 'global' })
    expect(mockStatesFor).not.toHaveBeenCalled()
  })

  it('post signalé par la session (F15 C2a) : absent pour elle, présent pour une autre', async () => {
    mockListReported.mockImplementation(async (userId: string) => (userId === 'user-1' ? [MASTODON_POST.uri] : []))
    service(200, [BLUESKY_POST, MASTODON_POST])

    const mine = (await getFeed({ mode: 'global' })).data
    expect(mockListReported).toHaveBeenCalledWith('user-1', [AT_URI, STATUS, MASTODON_POST.uri])
    expect(mine.posts.map((post: any) => post.uri)).toEqual([AT_URI])

    const hers = (await getFeed({ mode: 'global' }, { user: { id: 'user-2' } })).data
    expect(hers.posts.map((post: any) => post.uri)).toEqual([AT_URI, MASTODON_POST.uri])
  })

  it('vidéo YouTube signalée par la session : absente pour elle, présente pour une autre', async () => {
    mockListReported.mockImplementation(async (userId: string) => (userId === 'user-1' ? [VIDEO_URL] : []))
    service(200, [VIDEO, BLUESKY_POST])

    const mine = (await getFeed({ mode: 'global' })).data
    expect(mockListReported).toHaveBeenCalledWith('user-1', [VIDEO_URL, AT_URI, STATUS])
    expect(mine.posts.map((post: any) => post.uri)).toEqual([AT_URI])

    const hers = (await getFeed({ mode: 'global' }, { user: { id: 'user-2' } })).data
    expect(hers.posts.map((post: any) => post.uri)).toEqual([VIDEO_URL, AT_URI])
  })

  it('jumeau signalé : le post qui le porte est caché aussi', async () => {
    mockListReported.mockResolvedValue([STATUS])
    service(200, [BLUESKY_POST, MASTODON_POST])
    const body = (await getFeed({ mode: 'global' })).data
    expect(body.posts.map((post: any) => post.uri)).toEqual([MASTODON_POST.uri])
  })

  it('lecture des signalements en échec (061 absente) : jamais bloquant, le feed est servi entier', async () => {
    mockListReported.mockRejectedValue(new Error('relation "network.feed_reports" does not exist'))
    service(200, [BLUESKY_POST, MASTODON_POST])
    const response = await getFeed({ mode: 'global' })
    expect(response.status ?? 200).toBe(200)
    expect(response.data.posts).toHaveLength(2)
    expect(log.logWarning).toHaveBeenCalled()
  })

  it('posts et vidéos YouTube (Y3) : tous servis, dans l’ordre du service ; l’état des actions sans les vidéos', async () => {
    const second = { ...VIDEO, uri: `${VIDEO_URL}2`, url: `${VIDEO_URL}2`, handle: undefined }
    service(200, [VIDEO, BLUESKY_POST, second, MASTODON_POST], { 'X-Feed-Window-Posts': '1941' })
    const body = (await getFeed({ mode: 'community', community: '1' })).data

    expect(body.posts.map((post: any) => post.uri)).toEqual([VIDEO_URL, AT_URI, `${VIDEO_URL}2`, MASTODON_POST.uri])
    expect(body.posts[0]).toMatchObject({
      platform: 'youtube', url: VIDEO_URL, displayName: 'FRANCE 24', text: 'Le journal', twin: null, avatarUrl: null, views: 4321,
      media: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', alt: null, type: 'video/youtube' }],
    })
    expect(body.posts[2].handle).toBe('')
    expect(mockStatesFor).toHaveBeenCalledWith('user-1', [AT_URI, STATUS, MASTODON_POST.uri])
    expect(body.meta.windowPosts).toBe(1941)
    expect(log.logWarning).not.toHaveBeenCalled()
  })

  it('la carte de la personne morale : la clé posée d’après le pseudo X, une lecture pour la page', async () => {
    mockVideoAuthors.mockResolvedValue([{ username: 'france24', twitter_id: '1234567', identity_id: null }])
    service(200, [VIDEO, { ...VIDEO, uri: `${VIDEO_URL}2`, url: `${VIDEO_URL}2`, handle: '@France24' }, { ...VIDEO, uri: `${VIDEO_URL}3`, url: `${VIDEO_URL}3`, handle: 'autre' }, BLUESKY_POST])
    const body = (await getFeed({ mode: 'global' })).data
    expect(mockVideoAuthors).toHaveBeenCalledTimes(1)
    expect(mockVideoAuthors).toHaveBeenCalledWith(['france24', 'autre'])
    expect(body.posts.map((post: any) => post.authorKey)).toEqual(['x:1234567', 'x:1234567', null, undefined])
  })

  it('personnes morales illisibles : jamais bloquant, vidéos servies sans clé', async () => {
    mockVideoAuthors.mockRejectedValue(new Error('permission denied for table public_accounts'))
    service(200, [VIDEO])
    const response = await getFeed({ mode: 'global' })
    expect(response.status ?? 200).toBe(200)
    expect(response.data.posts[0].authorKey).toBeNull()
    expect(log.logWarning).toHaveBeenCalled()
  })

  it('sans vidéo : les personnes morales ne sont pas lues', async () => {
    service(200, [BLUESKY_POST])
    await getFeed({ mode: 'global' })
    expect(mockVideoAuthors).not.toHaveBeenCalled()
    expect(mockPublicAuthors).not.toHaveBeenCalled()
  })

  it('le post d’une personne morale (service 029, 13/11) : la clé de sa carte, jamais son id', async () => {
    const PA = 'aaaaaaaa-0000-4000-8000-000000000001'
    const IDENTITY = '00000000-0000-4000-8000-000000000001'
    mockPublicAuthors.mockResolvedValue([{ id: PA, username: 'mediapart', twitter_id: '1234567', identity_id: IDENTITY }])
    service(200, [{ ...BLUESKY_POST, public_account_id: PA.toUpperCase() }, MASTODON_POST, { ...BLUESKY_POST, uri: `${AT_URI}2`, public_account_id: 'pas-un-uuid' }])
    const body = (await getFeed({ mode: 'global' })).data
    expect(mockPublicAuthors).toHaveBeenCalledTimes(1)
    expect(mockPublicAuthors).toHaveBeenCalledWith([PA])
    expect(body.posts.map((post: any) => post.authorKey)).toEqual([`i:${IDENTITY}`, undefined, undefined])
    expect(JSON.stringify(body)).not.toContain(PA)
  })

  it('personnes morales des posts illisibles : jamais bloquant, posts servis sans clé', async () => {
    mockPublicAuthors.mockRejectedValue(new Error('permission denied for table public_accounts'))
    service(200, [{ ...BLUESKY_POST, public_account_id: 'aaaaaaaa-0000-4000-8000-000000000001' }])
    const response = await getFeed({ mode: 'global' })
    expect(response.status ?? 200).toBe(200)
    expect(response.data.posts[0].authorKey).toBeUndefined()
    expect(log.logWarning).toHaveBeenCalled()
  })

  it('que des vidéos : servies, l’état des actions n’est pas lu', async () => {
    service(200, [VIDEO])
    const body = (await getFeed({ mode: 'global' })).data
    expect(body.posts).toHaveLength(1)
    expect(mockStatesFor).not.toHaveBeenCalled()
  })

  it('un post d’une plateforme inconnue (tiktok) est toujours écarté et signalé', async () => {
    service(200, [{ ...VIDEO, platform: 'tiktok' }, BLUESKY_POST])
    const body = (await getFeed({ mode: 'global' })).data
    expect(body.posts.map((post: any) => post.uri)).toEqual([AT_URI])
    expect(log.logWarning).toHaveBeenCalled()
  })

  it('un post sans uri est écarté et signalé, les autres sont servis', async () => {
    service(200, [{ ...BLUESKY_POST, uri: undefined }, MASTODON_POST])
    const body = (await getFeed({ mode: 'global' })).data
    expect(body.posts.map((post: any) => post.uri)).toEqual([MASTODON_POST.uri])
    expect(log.logWarning).toHaveBeenCalled()
  })

  it.each([
    ['503 feed_unavailable', () => service(503, { detail: 'feed_unavailable' })],
    ['500', () => service(500, {})],
    ['délai dépassé', () => mockFetch.mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))],
    ['coupure', () => mockFetch.mockRejectedValue(new TypeError('fetch failed'))],
  ])('service injoignable (%s) → 503 ERR_FEED_SERVICE_UNAVAILABLE, à réessayer', async (_label, arrange) => {
    arrange()
    const response = await getFeed({ mode: 'global' })
    expect(response.status).toBe(503)
    expect((response.data).code).toBe('ERR_FEED_SERVICE_UNAVAILABLE')
    expect(ERROR_RECOVERY.ERR_FEED_SERVICE_UNAVAILABLE).toBe('retry')
  })

  it.each([
    ['FEED_API_URL absente', () => vi.stubEnv('FEED_API_URL', '')],
    ['FEED_READ_SECRET absent', () => vi.stubEnv('FEED_READ_SECRET', '')],
    ['Bearer refusé (401)', () => service(401, { detail: 'invalid bearer token' })],
    ['appel refusé (422)', () => service(422, { detail: [] })],
  ])('service mal configuré (%s) → 500 ERR_SRV_INTERNAL, journalisé, sans le secret', async (_label, arrange) => {
    arrange()
    const response = await getFeed({ mode: 'global' })
    expect(response.status).toBe(500)
    const body = response.data
    expect(body.code).toBe('ERR_SRV_INTERNAL')
    expect(log.logError).toHaveBeenCalled()
    expect(JSON.stringify([body, log.logError.mock.calls, log.logWarning.mock.calls])).not.toContain(SECRET)
  })

  it('lecture de ma communauté en échec (mode Communauté sans id) → 500, aucun appel au service', async () => {
    mockResolveCommunity.mockRejectedValue(new Error('boom'))
    const response = await getFeed({ mode: 'community' })
    expect(response.status).toBe(500)
    expect((response.data).code).toBe('ERR_SRV_INTERNAL')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  describe('verified=1 : le feed « vérifiés » (08/12), filtré par le service', () => {
    it('Global filtré : verified=1 relayé, meta.verified, le compteur des seuls auteurs vérifiés', async () => {
      service(200, [BLUESKY_POST], { 'X-Feed-Verified': '1', 'X-Feed-Window-Posts': '42' })
      const body = (await getFeed({ mode: 'global', verified: '1' })).data
      expect(sent()).toEqual({ limit: '200', verified: '1' })
      expect(body.meta).toMatchObject({ served: 'global', verified: true, windowPosts: 42 })
      expect(body.posts).toHaveLength(1)
    })

    it('« Mes abonnements » filtré : jamais de repli sur le Global (pas de fallback), liste vide servie telle quelle', async () => {
      service(200, [], { 'X-Feed-Verified': '1', 'X-Feed-Viewer': 'follows' })
      const body = (await getFeed({ verified: '1' })).data
      expect(sent()).toEqual({ limit: '200', verified: '1' })
      expect(sentViewer()).toBe('user-1')
      expect(body.posts).toEqual([])
      expect(body.meta).toMatchObject({ served: 'personal', fallbackReason: null, verified: true })
    })

    it('Communauté filtrée : son id et verified=1', async () => {
      service(200, [BLUESKY_POST], { 'X-Feed-Verified': '1', 'X-Feed-Community': 'ranked' })
      const body = (await getFeed({ mode: 'community', community: '6', verified: '1' })).data
      expect(sent()).toEqual({ limit: '200', community: '6', verified: '1' })
      expect(body.meta).toMatchObject({ served: 'community', community: { id: 6, state: 'ranked' }, verified: true })
    })

    it('un service qui ne sait pas filtrer (pas de X-Feed-Verified) : 503 ERR_FEED_FILTER_UNAVAILABLE, jamais le feed entier', async () => {
      service(200, [BLUESKY_POST, MASTODON_POST], { 'X-Feed-Window-Posts': '1803' })
      const response = await getFeed({ mode: 'global', verified: '1' })
      expect(response.status).toBe(503)
      expect(response.data.code).toBe('ERR_FEED_FILTER_UNAVAILABLE')
      expect(ERROR_RECOVERY.ERR_FEED_FILTER_UNAVAILABLE).toBe('retry')
      expect(response.data).not.toHaveProperty('posts')
    })

    it('les certificateurs (21/12) : qui a coché un autre émetteur lit « tous » ; les auteurs sans badge chez elle partent', async () => {
      mockCertifierFilter.mockResolvedValue({ hidden: new Set(), shown: new Set(['did:plc:durcipmx2rwgzzagbiumobs5']) })
      service(200, [BLUESKY_POST, MASTODON_POST], { 'X-Feed-Verified': 'all' })
      const body = (await getFeed({ mode: 'global', verified: '1' })).data
      expect(sent()).toEqual({ limit: '200', verified: '1', verified_tier: 'all' })
      // Aucun des deux auteurs n'a de badge chez elle (pas de preuve lue ici) : la liste sort vide.
      expect(body.posts).toEqual([])
      expect(body.meta).toMatchObject({ verified: true })
    })

    it('les certificateurs : un service d’avant 042 sert les « reconnus » (X-Feed-Verified: 1), accepté et noté', async () => {
      mockCertifierFilter.mockResolvedValue({ hidden: new Set(), shown: new Set(['did:plc:durcipmx2rwgzzagbiumobs5']) })
      service(200, [], { 'X-Feed-Verified': '1' })
      const response = await getFeed({ mode: 'global', verified: '1' })
      expect(response.status).toBeUndefined()
      expect(log.logWarning).toHaveBeenCalledWith('FeedApi', 'fetchFeed', 'Feed service served the trusted verified ranking (verified_tier ignored)', 'system', expect.anything())
    })

    it('les certificateurs : avec le défaut, ni « tous » ni retrait ; sans verified, le choix n’est pas lu', async () => {
      service(200, [BLUESKY_POST], { 'X-Feed-Verified': '1' })
      const body = (await getFeed({ mode: 'global', verified: '1' })).data
      expect(sent()).toEqual({ limit: '200', verified: '1' })
      expect(body.posts).toHaveLength(1)
      mockCertifierFilter.mockClear()
      service(200, [BLUESKY_POST], {})
      await getFeed({ mode: 'global' })
      expect(mockCertifierFilter).not.toHaveBeenCalled()
    })

    it('sans le paramètre : rien de changé, pas de meta.verified', async () => {
      service(200, [BLUESKY_POST], {})
      const body = (await getFeed({ mode: 'global' })).data
      expect(sent()).toEqual({ limit: '200' })
      expect(body.meta).not.toHaveProperty('verified')
    })

    it('une autre valeur que 1 : 400, aucun appel au service', async () => {
      const response = await getFeed({ mode: 'global', verified: 'true' })
      expect(response.status).toBe(400)
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })

  describe('networks= : le feed filtré par plateforme (18/12), filtré par le service', () => {
    it('Global filtré : networks relayé, meta.networks, le compteur des plateformes gardées', async () => {
      service(200, [MASTODON_POST], { 'X-Feed-Networks': 'mastodon,youtube', 'X-Feed-Window-Posts': '310' })
      const body = (await getFeed({ mode: 'global', networks: 'youtube,mastodon' })).data
      expect(sent()).toEqual({ limit: '200', networks: 'mastodon,youtube' })
      expect(body.meta).toMatchObject({ served: 'global', networks: ['mastodon', 'youtube'], windowPosts: 310 })
      expect(body.posts).toHaveLength(1)
    })

    it('« Mes abonnements » filtré : jamais de repli sur le Global', async () => {
      service(200, [], { 'X-Feed-Networks': 'bluesky', 'X-Feed-Viewer': 'follows' })
      const body = (await getFeed({ networks: 'bluesky' })).data
      expect(sent()).toEqual({ limit: '200', networks: 'bluesky' })
      expect(body.posts).toEqual([])
      expect(body.meta).toMatchObject({ served: 'personal', fallbackReason: null, networks: ['bluesky'] })
    })

    it('cumulé avec verified=1 : les deux relayés, les deux preuves exigées', async () => {
      service(200, [BLUESKY_POST], { 'X-Feed-Verified': '1', 'X-Feed-Networks': 'bluesky' })
      const body = (await getFeed({ mode: 'global', verified: '1', networks: 'bluesky' })).data
      expect(sent()).toEqual({ limit: '200', verified: '1', networks: 'bluesky' })
      expect(body.meta).toMatchObject({ verified: true, networks: ['bluesky'] })
    })

    it('un service qui ne sait pas filtrer (pas de X-Feed-Networks) : 503 ERR_FEED_FILTER_UNAVAILABLE, jamais le feed entier', async () => {
      service(200, [BLUESKY_POST, MASTODON_POST], { 'X-Feed-Window-Posts': '1803' })
      const response = await getFeed({ mode: 'global', networks: 'mastodon' })
      expect(response.status).toBe(503)
      expect(response.data.code).toBe('ERR_FEED_FILTER_UNAVAILABLE')
      expect(response.data).not.toHaveProperty('posts')
    })

    it('un en-tête qui ne dit pas les mêmes plateformes : 503 aussi', async () => {
      service(200, [BLUESKY_POST], { 'X-Feed-Networks': 'bluesky' })
      const response = await getFeed({ mode: 'global', networks: 'mastodon' })
      expect(response.status).toBe(503)
      expect(response.data.code).toBe('ERR_FEED_FILTER_UNAVAILABLE')
    })

    it('les trois plateformes : pas de filtre, rien de relayé, pas de meta.networks', async () => {
      service(200, [BLUESKY_POST], {})
      const body = (await getFeed({ mode: 'global', networks: 'bluesky,mastodon,youtube' })).data
      expect(sent()).toEqual({ limit: '200' })
      expect(body.meta).not.toHaveProperty('networks')
    })

    it.each(['twitter', 'bluesky,bluesky', 'bluesky;mastodon', '', 'Bluesky'])('valeur refusée « %s » : 400, aucun appel au service', async (networks) => {
      const response = await getFeed({ mode: 'global', networks })
      expect(response.status).toBe(400)
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })

  it('limite de débit : 120 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/feed']).toMatchObject({ windowMs: 300_000, maxRequests: 120, identifier: 'userId' })
  })
})

describe('GET /api/contents/community', () => {
  it('401 sans session', async () => {
    expect((await getCommunity(null)).status).toBe(401)
  })

  it('ma communauté, lue en base puis mise en cache 10 min, par version du graphe (C6) et empreinte des jobs (185)', async () => {
    const response = await getCommunity()
    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ community: 3 })
    expect(mockRedisSet).toHaveBeenCalledWith('feed:community:3:user-1:fp', JSON.stringify({ community: 3 }), 600)
    expect(mockRedisGet).toHaveBeenCalledWith('feed:community:3:user-1:fp')
  })

  it('empreinte illisible (185) : lue en base, ni lecture ni écriture du cache', async () => {
    mockFingerprint.mockRejectedValueOnce(new Error('jobs down'))
    expect((await getCommunity()).data).toEqual({ community: 3 })
    expect(mockRedisGet).not.toHaveBeenCalled()
    expect(mockRedisSet).not.toHaveBeenCalled()
  })

  it('null sans pont vers le graphe — et le null est mis en cache aussi', async () => {
    mockResolveCommunity.mockResolvedValue(null)
    expect((await getCommunity()).data).toEqual({ community: null })
    expect(mockRedisSet).toHaveBeenCalledWith('feed:community:3:user-1:fp', JSON.stringify({ community: null }), 600)
  })

  it('servie depuis le cache : la base n’est pas lue (0 et null compris)', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify({ community: 0 }))
    expect((await getCommunity()).data).toEqual({ community: 0 })
    mockRedisGet.mockResolvedValue(JSON.stringify({ community: null }))
    expect((await getCommunity()).data).toEqual({ community: null })
    expect(mockResolveCommunity).not.toHaveBeenCalled()
  })

  it('cache illisible : on relit la base', async () => {
    mockRedisGet.mockResolvedValue('{pas du json')
    expect((await getCommunity()).data).toEqual({ community: 3 })
  })

  it('base en panne → 500', async () => {
    mockResolveCommunity.mockRejectedValue(new Error('boom'))
    const response = await getCommunity()
    expect(response.status).toBe(500)
    expect((response.data).code).toBe('ERR_SRV_INTERNAL')
  })

  it('limite de débit : 60 / 5 min', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/community']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
    expect(RATE_LIMIT_CONFIGS['/api/contents/communities']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
  })
})

describe('GET /api/contents/communities', () => {
  it('401 sans session', async () => {
    expect((await getCommunities(null)).status).toBe(401)
  })

  it('les communautés de la version (le catalogue, C6), la mienne d’abord, puis les autres par id', async () => {
    const response = await getCommunities()
    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({
      mine: 3,
      communities: [
        { id: 3, mine: true }, { id: 0, mine: false }, { id: 1, mine: false }, { id: 2, mine: false }, { id: 4, mine: false },
      ],
    })
    expect(mockCatalog).toHaveBeenCalled()
  })

  it('sans communauté : la liste du graphe, aucune pastille punaisée', async () => {
    mockResolveCommunity.mockResolvedValue(null)
    const body = (await getCommunities()).data
    expect(body.mine).toBeNull()
    expect(body.communities.map((item: any) => item.id)).toEqual([0, 1, 2, 3, 4])
    expect(body.communities.some((item: any) => item.mine)).toBe(false)
  })

  it('la liste suit le graphe : une communauté qui n’y est pas n’est pas listée, une nouvelle l’est', async () => {
    mockCatalog.mockResolvedValue(catalogOf([0, 1, 12]))
    const body = (await getCommunities()).data
    expect(body.communities.map((item: any) => item.id)).toEqual([0, 1, 12])
    // Ma communauté (3) n'est plus dans le graphe : elle n'est pas ajoutée à la main.
    expect(body.mine).toBe(3)
  })

  it('catalogue illisible → 500', async () => {
    mockCatalog.mockResolvedValue(null)
    expect((await getCommunities()).status).toBe(500)
  })
})
