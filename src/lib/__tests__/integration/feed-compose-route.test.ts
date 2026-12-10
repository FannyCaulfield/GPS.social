import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { MASTODON_APP_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * GET et POST /api/contents/post — publier un post depuis l'onglet Feeds (bouton +, 04/11/2026).
 * Route et service réels ; middleware, repositories, Redis, client OAuth Bluesky, agent atproto,
 * quota, résolution d'hôte, logger et `fetch` mockés (`TEST_SKIP_DB=1`). Aucun post réel : rien
 * ici ne parle à Bluesky ni à une instance Mastodon.
 */

const mockGetProviderAccount = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockGetFediverseInstance = vi.fn()
const mockGetFeedConsentState = vi.fn()
const mockRestore = vi.fn()
const mockCheckQuota = vi.fn()
const mockConsumeQuota = vi.fn()
const mockAssertSafeHost = vi.fn()
const mockRedisGet = vi.fn()
const mockRecordPublished = vi.fn()
const mockRedisSet = vi.fn()
const mockFetch = vi.fn()
const agent = { uploadBlob: vi.fn(), post: vi.fn(), resolveHandle: vi.fn() }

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
vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({
  pgConsentRepository: { getFeedConsentState: mockGetFeedConsentState },
}))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))
vi.mock('@/lib/repositories/network/pg-feed-published-posts-repository', () => ({
  pgFeedPublishedPostsRepository: { record: mockRecordPublished },
}))
vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: async () => ({ restore: mockRestore }),
}))
vi.mock('@/lib/services/rateLimitService', () => ({
  checkRateLimit: mockCheckQuota,
  consumeRateLimit: mockConsumeQuota,
}))
vi.mock('@atproto/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@atproto/api')>()),
  Agent: class {
    uploadBlob = agent.uploadBlob
    post = agent.post
    resolveHandle = agent.resolveHandle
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
const POST_URI = `at://${DID}/app.bsky.feed.post/3lnewpost`
const KEY = '7f9c2a1e-4b3d-4e8f-9a6b-1c2d3e4f5a6b'
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
const INSTANCE = 'https://piaille.fr'

function request(entries: Array<[string, string | Blob]>) {
  const form = new FormData()
  for (const [key, value] of entries) form.append(key, value)
  return { headers: new Headers({ 'content-length': '1000' }), formData: async () => form, nextUrl: { searchParams: new URLSearchParams() } }
}

async function publish(entries: Array<[string, string | Blob]>, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/post/route')
  const response = await (POST as any)(request(entries), {}, session)
  return { status: response.status ?? 200, data: response.data }
}

async function limits(session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/post/route')
  const response = await (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {}, session)
  return { status: response.status ?? 200, data: response.data }
}

const post = (network: string, text = 'Bonjour depuis GPS.social', extra: Array<[string, string | Blob]> = []) =>
  publish([['network', network], ['text', text], ['key', KEY], ...extra])

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

type Reply = ReturnType<typeof json> | Error
/** L'instance de la personne : ses limites, l'envoi d'une image, la publication. */
function mastodonReplies(replies: { instance?: Reply; media?: Reply; mediaCheck?: Reply[]; status?: Reply }) {
  const checks = [...(replies.mediaCheck ?? [])]
  mockFetch.mockImplementation(async (url: string) => {
    const pick = (reply: Reply | undefined, fallback: Reply) => {
      const chosen = reply ?? fallback
      if (chosen instanceof Error) throw chosen
      return chosen
    }
    if (url === `${INSTANCE}/api/v2/instance`) return pick(replies.instance, json(200, { configuration: { statuses: { max_characters: 500, characters_reserved_per_url: 23, max_media_attachments: 4 } } }))
    if (url === `${INSTANCE}/api/v2/media`) return pick(replies.media, json(200, { id: 'media-1' }))
    if (url.startsWith(`${INSTANCE}/api/v1/media/`)) return pick(checks.shift(), json(200, { id: 'media-1' }))
    if (url === `${INSTANCE}/api/v1/statuses`) return pick(replies.status, json(200, { id: '1', uri: `${INSTANCE}/users/flora/statuses/1`, url: `${INSTANCE}/@flora/1` }))
    throw new Error(`appel inattendu : ${url}`)
  })
}

const callTo = (url: string) => mockFetch.mock.calls.find((call) => call[0] === url)

const VIDEO_ID = 'dQw4w9WgXcQ'
const VIDEO = `https://www.youtube.com/watch?v=${VIDEO_ID}`
const THUMBNAIL = `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`
/** La vignette servie par i.ytimg.com (un faux de test, lu par `arrayBuffer`). */
const image = (bytes: Uint8Array, status = 200) => ({ ok: status === 200, status, headers: new Headers(), arrayBuffer: async () => bytes.slice().buffer })
/** Les appels vers i.ytimg.com rendent `reply` ; le reste, l'instance Mastodon de mastodonReplies. */
function thumbnailReply(reply: ReturnType<typeof image> | Error) {
  const instance = mockFetch.getMockImplementation()
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.startsWith('https://i.ytimg.com/')) {
      if (reply instanceof Error) throw reply
      return reply
    }
    return instance!(url, init)
  })
}
const share: Array<[string, string]> = [['link', `https://youtu.be/${VIDEO_ID}`], ['linkTitle', 'Le titre de la vidéo'], ['linkDescription', 'Arte · @arte']]
const xrpcError = (status: number, message: string, headers?: Record<string, string>) => Object.assign(new Error(message), { status, headers })

describe('publier un post depuis Feeds — route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.useRealTimers()
    vi.stubGlobal('fetch', mockFetch)

    mockGetProviderAccount.mockImplementation(async (provider: string) => provider === 'bluesky'
      ? { provider_account_id: DID, access_token: 'unused', scope: 'atproto transition:generic' }
      : { provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES })
    mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: INSTANCE }])
    mockGetFediverseInstance.mockResolvedValue(null)
    mockGetFeedConsentState.mockResolvedValue({ value: true, origin: 'sheet', seenAt: '2026-10-01T00:00:00Z' })
    mockRestore.mockResolvedValue({ did: DID })
    mockCheckQuota.mockResolvedValue({ allowed: true })
    mockConsumeQuota.mockResolvedValue({ success: true })
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue(true)
    mockRecordPublished.mockResolvedValue(undefined)
    agent.uploadBlob.mockResolvedValue({ data: { blob: { $type: 'blob', ref: { $link: 'bafy-img' }, mimeType: 'image/jpeg', size: 10 } } })
    agent.post.mockResolvedValue({ uri: POST_URI, cid: 'bafy-post' })
    mastodonReplies({})
  })

  it('une limite de requêtes explicite', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/post']).toMatchObject({ maxRequests: 40, identifier: 'userId' })
  })

  describe('GET : les limites', () => {
    it('Bluesky 300, Mastodon lu sur l’instance après la garde SSRF, et si la personne partage ses posts', async () => {
      mastodonReplies({ instance: json(200, { configuration: { statuses: { max_characters: 1000, characters_reserved_per_url: 23, max_media_attachments: 4 } } }) })
      const res = await limits()
      expect(res.status).toBe(200)
      expect(res.data).toEqual({
        bluesky: { maxCharacters: 300, maxImages: 4 },
        mastodon: { maxCharacters: 1000, urlLength: 23, maxImages: 4 },
        sharesPosts: true,
      })
      expect(mockAssertSafeHost).toHaveBeenCalledWith('piaille.fr')
    })

    it('instance muette : les valeurs par défaut ; consentement illisible : null ; Bluesky non lié : null', async () => {
      mockGetProviderAccount.mockImplementation(async (provider: string) => provider === 'bluesky' ? null : { access_token: 't', scope: MASTODON_APP_SCOPES })
      mastodonReplies({ instance: new Error('ECONNRESET') })
      mockGetFeedConsentState.mockRejectedValue(new Error('db down'))
      const res = await limits()
      expect(res.data).toEqual({ bluesky: null, mastodon: { maxCharacters: 500, urlLength: 23, maxImages: 4 }, sharesPosts: null })
    })

    it('partage par défaut (sheet jamais vue, 10/11) : sharesPosts true ; un « non » : false', async () => {
      mockGetFeedConsentState.mockResolvedValue({ value: true, origin: 'default', seenAt: null })
      expect((await limits()).data.sharesPosts).toBe(true)
      mockGetFeedConsentState.mockResolvedValue({ value: false, origin: 'settings', seenAt: '2026-10-09T10:00:00.000Z' })
      expect((await limits()).data.sharesPosts).toBe(false)
    })
  })

  describe('POST : la validation', () => {
    it('400 ERR_SRV_VALIDATION : texte vide, réseau inconnu, corps trop gros ; 401 sans session', async () => {
      expect((await post('bluesky', '   ')).data.code).toBe('ERR_SRV_VALIDATION')
      expect((await post('twitter')).data.code).toBe('ERR_SRV_VALIDATION')
      const { POST } = await import('@/app/api/contents/post/route')
      const huge = await (POST as any)({ headers: new Headers({ 'content-length': String(10 * 1024 * 1024) }), formData: async () => new FormData() }, {}, SESSION)
      expect(huge.status).toBe(400)
      expect((await post('bluesky', 'a')).status).toBe(200)
      const anonymous = await publish([['network', 'bluesky'], ['text', 'a'], ['key', KEY]], null)
      expect(anonymous.status).toBe(401)
    })
  })

  describe('Bluesky', () => {
    it('200 : publie avec la session restaurée (DPoP), liens en facets, compte une création au quota', async () => {
      const res = await post('bluesky', 'Lire https://exemple.org/article')
      expect(res.status).toBe(200)
      expect(res.data).toEqual({ network: 'bluesky', uri: POST_URI, url: `https://bsky.app/profile/${DID}/post/3lnewpost` })
      expect(mockRestore).toHaveBeenCalledWith(DID)
      const record = agent.post.mock.calls[0][0]
      expect(record.text).toBe('Lire https://exemple.org/article')
      expect(record.facets?.[0]?.features?.[0]).toMatchObject({ $type: 'app.bsky.richtext.facet#link', uri: 'https://exemple.org/article' })
      expect(record.embed).toBeUndefined()
      expect(mockConsumeQuota).toHaveBeenCalledWith('user-1', 1)
      expect(mockRedisSet).toHaveBeenCalledWith(`feed:compose:user-1:${KEY}:bluesky`, expect.any(String), 86400)
      // La trace pour la recherche (119) : jamais le texte.
      expect(mockRecordPublished).toHaveBeenCalledWith('user-1', 'bluesky', POST_URI, `https://bsky.app/profile/${DID}/post/3lnewpost`, 0, KEY, null)
    })

    it('une image : envoyée en blob, avec sa description et son cadrage', async () => {
      const res = await post('bluesky', 'Une photo', [['image', new Blob([JPEG])], ['alt', 'Un chat'], ['width', '800'], ['height', '600']])
      expect(res.status).toBe(200)
      expect(agent.uploadBlob).toHaveBeenCalledWith(expect.any(Uint8Array), { encoding: 'image/jpeg' })
      expect(agent.post.mock.calls[0][0].embed).toMatchObject({
        $type: 'app.bsky.embed.images',
        images: [{ alt: 'Un chat', aspectRatio: { width: 800, height: 600 } }],
      })
    })

    it('400 ERR_FEED_POST_TOO_LONG au-delà de 300 graphèmes, sans appel au réseau', async () => {
      const res = await post('bluesky', 'x'.repeat(301))
      expect(res.status).toBe(400)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_POST_TOO_LONG', network: 'bluesky', limit: 300 })
      expect(mockRestore).not.toHaveBeenCalled()
    })

    it('rejouer la même clé rend le post déjà publié, sans republier', async () => {
      mockRedisGet.mockResolvedValue(JSON.stringify({ network: 'bluesky', uri: POST_URI, url: 'https://bsky.app/x' }))
      const res = await post('bluesky')
      expect(res.data.uri).toBe(POST_URI)
      expect(agent.post).not.toHaveBeenCalled()
      expect(mockRecordPublished).not.toHaveBeenCalled()
    })

    it('quota de l’app atteint : 429 ERR_FEED_NETWORK_RATE_LIMITED, jamais une reconnexion', async () => {
      mockCheckQuota.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 })
      const res = await post('bluesky')
      expect(res.status).toBe(429)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED', retryAfter: 120 })
    })

    it('les erreurs de Bluesky : 429, session morte, image refusée, post refusé, panne', async () => {
      agent.post.mockRejectedValueOnce(xrpcError(429, 'Rate Limit Exceeded', { 'retry-after': '60' }))
      expect((await post('bluesky')).data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED' })
      mockRestore.mockResolvedValueOnce(null)
      expect((await post('bluesky')).data).toMatchObject({ code: 'ERR_AUTH_REAUTH_REQUIRED', requiresReauth: true })
      agent.uploadBlob.mockRejectedValueOnce(xrpcError(400, 'BlobTooLarge'))
      expect((await post('bluesky', 'a', [['image', new Blob([JPEG])], ['alt', 'a']])).data).toMatchObject({ code: 'ERR_FEED_MEDIA_REJECTED' })
      agent.post.mockRejectedValueOnce(xrpcError(400, 'InvalidRecord'))
      expect((await post('bluesky')).data).toMatchObject({ code: 'ERR_FEED_PUBLISH_REJECTED' })
      agent.post.mockRejectedValueOnce(xrpcError(502, 'Bad Gateway'))
      expect((await post('bluesky')).data).toMatchObject({ code: 'ERR_FEED_NETWORK_UNAVAILABLE' })
      expect(mockRedisSet).not.toHaveBeenCalled()
      expect(mockRecordPublished).not.toHaveBeenCalled()
    })

    it('la trace ne s’écrit pas (119 absente, base en panne) : le post est publié quand même', async () => {
      mockRecordPublished.mockRejectedValue(new Error('relation "network.feed_published_posts" does not exist'))
      const res = await post('bluesky')
      expect(res.status).toBe(200)
      expect(res.data.uri).toBe(POST_URI)
    })

    it('Bluesky non lié : 400 ERR_AUTH_PROVIDER_MISSING', async () => {
      mockGetProviderAccount.mockResolvedValue(null)
      expect((await post('bluesky')).data).toMatchObject({ code: 'ERR_AUTH_PROVIDER_MISSING', network: 'bluesky' })
    })
  })

  describe('Mastodon', () => {
    it('200 : publie en public sur l’instance de la personne, avec la clé d’idempotence', async () => {
      const res = await post('mastodon')
      expect(res.status).toBe(200)
      expect(res.data).toEqual({ network: 'mastodon', uri: `${INSTANCE}/@flora/1`, url: `${INSTANCE}/@flora/1` })
      const [, init] = callTo(`${INSTANCE}/api/v1/statuses`)!
      expect(init.headers).toMatchObject({ Authorization: 'Bearer masto-token', 'Idempotency-Key': KEY })
      expect(JSON.parse(init.body)).toEqual({ status: 'Bonjour depuis GPS.social', visibility: 'public' })
    })

    it('une image : envoyée avec sa description, attendue si l’instance la traite encore (202)', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 })
      mastodonReplies({ media: json(202, { id: 'media-9' }), mediaCheck: [json(206, {}), json(200, { id: 'media-9' })] })
      const res = await post('mastodon', 'Une photo', [['image', new Blob([JPEG])], ['alt', 'Un chat']])
      expect(res.status).toBe(200)
      const [, mediaInit] = callTo(`${INSTANCE}/api/v2/media`)!
      expect((mediaInit.body as FormData).get('description')).toBe('Un chat')
      const [, statusInit] = callTo(`${INSTANCE}/api/v1/statuses`)!
      expect(JSON.parse(statusInit.body).media_ids).toEqual(['media-9'])
      expect(mockRecordPublished).toHaveBeenCalledWith('user-1', 'mastodon', `${INSTANCE}/@flora/1`, `${INSTANCE}/@flora/1`, 1, KEY, null)
    })

    it('trop long pour l’instance (limite lue sur /api/v2/instance) : 400 sans publier', async () => {
      const res = await post('mastodon', 'x'.repeat(501))
      expect(res.data).toMatchObject({ code: 'ERR_FEED_POST_TOO_LONG', network: 'mastodon', limit: 500 })
      expect(callTo(`${INSTANCE}/api/v1/statuses`)).toBeUndefined()
    })

    it('429 de l’instance : ERR_FEED_NETWORK_RATE_LIMITED, jamais une reconnexion', async () => {
      mastodonReplies({ status: json(429, {}, { 'retry-after': '30' }) })
      const res = await post('mastodon')
      expect(res.status).toBe(429)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_NETWORK_RATE_LIMITED', network: 'mastodon' })
    })

    it('jeton refusé : 401 ERR_AUTH_REAUTH_REQUIRED ; statut refusé : 422 ERR_FEED_PUBLISH_REJECTED ; panne : 502', async () => {
      mastodonReplies({ status: json(401, {}) })
      expect((await post('mastodon')).data).toMatchObject({ code: 'ERR_AUTH_REAUTH_REQUIRED', network: 'mastodon' })
      mastodonReplies({ status: json(422, { error: 'Validation failed: Text is invalid' }) })
      expect((await post('mastodon')).data).toMatchObject({ code: 'ERR_FEED_PUBLISH_REJECTED' })
      mastodonReplies({ status: new Error('ETIMEDOUT') })
      expect((await post('mastodon')).data).toMatchObject({ code: 'ERR_FEED_NETWORK_UNAVAILABLE' })
    })

    it('compte Fediverse (`read` seul) : 403 ERR_FEED_SCOPE_MISSING sans reconnexion possible, sans appel', async () => {
      mockGetProviderAccount.mockResolvedValue({ access_token: 't', scope: 'read' })
      mockGetFediverseInstance.mockResolvedValue({ instance_type: 'misskey' })
      const res = await post('mastodon')
      expect(res.status).toBe(403)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_SCOPE_MISSING', scope: 'write:statuses', canReconnect: false })
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('les droits d’avant F10 (`write:statuses write:media`) suffisent : aucune reconnexion', async () => {
      mockGetProviderAccount.mockResolvedValue({ access_token: 'old', scope: 'read write:follows write:statuses write:media' })
      expect((await post('mastodon', 'a', [['image', new Blob([JPEG])], ['alt', 'a']])).status).toBe(200)
    })
  })

  describe('partager une vidéo YouTube (10/12)', () => {
    it('400 ERR_SRV_VALIDATION : une adresse qui n’est pas YouTube, sans appel au réseau', async () => {
      const res = await post('bluesky', 'À voir', [['link', 'https://exemple.org/watch?v=dQw4w9WgXcQ']])
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(mockRestore).not.toHaveBeenCalled()
      expect(agent.post).not.toHaveBeenCalled()
    })

    it('Bluesky : la carte de lien (embed external), l’adresse réécrite, la vignette refaite depuis l’id et envoyée en blob', async () => {
      thumbnailReply(image(JPEG))
      const res = await post('bluesky', 'À voir absolument', share)
      expect(res.status).toBe(200)
      // L'adresse de la vignette est refaite par le serveur, aucune redirection suivie.
      const call = callTo(THUMBNAIL)
      expect(call?.[1]).toMatchObject({ redirect: 'error' })
      expect(agent.uploadBlob).toHaveBeenCalledWith(expect.any(Uint8Array), { encoding: 'image/jpeg' })
      const record = agent.post.mock.calls[0][0]
      expect(record.text).toBe('À voir absolument')
      expect(record.embed).toEqual({
        $type: 'app.bsky.embed.external',
        external: { uri: VIDEO, title: 'Le titre de la vidéo', description: 'Arte · @arte', thumb: expect.objectContaining({ $type: 'blob' }) },
      })
    })

    it('Bluesky : la vignette en échec (404, réseau coupé, pas une image) — la carte part sans image', async () => {
      for (const reply of [image(JPEG, 404), new Error('ECONNRESET'), image(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]))]) {
        vi.clearAllMocks()
        agent.post.mockResolvedValue({ uri: POST_URI, cid: 'bafy-post' })
        mockRestore.mockResolvedValue({ did: DID })
        mockCheckQuota.mockResolvedValue({ allowed: true })
        mockRedisGet.mockResolvedValue(null)
        mastodonReplies({})
        thumbnailReply(reply)
        const res = await post('bluesky', 'À voir', share)
        expect(res.status).toBe(200)
        expect(agent.uploadBlob).not.toHaveBeenCalled()
        expect(agent.post.mock.calls[0][0].embed).toEqual({
          $type: 'app.bsky.embed.external',
          external: { uri: VIDEO, title: 'Le titre de la vidéo', description: 'Arte · @arte' },
        })
      }
    })

    it('Bluesky : l’adresse ne compte pas dans les 300 graphèmes', async () => {
      thumbnailReply(new Error('pas de vignette'))
      expect((await post('bluesky', 'x'.repeat(300), share)).status).toBe(200)
    })

    it('Mastodon : l’adresse réécrite en fin de texte, aucune vignette téléchargée', async () => {
      const res = await post('mastodon', 'À voir absolument', share)
      expect(res.status).toBe(200)
      const body = JSON.parse(String(callTo(`${INSTANCE}/api/v1/statuses`)?.[1]?.body))
      expect(body.status).toBe(`À voir absolument\n\n${VIDEO}`)
      expect(body.media_ids).toBeUndefined()
      expect(mockFetch.mock.calls.some((entry) => String(entry[0]).startsWith('https://i.ytimg.com/'))).toBe(false)
    })

    it('Mastodon : la longueur se compte avec l’adresse (23) — 476 + 2 + 23 > 500 refusé', async () => {
      const res = await post('mastodon', 'x'.repeat(476), share)
      expect(res.status).toBe(400)
      expect(res.data).toMatchObject({ code: 'ERR_FEED_POST_TOO_LONG', network: 'mastodon', limit: 500 })
      expect((await post('mastodon', 'x'.repeat(475), share)).status).toBe(200)
    })
  })
})
