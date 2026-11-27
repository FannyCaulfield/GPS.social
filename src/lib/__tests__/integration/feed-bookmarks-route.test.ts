import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { MASTODON_APP_SCOPES } from '@/lib/v3/mastodonScopes'
import { BLUESKY_REQUESTED_SCOPE } from '@/lib/auth/bluesky-scopes'

/**
 * POST /api/contents/bookmark, GET et POST /api/contents/bookmarks — les signets (26/11/2026).
 * Routes et service réels ; middleware, repositories, client OAuth Bluesky, agent atproto,
 * résolution d'hôte, logger et `fetch` mockés (`TEST_SKIP_DB=1`). Rien ici ne parle à Bluesky, à
 * une instance Mastodon ni à YouTube. La table network.feed_bookmarks (167) n'est pas testée sur
 * vraie base.
 */

const mockGetProviderAccount = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockGetFediverseInstance = vi.fn()
const mockHistoryRecord = vi.fn()
const mockRestore = vi.fn()
const mockStoredSession = vi.fn()
const mockAssertSafeHost = vi.fn()
const mockFetch = vi.fn()
const store = new Map<string, any>()
const agent = {
  getPosts: vi.fn(),
  createBookmark: vi.fn(),
  deleteBookmark: vi.fn(),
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
vi.mock('@/lib/repositories/network/pg-member-history-repository', () => ({
  pgMemberHistoryRepository: { record: mockHistoryRecord },
}))
// La table, en mémoire : ce que la route y laisse est relu par les tests.
vi.mock('@/lib/repositories/network/pg-feed-bookmarks-repository', () => ({
  pgFeedBookmarksRepository: {
    get: async (userId: string, uri: string) => store.get(`${userId}|${uri}`) ?? null,
    upsert: async (row: any) => {
      const key = `${row.userId}|${row.uri}`
      const before = store.get(key)
      const saved = {
        user_id: row.userId,
        uri: row.uri,
        platform: row.platform,
        url: row.url ?? before?.url ?? null,
        cid: row.cid ?? before?.cid ?? null,
        author: row.author ?? before?.author ?? null,
        network_status: row.status,
        network_error: row.error,
        created_at: before?.created_at ?? new Date('2026-11-26T10:00:00Z'),
        updated_at: new Date(),
      }
      store.set(key, saved)
      return saved
    },
    remove: async (userId: string, uri: string) => {
      const key = `${userId}|${uri}`
      const row = store.get(key) ?? null
      store.delete(key)
      return row
    },
    listForUris: async (userId: string, uris: string[]) => uris.filter((uri) => store.has(`${userId}|${uri}`)),
    page: async (userId: string, limit: number) =>
      [...store.values()].filter((row) => row.user_id === userId).slice(0, limit + 1),
    pendingCounts: async (userId: string, statuses: string[]) => {
      const counts: Record<string, number> = {}
      for (const row of store.values()) {
        if (row.user_id === userId && statuses.includes(row.network_status)) counts[row.platform] = (counts[row.platform] ?? 0) + 1
      }
      return counts
    },
    pendingFor: async (userId: string, platform: string, statuses: string[], limit: number) =>
      [...store.values()].filter((row) => row.user_id === userId && row.platform === platform && statuses.includes(row.network_status)).slice(0, limit),
  },
}))
vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: async () => ({ restore: mockRestore }),
  getStoredBlueskySession: mockStoredSession,
}))
vi.mock('@atproto/api', () => ({
  Agent: class {
    getPosts = agent.getPosts
    app = { bsky: { bookmark: { createBookmark: agent.createBookmark, deleteBookmark: agent.deleteBookmark } } }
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
const STATUS_URL = 'https://mamot.fr/@mediapart/113000000000000042'
const VIDEO_URL = 'https://www.youtube.com/watch?v=abcdefghijk'
const SEARCH_URL = 'https://piaille.fr/api/v2/search'
const OLD_MASTODON_SCOPES = 'read write:follows write:statuses write:media write:favourites'

const request = (search = '') => ({ nextUrl: { searchParams: new URLSearchParams(search) } })

async function bookmark(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/bookmark/route')
  return (POST as any)(request(), body, session)
}

async function list(search = '', session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/bookmarks/route')
  return (GET as any)(request(search), {}, session)
}

async function sendPending(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/bookmarks/route')
  return (POST as any)(request(), body, session)
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

const xrpcError = (status: number, message: string) => Object.assign(new Error(message), { status })
const calledUrls = () => mockFetch.mock.calls.map((call) => call[0] as string)
const historyKinds = () => mockHistoryRecord.mock.calls.map((call) => call[0].kind)

function mastodonReplies(replies: { search?: any; action?: any } = {}) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith(SEARCH_URL)) {
      return replies.search ?? json(200, { statuses: [{ id: '777', url: STATUS_URL, bookmarked: false, account: { acct: 'mediapart@mamot.fr' } }] })
    }
    if (url.startsWith('https://piaille.fr/api/v1/statuses/')) return replies.action ?? json(200, { id: '777' })
    if (url.startsWith('https://public.api.bsky.app/')) return json(200, { posts: [] })
    if (url.startsWith('https://www.youtube.com/oembed')) return json(200, { title: 'Une vidéo', author_name: 'La chaîne' })
    if (url.startsWith('https://mamot.fr/api/v1/statuses/')) return json(200, { content: '<p>Bonjour</p>', account: { acct: 'mediapart' } })
    throw new Error(`appel inattendu : ${url}`)
  })
}

describe('les signets — routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    store.clear()
    vi.stubGlobal('fetch', mockFetch)

    mockGetProviderAccount.mockImplementation(async (provider: string) => provider === 'bluesky'
      ? { provider_account_id: DID, access_token: 'unused', scope: BLUESKY_REQUESTED_SCOPE }
      : { provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES })
    mockStoredSession.mockResolvedValue({ tokenSet: { scope: BLUESKY_REQUESTED_SCOPE } })
    mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: 'https://piaille.fr' }])
    mockGetFediverseInstance.mockResolvedValue(null)
    mockHistoryRecord.mockResolvedValue(undefined)
    mockRestore.mockResolvedValue({ did: DID })
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
    agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: AT_URI, cid: 'bafycid', author: { handle: 'auteur.bsky.social' }, viewer: {} }] } })
    agent.createBookmark.mockResolvedValue({ success: true })
    agent.deleteBookmark.mockResolvedValue({ success: true })
    mastodonReplies()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('a ses limites : 100 / 5 min pour le bouton, 60 / 5 min pour la liste', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/bookmark']).toMatchObject({ maxRequests: 100, identifier: 'userId' })
    expect(RATE_LIMIT_CONFIGS['/api/contents/bookmarks']).toMatchObject({ maxRequests: 60, identifier: 'userId' })
  })

  it('refuse sans session, et un uri qui n’est pas un post', async () => {
    expect((await bookmark({ platform: 'bluesky', uri: AT_URI }, null)).status).toBe(401)
    const bad = await bookmark({ platform: 'bluesky', uri: 'https://evil.example/x' })
    expect(bad.status).toBe(400)
    expect(bad.data.code).toBe('ERR_SRV_VALIDATION')
    expect((await bookmark({ platform: 'youtube', uri: 'https://www.youtube.com/watch?v=x' })).status).toBe(400)
  })

  describe('Bluesky', () => {
    it('pose le signet chez nous et sur Bluesky, avec le cid lu par getPosts ; au journal une fois', async () => {
      const response = await bookmark({ platform: 'bluesky', uri: AT_URI })
      expect(response.status ?? 200).toBe(200)
      expect(response.data).toEqual({ platform: 'bluesky', uri: AT_URI, bookmarked: true, network: 'sent', code: null, canReconnect: false })
      expect(agent.createBookmark).toHaveBeenCalledWith({ uri: AT_URI, cid: 'bafycid' })
      expect(store.get(`user-1|${AT_URI}`)).toMatchObject({ network_status: 'sent', cid: 'bafycid', author: 'auteur.bsky.social' })
      expect(historyKinds()).toEqual(['bookmark'])
      expect(mockHistoryRecord.mock.calls[0][0]).toMatchObject({ platform: 'bluesky', url: 'https://bsky.app/profile/auteur.bsky.social/post/3lpost', author: 'auteur.bsky.social' })

      // Refait : rien de plus, ni sur le réseau ni au journal.
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      expect(agent.createBookmark).toHaveBeenCalledTimes(1)
      expect(historyKinds()).toEqual(['bookmark'])
    })

    it('déjà en signet sur Bluesky (viewer.bookmarked) : pas de second createBookmark', async () => {
      agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: AT_URI, cid: 'bafycid', author: { handle: 'a.b' }, viewer: { bookmarked: true } }] } })
      const body = (await bookmark({ platform: 'bluesky', uri: AT_URI })).data
      expect(body.network).toBe('sent')
      expect(agent.createBookmark).not.toHaveBeenCalled()
    })

    it('une session d’avant les signets : gardé chez nous, sans appeler Bluesky, reconnexion proposée', async () => {
      mockStoredSession.mockResolvedValue({ tokenSet: { scope: 'atproto repo:app.bsky.feed.like?action=create&action=delete' } })
      const response = await bookmark({ platform: 'bluesky', uri: AT_URI })
      expect(response.status ?? 200).toBe(200)
      expect(response.data).toMatchObject({ bookmarked: true, network: 'scope_missing', code: 'ERR_FEED_SCOPE_MISSING', canReconnect: true })
      expect(mockRestore).not.toHaveBeenCalled()
      expect(agent.createBookmark).not.toHaveBeenCalled()
      expect(store.get(`user-1|${AT_URI}`)?.network_status).toBe('scope_missing')
      expect(historyKinds()).toEqual(['bookmark'])
    })

    it('transition:generic couvre les signets', async () => {
      mockStoredSession.mockResolvedValue({ tokenSet: { scope: 'atproto transition:generic' } })
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI })).data.network).toBe('sent')
    })

    it('le PDS refuse (403) : droit manquant, gardé chez nous', async () => {
      mockStoredSession.mockResolvedValue({ tokenSet: {} })
      agent.createBookmark.mockRejectedValue(xrpcError(403, 'Missing required scope'))
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI })).data).toMatchObject({ network: 'scope_missing', canReconnect: true })
    })

    it('Bluesky muet : gardé chez nous, `failed` avec son code ; 429 n’est jamais une reconnexion', async () => {
      agent.createBookmark.mockRejectedValue(xrpcError(502, 'Bad gateway'))
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI })).data).toMatchObject({ network: 'failed', code: 'ERR_FEED_NETWORK_UNAVAILABLE', canReconnect: false })
      store.clear()
      agent.createBookmark.mockRejectedValue(xrpcError(429, 'Rate limited'))
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI })).data).toMatchObject({ network: 'failed', code: 'ERR_FEED_NETWORK_RATE_LIMITED', canReconnect: false })
    })

    it('réseau pas lié : gardé chez nous (`not_linked`), aucune reconnexion proposée', async () => {
      mockGetProviderAccount.mockResolvedValue(null)
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI })).data).toMatchObject({ bookmarked: true, network: 'not_linked', code: 'ERR_AUTH_PROVIDER_MISSING', canReconnect: false })
    })

    it('retirer : sur Bluesky puis chez nous, au journal', async () => {
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      const response = await bookmark({ platform: 'bluesky', uri: AT_URI, undo: true })
      expect(response.data).toEqual({ platform: 'bluesky', uri: AT_URI, bookmarked: false, network: null, code: null, canReconnect: false })
      expect(agent.deleteBookmark).toHaveBeenCalledWith({ uri: AT_URI })
      expect(store.has(`user-1|${AT_URI}`)).toBe(false)
      expect(historyKinds()).toEqual(['bookmark', 'unbookmark'])
    })

    it('retirer un signet resté chez nous : pas d’appel au réseau', async () => {
      mockStoredSession.mockResolvedValue({ tokenSet: { scope: 'atproto' } })
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      await bookmark({ platform: 'bluesky', uri: AT_URI, undo: true })
      expect(agent.deleteBookmark).not.toHaveBeenCalled()
      expect(store.size).toBe(0)
    })

    it('retirer quand Bluesky est muet : le signet reste, l’erreur remonte (502) ; rien au journal', async () => {
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      agent.deleteBookmark.mockRejectedValue(xrpcError(503, 'Unavailable'))
      const response = await bookmark({ platform: 'bluesky', uri: AT_URI, undo: true })
      expect(response.status).toBe(502)
      expect((response.data).code).toBe('ERR_FEED_NETWORK_UNAVAILABLE')
      expect(store.has(`user-1|${AT_URI}`)).toBe(true)
      expect(historyKinds()).toEqual(['bookmark'])
    })

    it('retirer quand le compte a été délié : retiré chez nous quand même', async () => {
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      mockGetProviderAccount.mockResolvedValue(null)
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI, undo: true })).status ?? 200).toBe(200)
      expect(store.size).toBe(0)
    })

    it('retirer ce qui n’est pas en signet : rien, ni réseau ni journal', async () => {
      expect((await bookmark({ platform: 'bluesky', uri: AT_URI, undo: true })).data.bookmarked).toBe(false)
      expect(agent.deleteBookmark).not.toHaveBeenCalled()
      expect(mockHistoryRecord).not.toHaveBeenCalled()
    })
  })

  describe('Mastodon', () => {
    it('cherche le statut sur l’instance de la personne, puis /bookmark avec son jeton', async () => {
      const body = (await bookmark({ platform: 'mastodon', uri: STATUS_URL })).data
      expect(body).toMatchObject({ bookmarked: true, network: 'sent' })
      expect(calledUrls()).toContain('https://piaille.fr/api/v1/statuses/777/bookmark')
      const call = mockFetch.mock.calls.find((c) => c[0] === 'https://piaille.fr/api/v1/statuses/777/bookmark')!
      expect(call[1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer masto-token' } })
      expect(store.get(`user-1|${STATUS_URL}`)).toMatchObject({ author: 'mediapart@mamot.fr', url: STATUS_URL })
    })

    it('un jeton d’avant les signets (sans write:bookmarks) : gardé chez nous, sans appeler l’instance', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: OLD_MASTODON_SCOPES })
      const body = (await bookmark({ platform: 'mastodon', uri: STATUS_URL })).data
      expect(body).toMatchObject({ network: 'scope_missing', code: 'ERR_FEED_SCOPE_MISSING', canReconnect: true })
      expect(calledUrls()).toEqual([])
      expect(store.get(`user-1|${STATUS_URL}`)).toMatchObject({ network_status: 'scope_missing', author: 'mediapart@mamot.fr' })
    })

    it('un compte Fediverse (read) : droit manquant, se reconnecter n’y changerait rien', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 't', scope: 'read' })
      mockGetFediverseInstance.mockResolvedValue({ instance_type: 'misskey' })
      expect((await bookmark({ platform: 'mastodon', uri: STATUS_URL })).data).toMatchObject({ network: 'scope_missing', canReconnect: false })
    })

    it('déjà en signet sur l’instance : pas de second /bookmark', async () => {
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, bookmarked: true }] }) })
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      expect(calledUrls().some((url) => url.endsWith('/bookmark'))).toBe(false)
    })

    it('retirer : /unbookmark, puis chez nous', async () => {
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      mastodonReplies({ search: json(200, { statuses: [{ id: '777', url: STATUS_URL, bookmarked: true }] }) })
      expect((await bookmark({ platform: 'mastodon', uri: STATUS_URL, undo: true })).status ?? 200).toBe(200)
      expect(calledUrls()).toContain('https://piaille.fr/api/v1/statuses/777/unbookmark')
      expect(store.size).toBe(0)
    })

    it('une instance qui répond 429 : gardé chez nous, `failed`, jamais une reconnexion', async () => {
      mastodonReplies({ action: json(429, {}, { 'Retry-After': '60' }) })
      expect((await bookmark({ platform: 'mastodon', uri: STATUS_URL })).data).toMatchObject({ network: 'failed', code: 'ERR_FEED_NETWORK_RATE_LIMITED', canReconnect: false })
    })
  })

  describe('YouTube', () => {
    it('chez gps.social seulement (`local_only`), la chaîne lue par oEmbed ; aucun compte demandé', async () => {
      const body = (await bookmark({ platform: 'youtube', uri: VIDEO_URL })).data
      expect(body).toEqual({ platform: 'youtube', uri: VIDEO_URL, bookmarked: true, network: 'local_only', code: null, canReconnect: false })
      expect(mockGetProviderAccount).not.toHaveBeenCalled()
      expect(store.get(`user-1|${VIDEO_URL}`)).toMatchObject({ author: 'La chaîne', url: VIDEO_URL })
      await bookmark({ platform: 'youtube', uri: VIDEO_URL, undo: true })
      expect(historyKinds()).toEqual(['bookmark', 'unbookmark'])
    })
  })

  describe('la liste des Réglages', () => {
    it('relit chaque post au réseau sans jeton ; `post: null` quand il ne se relit plus ; jamais de texte gardé', async () => {
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      await bookmark({ platform: 'youtube', uri: VIDEO_URL })
      for (const row of store.values()) expect(Object.keys(row)).not.toContain('text')

      const response = await list()
      expect(response.status ?? 200).toBe(200)
      const page = response.data
      expect(page.bookmarks).toHaveLength(3)
      const byPlatform = Object.fromEntries(page.bookmarks.map((b: any) => [b.platform, b]))
      expect(byPlatform.bluesky.post).toBeNull() // l'AppView publique a répondu sans lui : supprimé
      expect(byPlatform.bluesky.unavailable).toBe('removed')
      expect(byPlatform.mastodon.post).toMatchObject({ text: 'Bonjour', handle: 'mediapart@mamot.fr' })
      expect(byPlatform.mastodon.unavailable).toBeNull()
      expect(byPlatform.youtube.post).toMatchObject({ text: 'Une vidéo', displayName: 'La chaîne' })
      // La vignette se tire de l'identifiant de la vidéo quand l'oEmbed n'en donne pas.
      expect(byPlatform.youtube.post.media).toMatchObject({ url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', type: 'video/youtube' })
      expect(page.nextCursor).toBeNull()
      expect(page.rights).toEqual({ bluesky: 'ok', mastodon: 'ok' })
      expect(page.pending).toEqual({ bluesky: 0, mastodon: 0 })
      // La lecture de l'instance de l'auteur passe la garde d'hôtes, sans jeton.
      const read = mockFetch.mock.calls.find((c) => (c[0] as string).startsWith('https://mamot.fr/api/v1/statuses/'))!
      expect(read[1]?.headers?.Authorization).toBeUndefined()
      expect(mockAssertSafeHost).toHaveBeenCalledWith('mamot.fr')
    })

    it('supprimé ou muet (27/11) : le réseau qui dit « n’existe plus » ≠ le réseau qui ne répond pas', async () => {
      await bookmark({ platform: 'bluesky', uri: AT_URI })
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      await bookmark({ platform: 'youtube', uri: VIDEO_URL })

      // Tous muets : AppView en 502, instance qui ne répond pas, YouTube qui redirige (page de consentement).
      mockFetch.mockImplementation(async (url: string) => {
        if (url.startsWith('https://public.api.bsky.app/')) return json(502, {})
        if (url.startsWith('https://mamot.fr/api/v1/statuses/')) throw new Error('timeout')
        if (url.startsWith('https://www.youtube.com/oembed')) throw new TypeError('redirect mode is set to error')
        throw new Error(`appel inattendu : ${url}`)
      })
      let byPlatform = Object.fromEntries((await list()).data.bookmarks.map((b: any) => [b.platform, b]))
      expect(byPlatform.bluesky).toMatchObject({ post: null, unavailable: 'unknown' })
      expect(byPlatform.mastodon).toMatchObject({ post: null, unavailable: 'unknown' })
      // La vidéo garde sa carte : sa vignette, la chaîne gardée au signet, pas de titre.
      expect(byPlatform.youtube).toMatchObject({
        unavailable: null,
        post: { text: '', displayName: 'La chaîne', media: { url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg' } },
      })

      // Tous disent « n'existe plus » : statut Mastodon 404, oEmbed 400 (vidéo supprimée).
      mockFetch.mockImplementation(async (url: string) => {
        if (url.startsWith('https://public.api.bsky.app/')) return json(200, { posts: [] })
        if (url.startsWith('https://mamot.fr/api/v1/statuses/')) return json(404, { error: 'Record not found' })
        if (url.startsWith('https://www.youtube.com/oembed')) return json(400, {})
        throw new Error(`appel inattendu : ${url}`)
      })
      byPlatform = Object.fromEntries((await list()).data.bookmarks.map((b: any) => [b.platform, b]))
      expect(byPlatform.bluesky).toMatchObject({ post: null, unavailable: 'removed' })
      expect(byPlatform.mastodon).toMatchObject({ post: null, unavailable: 'removed' })
      expect(byPlatform.youtube).toMatchObject({ post: null, unavailable: 'removed' })
      // Rien n'est retiré tout seul.
      expect(store.size).toBe(3)

      // YouTube 401 (privée, ou intégration interdite) : on ne sait pas — la carte, sans titre.
      mockFetch.mockImplementation(async (url: string) => {
        if (url.startsWith('https://public.api.bsky.app/')) return json(200, { posts: [] })
        if (url.startsWith('https://mamot.fr/api/v1/statuses/')) return json(401, {})
        if (url.startsWith('https://www.youtube.com/oembed')) return json(401, {})
        throw new Error(`appel inattendu : ${url}`)
      })
      byPlatform = Object.fromEntries((await list()).data.bookmarks.map((b: any) => [b.platform, b]))
      expect(byPlatform.mastodon).toMatchObject({ post: null, unavailable: 'unknown' })
      expect(byPlatform.youtube).toMatchObject({ unavailable: null, post: { text: '' } })
    })

    it('un curseur illisible : 400', async () => {
      expect((await list('cursor=pas-un-curseur')).status).toBe(400)
    })

    it('après une reconnexion, « Envoyer » pose sur le réseau les signets restés chez nous', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: OLD_MASTODON_SCOPES })
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      expect((await list()).data.pending.mastodon).toBe(1)

      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES })
      const response = await sendPending({ platform: 'mastodon' })
      expect(response.data).toEqual({ platform: 'mastodon', sent: 1, remaining: 0, code: null })
      expect(store.get(`user-1|${STATUS_URL}`)?.network_status).toBe('sent')
      // Rejouer n'écrit pas un second geste au journal.
      expect(historyKinds()).toEqual(['bookmark'])
    })

    it('« Envoyer » sans le droit : rien d’envoyé, le code le dit', async () => {
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '42', access_token: 'masto-token', scope: OLD_MASTODON_SCOPES })
      await bookmark({ platform: 'mastodon', uri: STATUS_URL })
      expect((await sendPending({ platform: 'mastodon' })).data).toMatchObject({ sent: 0, remaining: 1, code: 'ERR_FEED_SCOPE_MISSING' })
    })
  })
})
