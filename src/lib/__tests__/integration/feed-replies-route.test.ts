import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/contents/replies — les réponses d'un post et de son jumeau (26/11/2026). Route et
 * service réels ; le client du service feed, les signalements et le logger mockés.
 */

const mockFetchReplies = vi.fn()
const mockReportedAmong = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/content/feed-api-repository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/repositories/content/feed-api-repository')>()),
  feedApiRepository: { fetchReplies: mockFetchReplies },
}))
vi.mock('@/lib/services/feedReportService', () => ({
  feedReportService: { reportedAmong: mockReportedAmong },
}))
vi.mock('@/lib/services/feedActionService', () => ({ feedActionService: { statesFor: vi.fn() } }))
vi.mock('@/lib/repositories/graph/pg-viewer-community-repository', () => ({ pgViewerCommunityRepository: {} }))
vi.mock('@/lib/repositories/network/pg-feed-bookmarks-repository', () => ({ pgFeedBookmarksRepository: {} }))
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({ pgVideoAuthorRepository: {} }))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: {} }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: {} }))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(), set: vi.fn() } }))
// Les comptes de la personne (27/11 : l'app reconnaît ses réponses elle-même).
const mockSocialAccounts = vi.fn()
const mockProviderAccount = vi.fn()
vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({ pgSocialAccountRepository: { getSocialAccountsByUserId: (...args: unknown[]) => mockSocialAccounts(...args) } }))
vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({ pgAccountRepository: { getProviderAccount: (...args: unknown[]) => mockProviderAccount(...args) } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const POST = 'at://did:plc:author000000000000000000/app.bsky.feed.post/3lroot'
const TWIN = 'https://mastodon.social/@author/111'

async function get(query: string, session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/replies/route')
  const response = await (GET as any)({ nextUrl: { searchParams: new URLSearchParams(query) } }, {}, session)
  return { status: response.status ?? 200, data: response.data }
}

const reply = (uri: string, extra: Record<string, unknown> = {}) => ({
  platform: 'bluesky', uri, parent_uri: null, depth: 1, url: `https://bsky.app/profile/x/post/${uri.slice(-3)}`,
  created_at: '2026-11-26T10:00:00+00:00', available: true, handle: 'alice.bsky.social', text: 'bonjour', ...extra,
})

describe('lire les réponses d’un post — route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockReportedAmong.mockResolvedValue(new Set())
    mockSocialAccounts.mockResolvedValue([])
    mockProviderAccount.mockResolvedValue(null)
  })

  it('le post et son jumeau partent au service avec la personne de la session ; Mastodon nettoyé', async () => {
    mockFetchReplies.mockResolvedValue({
      threads: [{ platform: 'bluesky', uri: POST, replies: 2, checked_at: '2026-11-26T10:05:00+00:00' }],
      replies: [reply('at://a/app.bsky.feed.post/r1'), reply('https://masto.a/@bob/2', { platform: 'mastodon', url: 'https://masto.a/@bob/2', text: '<p>Salut &amp; merci</p>', mine: true })],
    })
    const res = await get(`uri=${encodeURIComponent(POST)}&twin=${encodeURIComponent(TWIN)}`)
    expect(res.status).toBe(200)
    expect(mockFetchReplies).toHaveBeenCalledWith([POST, TWIN], 'user-1')
    expect(res.data.threads).toEqual([{ platform: 'bluesky', uri: POST, replies: 2, checkedAt: '2026-11-26T10:05:00+00:00', pending: false }])
    expect(res.data.replies[1]).toMatchObject({ platform: 'mastodon', text: 'Salut & merci', mine: true, available: true })
  })

  it('ses propres réponses : « mine » posé par l’app (DID Bluesky, compte Mastodon) même si le service ne le dit pas', async () => {
    mockProviderAccount.mockResolvedValue({ provider_account_id: 'did:plc:abcdefghijklmnopqrstuvwx' })
    mockSocialAccounts.mockResolvedValue([{ provider: 'mastodon', username: 'flora', instance: 'https://piaille.fr' }])
    mockFetchReplies.mockResolvedValue({
      threads: [],
      replies: [
        reply('at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/r1'),
        reply('https://piaille.fr/@flora/2', { platform: 'mastodon', url: 'https://piaille.fr/@flora/2' }),
        reply('at://a/app.bsky.feed.post/r3'),
      ],
    })
    const res = await get(`uri=${encodeURIComponent(POST)}`)
    expect(res.data.replies.map((r: { mine: boolean }) => r.mine)).toEqual([true, true, false])
  })

  it('une réponse signalée par la personne disparaît, ses réponses avec elle', async () => {
    mockFetchReplies.mockResolvedValue({
      threads: [],
      replies: [reply('at://a/app.bsky.feed.post/r1'), reply('at://a/app.bsky.feed.post/r2', { depth: 2, parent_uri: 'at://a/app.bsky.feed.post/r1' }), reply('at://a/app.bsky.feed.post/r3')],
    })
    mockReportedAmong.mockResolvedValue(new Set(['at://a/app.bsky.feed.post/r1']))
    const res = await get(`uri=${encodeURIComponent(POST)}`)
    expect(res.data.replies.map((r: { uri: string }) => r.uri)).toEqual(['at://a/app.bsky.feed.post/r3'])
  })

  it('400 : adresse invalide, paramètre en trop ; 401 sans session', async () => {
    expect((await get('uri=hello')).status).toBe(400)
    expect((await get(`uri=${encodeURIComponent(POST)}&viewer=x`)).status).toBe(400)
    expect((await get('')).status).toBe(400)
    expect((await get(`uri=${encodeURIComponent(POST)}`, null)).status).toBe(401)
    expect(mockFetchReplies).not.toHaveBeenCalled()
  })

  it('service muet → 503 ERR_FEED_SERVICE_UNAVAILABLE ; mal configuré → 500 ERR_SRV_INTERNAL', async () => {
    const { FeedApiError } = await import('@/lib/repositories/content/feed-api-repository')
    mockFetchReplies.mockRejectedValue(new FeedApiError('unavailable', 'down'))
    const down = await get(`uri=${encodeURIComponent(POST)}`)
    expect(down.status).toBe(503)
    expect(down.data.code).toBe('ERR_FEED_SERVICE_UNAVAILABLE')
    mockFetchReplies.mockRejectedValue(new FeedApiError('unauthorized', 'bad secret'))
    const bad = await get(`uri=${encodeURIComponent(POST)}`)
    expect(bad.status).toBe(500)
    expect(bad.data.code).toBe('ERR_SRV_INTERNAL')
  })
})
