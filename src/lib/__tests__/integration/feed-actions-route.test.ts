import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { MASTODON_APP_SCOPES, MASTODON_LEGACY_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * POST /api/contents/like et POST /api/contents/repost — liker et partager un post du feed (F10).
 * Routes et service réels ; middleware, repositories, client OAuth Bluesky, agent atproto, quota
 * Redis, résolution d'hôte, logger et `fetch` mockés (`TEST_SKIP_DB=1`). Rien ici ne parle à
 * Bluesky ni à une instance Mastodon. La table network.feed_actions (migration 058) est testée sur
 * vraie base dans pg-feed-actions-repository.test.ts.
 */

const mockGetProviderAccount = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockGetFediverseInstance = vi.fn()
const mockTraceGet = vi.fn()
const mockTraceRecord = vi.fn()
const mockTraceRemove = vi.fn()
const mockTraceList = vi.fn()
const mockTracePurge = vi.fn()
const mockHistoryRecord = vi.fn()
const mockRestore = vi.fn()
const mockCheckQuota = vi.fn()
const mockConsumeQuota = vi.fn()
const mockAssertSafeHost = vi.fn()
const mockFetch = vi.fn()
const agent = {
  getPosts: vi.fn(),
  like: vi.fn(),
  deleteLike: vi.fn(),
  repost: vi.fn(),
  deleteRepost: vi.fn(),
}

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: { getProviderAccount: mockGetProviderAccount },
}))
vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { getSocialAccountsByUserId: mockGetSocialAccounts },
}))
vi.mock('@/lib/repositories/instances/pg-fediverse-instance-repository', () => ({
  pgFediverseInstanceRepository: { getInstance: mockGetFediverseInstance },
}))
vi.mock('@/lib/repositories/network/pg-feed-actions-repository', () => ({
  pgFeedActionsRepository: { get: mockTraceGet, record: mockTraceRecord, remove: mockTraceRemove, listForUris: mockTraceList, purgeOlderThan: mockTracePurge },
}))
vi.mock('@/lib/repositories/network/pg-member-history-repository', () => ({
  pgMemberHistoryRepository: { record: mockHistoryRecord },
}))
vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: async () => ({ restore: mockRestore }),
}))
vi.mock('@/lib/services/rateLimitService', () => ({
  checkRateLimit: mockCheckQuota,
  consumeRateLimit: mockConsumeQuota,
}))
vi.mock('@atproto/api', () => ({
  Agent: class {
    getPosts = agent.getPosts
    like = agent.like
    deleteLike = agent.deleteLike
    repost = agent.repost
    deleteRepost = agent.deleteRepost
  },
}))
vi.mock('@/lib/validation/mastodon-host', () => ({
  MastodonHostError: class MastodonHostError extends Error {},
  assertSafeMastodonHost: mockAssertSafeHost,
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const AT_URI = 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/3lpost'
const LIKE_URI = `at://${DID}/app.bsky.feed.like/3llike`
const REPOST_URI = `at://${DID}/app.bsky.feed.repost/3lrepost`
const STATUS_URL = 'https://mamot.fr/@mediapart/113000000000000042'
const SEARCH_URL = 'https://piaille.fr/api/v2/search'

const request = () => ({ nextUrl: { searchParams: new URLSearchParams() } })

async function like(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/like/route')
  return (POST as any)(request(), body, session)
}

async function repost(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/repost/route')
  return (POST as any)(request(), body, session)
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

/** L'instance de la personne (piaille.fr) : la recherche, puis l'action sur le statut. */
function mastodonReplies(replies: { search?: any; action?: any; author?: any }) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith(SEARCH_URL)) return replies.search ?? json(200, { statuses: [{ id: '777', url: STATUS_URL }] })
    if (url.startsWith('https://piaille.fr/api/v1/statuses/')) return replies.action ?? json(200, { id: '777' })
    if (url === STATUS_URL) {
      if (replies.author instanceof Error) throw replies.author
      return replies.author ?? json(200, {})
    }
    throw new Error(`appel inattendu : ${url}`)
  })
}

const calledUrls = () => mockFetch.mock.calls.map((call) => call[0] as string)
const xrpcError = (status: number, message: string, headers?: Record<string, string>) => Object.assign(new Error(message), { status, headers })

describe('liker et partager un post du feed — routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)

    mockGetProviderAccount.mockImplementation(async (provider: string) => provider === 'bluesky'
      ? { provider_account_id: DID, access_token: 'unused', scope: 'atproto transition:generic' }
      : { provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES })
    mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: 'https://piaille.fr' }])
    mockGetFediverseInstance.mockResolvedValue(null)
    mockTraceGet.mockResolvedValue(null)
    mockTraceRecord.mockResolvedValue(undefined)
    mockTraceRemove.mockResolvedValue(undefined)
    mockTracePurge.mockResolvedValue(0)
    mockHistoryRecord.mockResolvedValue(undefined)
    mockRestore.mockResolvedValue({ did: DID })
    mockCheckQuota.mockResolvedValue({ allowed: true })
    mockConsumeQuota.mockResolvedValue({ success: true })
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
    agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: AT_URI, cid: 'bafy-cid', author: { did: 'did:plc:zyxwvutsrqponmlkjihgfedc', handle: 'auteur.bsky.social' }, viewer: {} }] } })
    agent.like.mockResolvedValue({ uri: LIKE_URI, cid: 'bafy-like' })
    agent.repost.mockResolvedValue({ uri: REPOST_URI, cid: 'bafy-repost' })
    agent.deleteLike.mockResolvedValue(undefined)
    agent.deleteRepost.mockResolvedValue(undefined)
    mastodonReplies({})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('entrée', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans rien lire ni appeler', async () => {
      for (const call of [like, repost]) {
        const res = await call({ platform: 'bluesky', uri: AT_URI }, { user: null })
        expect(res.status).toBe(401)
        expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      }
      expect(mockGetProviderAccount).not.toHaveBeenCalled()
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('400 ERR_SRV_VALIDATION : réseau inconnu, uri d’un autre réseau, champ en trop', async () => {
      const cas: unknown[] = [
        {},
        { platform: 'twitter', uri: AT_URI },
        { platform: 'mastodon', uri: AT_URI },
        { platform: 'bluesky', uri: STATUS_URL },
        { platform: 'mastodon', uri: 'http://mamot.fr/@a/1' },
        { platform: 'bluesky', uri: AT_URI, cid: 'bafy' },
        { platform: 'bluesky', uri: AT_URI, undo: 'yes' },
      ]
      for (const body of cas) {
        const res = await like(body)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetProviderAccount).not.toHaveBeenCalled()
    })

    it('chaque route a sa limite de débit, par personne', () => {
      for (const endpoint of ['/api/contents/like', '/api/contents/repost']) {
        expect(RATE_LIMIT_CONFIGS[endpoint]).toMatchObject({ maxRequests: 100, identifier: 'userId' })
      }
    })
  })

  describe('Bluesky', () => {
    it('♡ : lit le cid sur Bluesky, crée le like, compte le quota, garde la trace', async () => {
      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.data).toEqual({ platform: 'bluesky', uri: AT_URI, liked: true })
      expect(mockRestore).toHaveBeenCalledWith(DID)
      expect(agent.getPosts).toHaveBeenCalledWith({ uris: [AT_URI] })
      expect(agent.like).toHaveBeenCalledWith(AT_URI, 'bafy-cid')
      expect(mockConsumeQuota).toHaveBeenCalledWith('user-1', 1)
      expect(mockTraceRecord).toHaveBeenCalledWith('user-1', 'bluesky', AT_URI, 'like', LIKE_URI)
    })

    it('↻ : crée le repost', async () => {
      const res = await repost({ platform: 'bluesky', uri: AT_URI })

      expect(res.data).toEqual({ platform: 'bluesky', uri: AT_URI, reposted: true })
      expect(agent.repost).toHaveBeenCalledWith(AT_URI, 'bafy-cid')
      expect(agent.like).not.toHaveBeenCalled()
      expect(mockTraceRecord).toHaveBeenCalledWith('user-1', 'bluesky', AT_URI, 'repost', REPOST_URI)
    })

    it('déjà liké sur Bluesky (hors de l’app) : pas de doublon, pas de quota, liked: true', async () => {
      agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: AT_URI, cid: 'bafy-cid', viewer: { like: LIKE_URI } }] } })

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.data.liked).toBe(true)
      expect(agent.like).not.toHaveBeenCalled()
      expect(mockConsumeQuota).not.toHaveBeenCalled()
      expect(mockTraceRecord).toHaveBeenCalledWith('user-1', 'bluesky', AT_URI, 'like', LIKE_URI)
    })

    it('double clic : un like fait à l’instant, pas encore indexé par Bluesky, n’est pas recréé', async () => {
      mockTraceGet.mockResolvedValue({ record_uri: LIKE_URI, created_at: new Date() })

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.data.liked).toBe(true)
      expect(agent.like).not.toHaveBeenCalled()
    })

    it('annulation : supprime l’enregistrement que Bluesky connaît, efface la trace, sans quota', async () => {
      agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: AT_URI, cid: 'bafy-cid', viewer: { like: LIKE_URI, repost: REPOST_URI } }] } })

      const unliked = await like({ platform: 'bluesky', uri: AT_URI, undo: true })
      const unreposted = await repost({ platform: 'bluesky', uri: AT_URI, undo: true })

      expect(unliked.data).toEqual({ platform: 'bluesky', uri: AT_URI, liked: false })
      expect(unreposted.data).toEqual({ platform: 'bluesky', uri: AT_URI, reposted: false })
      expect(agent.deleteLike).toHaveBeenCalledWith(LIKE_URI)
      expect(agent.deleteRepost).toHaveBeenCalledWith(REPOST_URI)
      expect(mockTraceRemove).toHaveBeenCalledWith('user-1', AT_URI, 'like')
      expect(mockCheckQuota).not.toHaveBeenCalled()
      expect(mockConsumeQuota).not.toHaveBeenCalled()
    })

    it('annulation juste après le like : Bluesky ne le connaît pas encore, la trace donne l’enregistrement', async () => {
      mockTraceGet.mockResolvedValue({ record_uri: LIKE_URI, created_at: new Date() })

      const res = await like({ platform: 'bluesky', uri: AT_URI, undo: true })

      expect(res.data.liked).toBe(false)
      expect(agent.deleteLike).toHaveBeenCalledWith(LIKE_URI)
    })

    it('annulation de rien : liked: false, aucune suppression', async () => {
      const res = await like({ platform: 'bluesky', uri: AT_URI, undo: true })

      expect(res.data.liked).toBe(false)
      expect(agent.deleteLike).not.toHaveBeenCalled()
      expect(mockTraceRemove).toHaveBeenCalled()
    })

    it('400 ERR_AUTH_PROVIDER_MISSING : Bluesky non lié', async () => {
      mockGetProviderAccount.mockResolvedValue(null)

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(400)
      expect(res.data).toMatchObject({ code: 'ERR_AUTH_PROVIDER_MISSING', network: 'bluesky' })
      expect(mockRestore).not.toHaveBeenCalled()
    })

    it('401 ERR_AUTH_REAUTH_REQUIRED : session OAuth perdue ou refresh token refusé', async () => {
      for (const error of [new Error('The session was deleted by another process'), new Error('invalid_grant'), xrpcError(401, 'ExpiredToken')]) {
        mockRestore.mockRejectedValueOnce(error)
        const res = await like({ platform: 'bluesky', uri: AT_URI })
        expect(res.status).toBe(401)
        expect(res.data).toMatchObject({ code: 'ERR_AUTH_REAUTH_REQUIRED', network: 'bluesky', requiresReauth: true, providers: ['bluesky'] })
      }
      expect(agent.like).not.toHaveBeenCalled()
    })

    it('404 ERR_FEED_POST_NOT_FOUND : le post n’existe plus sur Bluesky — rien n’est créé', async () => {
      agent.getPosts.mockResolvedValue({ data: { posts: [] } })

      const res = await repost({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(404)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_POST_NOT_FOUND', network: 'bluesky' })
      expect(agent.repost).not.toHaveBeenCalled()
      expect(mockTraceRecord).not.toHaveBeenCalled()
    })

    it('429 ERR_FEED_NETWORK_RATE_LIMITED : quota partagé épuisé, avant tout appel à Bluesky', async () => {
      mockCheckQuota.mockResolvedValue({ allowed: false, retryAfterSeconds: 1200 })

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(429)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED', network: 'bluesky', retryAfter: 1200 })
      expect(mockRestore).not.toHaveBeenCalled()
    })

    it('429 de Bluesky lui-même : même code, jamais une reconnexion', async () => {
      agent.like.mockRejectedValue(xrpcError(429, 'Rate Limit Exceeded', { 'retry-after': '45' }))

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(429)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED', retryAfter: 45 })
      expect(mockConsumeQuota).not.toHaveBeenCalled()
    })

    it('502 ERR_FEED_NETWORK_UNAVAILABLE : Bluesky ne répond pas', async () => {
      agent.getPosts.mockRejectedValue(new TypeError('fetch failed'))

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(502)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_UNAVAILABLE', network: 'bluesky' })
    })

    it('la trace ne décide de rien : son écriture en échec n’annule pas un like fait', async () => {
      mockTraceGet.mockRejectedValue(new Error('relation "network.feed_actions" does not exist'))
      mockTraceRecord.mockRejectedValue(new Error('relation "network.feed_actions" does not exist'))

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.data.liked).toBe(true)
      expect(agent.like).toHaveBeenCalled()
    })
  })

  describe('Mastodon', () => {
    it('↻ avec les droits d’avant F10 : statut retrouvé sur l’instance DE LA PERSONNE, puis reblog de SON identifiant', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_LEGACY_SCOPES })

      const res = await repost({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.data).toEqual({ platform: 'mastodon', uri: STATUS_URL, reposted: true })
      const [searchUrl, actionUrl] = calledUrls()
      const search = new URL(searchUrl)
      expect(search.origin + search.pathname).toBe(SEARCH_URL)
      expect(search.searchParams.get('q')).toBe(STATUS_URL)
      expect(search.searchParams.get('resolve')).toBe('true')
      expect(actionUrl).toBe('https://piaille.fr/api/v1/statuses/777/reblog')
      expect(mockFetch.mock.calls[1][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer masto-token' } })
      expect(mockTraceRecord).toHaveBeenCalledWith('user-1', 'mastodon', STATUS_URL, 'repost', null)
    })

    it('♡ avec write:favourites : favourite', async () => {
      const res = await like({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.data).toEqual({ platform: 'mastodon', uri: STATUS_URL, liked: true })
      expect(calledUrls()[1]).toBe('https://piaille.fr/api/v1/statuses/777/favourite')
    })

    it('annulation : unfavourite / unreblog, trace effacée', async () => {
      const unliked = await like({ platform: 'mastodon', uri: STATUS_URL, undo: true })
      const unreposted = await repost({ platform: 'mastodon', uri: STATUS_URL, undo: true })

      expect(unliked.data.liked).toBe(false)
      expect(unreposted.data.reposted).toBe(false)
      expect(calledUrls()).toContain('https://piaille.fr/api/v1/statuses/777/unfavourite')
      expect(calledUrls()).toContain('https://piaille.fr/api/v1/statuses/777/unreblog')
      expect(mockTraceRemove).toHaveBeenCalledWith('user-1', STATUS_URL, 'like')
      expect(mockTraceRemove).toHaveBeenCalledWith('user-1', STATUS_URL, 'repost')
    })

    it('403 ERR_FEED_SCOPE_MISSING : ♡ avec un jeton d’avant F10 — aucun appel à l’instance, reconnexion possible', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_LEGACY_SCOPES })

      const res = await like({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.status).toBe(403)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_SCOPE_MISSING', network: 'mastodon', scope: 'write:favourites', canReconnect: true })
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('compte venu par la carte Fediverse (jeton `read`) : droit manquant, et se reconnecter n’y changerait rien', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'fedi-token', scope: 'read' })
      mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: 'pixelfed.social' }])
      mockGetFediverseInstance.mockResolvedValue({ host: 'pixelfed.social', instance_type: 'pixelfed' })

      const liked = await like({ platform: 'mastodon', uri: STATUS_URL })
      const reposted = await repost({ platform: 'mastodon', uri: STATUS_URL })

      expect(liked.data).toMatchObject({ code: 'ERR_FEED_SCOPE_MISSING', scope: 'write:favourites', canReconnect: false })
      expect(reposted.data).toMatchObject({ code: 'ERR_FEED_SCOPE_MISSING', scope: 'write:statuses', canReconnect: false })
      expect(mockGetFediverseInstance).toHaveBeenCalledWith('pixelfed.social')
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('400 ERR_AUTH_PROVIDER_MISSING : Mastodon non lié', async () => {
      mockGetProviderAccount.mockResolvedValue(null)

      const res = await repost({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.status).toBe(400)
      expect(res.data).toMatchObject({ code: 'ERR_AUTH_PROVIDER_MISSING', network: 'mastodon' })
    })

    it('401 ERR_AUTH_REAUTH_REQUIRED : jeton absent, ou refusé par l’instance', async () => {
      mockGetProviderAccount.mockResolvedValueOnce({ provider_account_id: '42', access_token: null, scope: MASTODON_APP_SCOPES })
      const missing = await repost({ platform: 'mastodon', uri: STATUS_URL })

      mastodonReplies({ search: json(401, { error: 'The access token is invalid' }) })
      const revoked = await repost({ platform: 'mastodon', uri: STATUS_URL })

      for (const res of [missing, revoked]) {
        expect(res.status).toBe(401)
        expect(res.data).toMatchObject({ code: 'ERR_AUTH_REAUTH_REQUIRED', network: 'mastodon', requiresReauth: true })
      }
    })

    it('429 = attendre, JAMAIS une reconnexion — à la recherche comme à l’action', async () => {
      const reset = new Date(Date.now() + 120_000).toISOString()
      mastodonReplies({ search: json(429, { error: 'Too many requests' }, { 'X-RateLimit-Reset': reset }) })
      const atSearch = await like({ platform: 'mastodon', uri: STATUS_URL })

      mastodonReplies({ action: json(429, { error: 'Too many requests' }, { 'X-RateLimit-Reset': reset }) })
      const atAction = await like({ platform: 'mastodon', uri: STATUS_URL })

      for (const res of [atSearch, atAction]) {
        expect(res.status).toBe(429)
        expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED', network: 'mastodon' })
        expect(res.data.requiresReauth).toBeUndefined()
        expect(res.data.retryAfter).toBeGreaterThan(100)
        expect(res.data.retryAfter).toBeLessThanOrEqual(120)
      }
      expect(mockTraceRecord).not.toHaveBeenCalled()
    })

    it('la recherche rend un AUTRE statut qui cite l’adresse : on n’agit pas dessus', async () => {
      mastodonReplies({
        search: json(200, { statuses: [{ id: '999', url: 'https://piaille.fr/@quelquun/113000000000000777' }] }),
        author: json(200, {}),
      })

      const res = await like({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.data.code).toBe('ERR_FEED_POST_UNREACHABLE')
      expect(calledUrls().some((url) => url.includes('/api/v1/statuses/'))).toBe(false)
    })

    describe('statut introuvable depuis l’instance de la personne : lequel des cas', () => {
      beforeEach(() => {
        mastodonReplies({ search: json(200, { statuses: [] }) })
      })

      it('supprimé à la source (404 / 410) → 404 ERR_FEED_POST_NOT_FOUND', async () => {
        for (const status of [404, 410]) {
          mastodonReplies({ search: json(200, { statuses: [] }), author: json(status, {}) })
          const res = await like({ platform: 'mastodon', uri: STATUS_URL })
          expect(res.status).toBe(404)
          expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
        }
      })

      it('vivant à la source → 502 ERR_FEED_POST_UNREACHABLE, avec les deux instances ; demandé sans jeton ni redirection', async () => {
        const res = await like({ platform: 'mastodon', uri: STATUS_URL })

        expect(res.status).toBe(502)
        expect(res.data).toMatchObject({ code: 'ERR_FEED_POST_UNREACHABLE', host: 'mamot.fr', from: 'piaille.fr' })
        const authorCall = mockFetch.mock.calls.find((call) => call[0] === STATUS_URL)!
        expect(authorCall[1].redirect).toBe('manual')
        expect(authorCall[1].headers.Authorization).toBeUndefined()
        expect(mockAssertSafeHost).toHaveBeenCalledWith('mamot.fr')
      })

      it('domaine inexistant ou adresse interdite → 502 ERR_FEED_INSTANCE_DOWN, sans appeler l’hôte', async () => {
        const { MastodonHostError } = await import('@/lib/validation/mastodon-host')
        // Seul l'hôte de l'auteur est refusé : celui de la personne passe la garde.
        mockAssertSafeHost.mockImplementation(async (host: string) => {
          if (host === 'mamot.fr') throw new MastodonHostError('could not be resolved')
          return host
        })

        const res = await like({ platform: 'mastodon', uri: STATUS_URL })

        expect(res.status).toBe(502)
        expect(res.data).toMatchObject({ code: 'ERR_FEED_INSTANCE_DOWN', host: 'mamot.fr' })
        expect(calledUrls()).not.toContain(STATUS_URL)
      })

      it('instance de la personne refusée par la garde d’adresses → ERR_FEED_NETWORK_UNAVAILABLE, aucun appel avec le jeton', async () => {
        const { MastodonHostError } = await import('@/lib/validation/mastodon-host')
        mockAssertSafeHost.mockRejectedValue(new MastodonHostError('disallowed address'))

        const res = await like({ platform: 'mastodon', uri: STATUS_URL })

        expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_UNAVAILABLE' })
        expect(mockFetch).not.toHaveBeenCalled()
      })

      it('certificat expiré → ERR_FEED_INSTANCE_DOWN ; délai dépassé → ERR_FEED_NETWORK_UNAVAILABLE', async () => {
        mastodonReplies({ search: json(200, { statuses: [] }), author: Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_HAS_EXPIRED' } }) })
        const down = await like({ platform: 'mastodon', uri: STATUS_URL })

        mastodonReplies({ search: json(200, { statuses: [] }), author: new Error('The operation was aborted due to timeout') })
        const slow = await like({ platform: 'mastodon', uri: STATUS_URL })

        expect(down.data.code).toBe('ERR_FEED_INSTANCE_DOWN')
        expect(slow.status).toBe(502)
        expect(slow.data.code).toBe('ERR_FEED_NETWORK_UNAVAILABLE')
      })

      it('le post est sur l’instance de la personne elle-même : introuvable, sans autre appel', async () => {
        const own = 'https://piaille.fr/@flora/113000000000000001'
        const res = await like({ platform: 'mastodon', uri: own })

        expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
        expect(mockFetch).toHaveBeenCalledTimes(1)
      })
    })

    it('l’instance refuse l’action pour de bon (404, 422, 403) → ERR_FEED_POST_NOT_FOUND ; 5xx → à réessayer', async () => {
      for (const status of [404, 422, 403]) {
        mastodonReplies({ action: json(status, { error: 'Record not found' }) })
        const res = await repost({ platform: 'mastodon', uri: STATUS_URL })
        expect(res.status).toBe(404)
        expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
      }

      mastodonReplies({ action: json(503, {}) })
      const down = await repost({ platform: 'mastodon', uri: STATUS_URL })
      expect(down.status).toBe(502)
      expect(down.data.code).toBe('ERR_FEED_NETWORK_UNAVAILABLE')
      expect(mockTraceRecord).not.toHaveBeenCalled()
    })

    it('403 « outside the authorized scopes » à l’action → droit manquant', async () => {
      mastodonReplies({ action: json(403, { error: 'This action is outside the authorized scopes' }) })

      const res = await like({ platform: 'mastodon', uri: STATUS_URL })

      expect(res.status).toBe(403)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_SCOPE_MISSING', scope: 'write:favourites' })
    })
  })

  describe('journal de « Votre historique » (network.member_history, 136) et purge à 30 jours', () => {
    const BSKY_URL = 'https://bsky.app/profile/auteur.bsky.social/post/3lpost'
    const bskyPost = (viewer: Record<string, string>) => ({
      data: { posts: [{ uri: AT_URI, cid: 'bafy-cid', author: { handle: 'auteur.bsky.social' }, viewer }] },
    })

    it('Bluesky ♡ créé : une ligne `like`, avec l’adresse web du post et le handle de l’auteur', async () => {
      await like({ platform: 'bluesky', uri: AT_URI })

      expect(mockHistoryRecord).toHaveBeenCalledTimes(1)
      expect(mockHistoryRecord).toHaveBeenCalledWith({
        userId: 'user-1', kind: 'like', platform: 'bluesky', uri: AT_URI, url: BSKY_URL, author: 'auteur.bsky.social',
      })
    })

    it('Bluesky ↻ puis ses annulations : `repost`, `unlike`, `unrepost`', async () => {
      await repost({ platform: 'bluesky', uri: AT_URI })
      agent.getPosts.mockResolvedValue(bskyPost({ like: LIKE_URI, repost: REPOST_URI }))
      await like({ platform: 'bluesky', uri: AT_URI, undo: true })
      await repost({ platform: 'bluesky', uri: AT_URI, undo: true })

      expect(mockHistoryRecord.mock.calls.map(([entry]) => entry.kind)).toEqual(['repost', 'unlike', 'unrepost'])
    })

    it('Bluesky : rien au journal quand le réseau n’a rien eu à faire (déjà liké, double clic, annulation de rien)', async () => {
      agent.getPosts.mockResolvedValue(bskyPost({ like: LIKE_URI }))
      await like({ platform: 'bluesky', uri: AT_URI })

      agent.getPosts.mockResolvedValue(bskyPost({}))
      mockTraceGet.mockResolvedValue({ record_uri: LIKE_URI, created_at: new Date() })
      await like({ platform: 'bluesky', uri: AT_URI })

      mockTraceGet.mockResolvedValue(null)
      await repost({ platform: 'bluesky', uri: AT_URI, undo: true })

      expect(mockHistoryRecord).not.toHaveBeenCalled()
    })

    it('rien au journal quand le réseau refuse', async () => {
      agent.like.mockRejectedValue(xrpcError(429, 'Rate Limit Exceeded'))

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.status).toBe(429)
      expect(mockHistoryRecord).not.toHaveBeenCalled()
    })

    it('Mastodon ♡ : une ligne avec l’adresse du statut et l’auteur en pseudo@instance', async () => {
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, favourited: false, account: { acct: 'mediapart@mamot.fr' } }] }) })

      await like({ platform: 'mastodon', uri: STATUS_URL })

      expect(mockHistoryRecord).toHaveBeenCalledWith({
        userId: 'user-1', kind: 'like', platform: 'mastodon', uri: STATUS_URL, url: STATUS_URL, author: 'mediapart@mamot.fr',
      })
    })

    it('Mastodon : un auteur de l’instance de la personne reçoit son @instance', async () => {
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, reblogged: true, account: { acct: 'voisin' } }] }) })

      await repost({ platform: 'mastodon', uri: STATUS_URL, undo: true })

      expect(mockHistoryRecord).toHaveBeenCalledWith(expect.objectContaining({ kind: 'unrepost', author: 'voisin@piaille.fr' }))
    })

    it('Mastodon : rien quand l’instance dit que c’était déjà fait ; une ligne quand elle ne le dit pas', async () => {
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, favourited: true }] }) })
      await like({ platform: 'mastodon', uri: STATUS_URL })
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, reblogged: false }] }) })
      await repost({ platform: 'mastodon', uri: STATUS_URL, undo: true })
      expect(mockHistoryRecord).not.toHaveBeenCalled()

      mastodonReplies({})
      await like({ platform: 'mastodon', uri: STATUS_URL, undo: true })
      expect(mockHistoryRecord).toHaveBeenCalledWith(expect.objectContaining({ kind: 'unlike', author: null }))
    })

    it('jamais bloquant : sans 136 (ou base en panne), le geste est fait et l’échec va au journal du serveur', async () => {
      mockHistoryRecord.mockRejectedValue(Object.assign(new Error('relation "network.member_history" does not exist'), { code: '42P01' }))
      const logger = (await import('@/lib/log_utils')).default

      const res = await like({ platform: 'bluesky', uri: AT_URI })

      expect(res.data).toEqual({ platform: 'bluesky', uri: AT_URI, liked: true })
      expect(logger.logError).toHaveBeenCalledWith('MemberHistory', 'record', expect.any(Error), 'user-1', { kind: 'like', platform: 'bluesky' })
    })

    it('purge : chaque écriture efface les lignes de la personne de plus de 30 jours ; un échec ne bloque pas', async () => {
      await like({ platform: 'bluesky', uri: AT_URI })
      await repost({ platform: 'mastodon', uri: STATUS_URL, undo: true })
      expect(mockTracePurge).toHaveBeenCalledTimes(2)
      expect(mockTracePurge).toHaveBeenCalledWith('user-1', 30)

      mockTracePurge.mockRejectedValue(new Error('permission denied'))
      const res = await like({ platform: 'bluesky', uri: AT_URI })
      expect(res.data).toEqual({ platform: 'bluesky', uri: AT_URI, liked: true })
    })
  })

  describe('feedActionService.statesFor — ce qui a été fait depuis l’app', () => {
    it('regroupe par post ; un post sans ligne est absent', async () => {
      mockTraceList.mockResolvedValue([
        { uri: AT_URI, action: 'like' },
        { uri: AT_URI, action: 'repost' },
        { uri: STATUS_URL, action: 'repost' },
      ])
      const { feedActionService } = await import('@/lib/services/feedActionService')

      const states = await feedActionService.statesFor('user-1', [AT_URI, STATUS_URL, AT_URI, 'at://autre'])

      expect(mockTraceList).toHaveBeenCalledWith('user-1', [AT_URI, STATUS_URL, 'at://autre'])
      expect(states).toEqual({
        [AT_URI]: { liked: true, reposted: true },
        [STATUS_URL]: { liked: false, reposted: true },
      })
    })
  })
})
