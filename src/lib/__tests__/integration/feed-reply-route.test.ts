import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { MASTODON_APP_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * POST /api/contents/reply — répondre à un post du feed, ou à une de ses réponses (26/11/2026).
 * Route et service réels ; middleware, repositories, Redis, client OAuth Bluesky, agent atproto,
 * quota, résolution d'hôte, logger et `fetch` mockés (`TEST_SKIP_DB=1`). Aucune réponse réelle.
 */

const mockGetProviderAccount = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockGetFediverseInstance = vi.fn()
const mockRestore = vi.fn()
const mockCheckQuota = vi.fn()
const mockConsumeQuota = vi.fn()
const mockAssertSafeHost = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockRecordPublished = vi.fn()
const mockFetch = vi.fn()
const agent = { getPosts: vi.fn(), post: vi.fn(), uploadBlob: vi.fn(), resolveHandle: vi.fn() }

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
  pgConsentRepository: { getFeedConsentState: vi.fn() },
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
    getPosts = agent.getPosts
    post = agent.post
    uploadBlob = agent.uploadBlob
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
const ROOT = 'at://did:plc:author000000000000000000/app.bsky.feed.post/3lroot'
const REPLY = 'at://did:plc:someone00000000000000000/app.bsky.feed.post/3lreply'
const MINE = `at://${DID}/app.bsky.feed.post/3lmine`
const KEY = '7f9c2a1e-4b3d-4e8f-9a6b-1c2d3e4f5a6b'
const INSTANCE = 'https://piaille.fr'
const MASTO_POST = 'https://mastodon.social/@author/111'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])

/** Le formulaire multipart de la route (les champs de Publier, plus uri et root). */
async function reply(body: Record<string, unknown>, session: any = SESSION, images: Array<{ alt: string }> = []) {
  const { POST } = await import('@/app/api/contents/reply/route')
  const form = new FormData()
  for (const [key, value] of Object.entries(body)) if (value !== undefined) form.append(key, String(value))
  for (const image of images) {
    form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'image.jpg')
    form.append('alt', image.alt)
  }
  const request = { headers: new Headers({ 'content-length': '1000' }), formData: async () => form, nextUrl: { searchParams: new URLSearchParams() } }
  const response = await (POST as any)(request, {}, session)
  return { status: response.status ?? 200, data: response.data }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

describe('répondre à un post du feed — route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)
    mockGetProviderAccount.mockImplementation(async (provider: string) => provider === 'bluesky'
      ? { provider_account_id: DID, access_token: 'unused', scope: 'atproto' }
      : { provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES })
    mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: INSTANCE }])
    mockGetFediverseInstance.mockResolvedValue(null)
    mockRestore.mockResolvedValue({ did: DID })
    mockCheckQuota.mockResolvedValue({ allowed: true })
    mockConsumeQuota.mockResolvedValue({ success: true })
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue(true)
    mockRecordPublished.mockResolvedValue(undefined)
    agent.getPosts.mockImplementation(async ({ uris }: { uris: string[] }) => ({
      data: { posts: uris.map((uri) => ({ uri, cid: `cid-${uri.slice(-6)}` })) },
    }))
    agent.post.mockResolvedValue({ uri: MINE, cid: 'bafy-mine' })
    mockFetch.mockImplementation(async (url: string) => {
      if (url.startsWith(`${INSTANCE}/api/v2/instance`)) return json(200, {})
      if (url.startsWith(`${INSTANCE}/api/v2/search`)) return json(200, { statuses: [{ id: '777', url: MASTO_POST, uri: MASTO_POST }] })
      if (url === `${INSTANCE}/api/v1/statuses`) return json(200, { id: '900', uri: `${INSTANCE}/users/flora/statuses/900`, url: `${INSTANCE}/@flora/900` })
      throw new Error(`appel inattendu : ${url}`)
    })
  })

  it('des limites de requêtes explicites (répondre, lire)', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/reply']).toMatchObject({ maxRequests: 40, identifier: 'userId' })
    expect(RATE_LIMIT_CONFIGS['/api/contents/replies']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
  })

  it('400 : texte vide, clé absente, adresse d’un autre réseau, champ en trop ; 401 sans session', async () => {
    const base = { network: 'bluesky', text: 'Merci !', key: KEY, uri: ROOT, root: ROOT }
    expect((await reply({ ...base, text: '   ' })).data.code).toBe('ERR_SRV_VALIDATION')
    expect((await reply({ ...base, key: undefined })).data.code).toBe('ERR_SRV_VALIDATION')
    expect((await reply({ ...base, uri: MASTO_POST })).data.code).toBe('ERR_SRV_VALIDATION')
    expect((await reply({ ...base, root: 'at://x' })).data.code).toBe('ERR_SRV_VALIDATION')
    expect((await reply(base, null)).status).toBe(401)
    expect(agent.post).not.toHaveBeenCalled()
  })

  it('Bluesky, au post : reply { root, parent } avec les cid lus au réseau, une création au quota, la trace', async () => {
    const res = await reply({ network: 'bluesky', text: 'Merci !', key: KEY, uri: ROOT, root: ROOT })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({ network: 'bluesky', uri: MINE, url: expect.stringContaining('bsky.app/profile/') })
    expect(agent.getPosts).toHaveBeenCalledWith({ uris: [ROOT] })
    const sent = agent.post.mock.calls[0][0]
    expect(sent.reply).toEqual({ root: { uri: ROOT, cid: 'cid-3lroot' }, parent: { uri: ROOT, cid: 'cid-3lroot' } })
    expect(sent.text).toBe('Merci !')
    expect(mockConsumeQuota).toHaveBeenCalledWith('user-1', 1)
    expect(mockRecordPublished).toHaveBeenCalledWith('user-1', 'bluesky', MINE, expect.any(String), 0, KEY)
  })

  it('Bluesky, à une réponse : parent = la réponse, root = le post', async () => {
    await reply({ network: 'bluesky', text: 'Oui', key: KEY, uri: REPLY, root: ROOT })
    expect(agent.getPosts).toHaveBeenCalledWith({ uris: [ROOT, REPLY] })
    expect(agent.post.mock.calls[0][0].reply).toEqual({
      root: { uri: ROOT, cid: 'cid-3lroot' },
      parent: { uri: REPLY, cid: 'cid-eply'.replace('eply', REPLY.slice(-6)) },
    })
  })

  it('Bluesky : le post ou la réponse disparus → 404 ERR_FEED_POST_NOT_FOUND, rien de publié', async () => {
    agent.getPosts.mockResolvedValue({ data: { posts: [{ uri: ROOT, cid: 'c' }] } })
    const res = await reply({ network: 'bluesky', text: 'Oui', key: KEY, uri: REPLY, root: ROOT })
    expect(res.status).toBe(404)
    expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
    expect(agent.post).not.toHaveBeenCalled()
  })

  it('Bluesky : 429 → ERR_FEED_NETWORK_RATE_LIMITED (jamais une reconnexion)', async () => {
    agent.post.mockRejectedValue(Object.assign(new Error('rate'), { status: 429, headers: { 'retry-after': '60' } }))
    const res = await reply({ network: 'bluesky', text: 'Oui', key: KEY, uri: ROOT, root: ROOT })
    expect(res.status).toBe(429)
    expect(res.data.code).toBe('ERR_FEED_NETWORK_RATE_LIMITED')
  })

  it('Mastodon : le statut résolu sur l’instance de la personne, in_reply_to_id, public, clé d’idempotence', async () => {
    const res = await reply({ network: 'mastodon', text: 'Merci', key: KEY, uri: MASTO_POST, root: MASTO_POST })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({ network: 'mastodon', uri: `${INSTANCE}/users/flora/statuses/900`, url: `${INSTANCE}/@flora/900` })
    const search = mockFetch.mock.calls.find((call) => String(call[0]).startsWith(`${INSTANCE}/api/v2/search`))
    expect(String(search?.[0])).toContain('resolve=true')
    const status = mockFetch.mock.calls.find((call) => call[0] === `${INSTANCE}/api/v1/statuses`)
    expect(JSON.parse(status?.[1].body)).toEqual({ status: 'Merci', visibility: 'public', in_reply_to_id: '777' })
    expect(status?.[1].headers['Idempotency-Key']).toBe(KEY)
    expect(mockAssertSafeHost).toHaveBeenCalledWith('piaille.fr')
  })

  it('Mastodon : réseau non lié → 400 ERR_AUTH_PROVIDER_MISSING', async () => {
    mockGetProviderAccount.mockResolvedValue(null)
    const res = await reply({ network: 'mastodon', text: 'Merci', key: KEY, uri: MASTO_POST, root: MASTO_POST })
    expect(res.data.code).toBe('ERR_AUTH_PROVIDER_MISSING')
  })

  it('Bluesky : une réponse avec une image et sa description (comme Publier)', async () => {
    agent.uploadBlob.mockResolvedValue({ data: { blob: { $type: 'blob', ref: { $link: 'bafy-img' }, mimeType: 'image/jpeg', size: 10 } } })
    const res = await reply({ network: 'bluesky', text: 'Le graphique', key: KEY, uri: ROOT, root: ROOT }, SESSION, [{ alt: 'un graphique' }])
    expect(res.status).toBe(200)
    const sent = agent.post.mock.calls[0][0]
    expect(sent.embed.images[0].alt).toBe('un graphique')
    expect(sent.reply.root.uri).toBe(ROOT)
    expect(mockRecordPublished).toHaveBeenCalledWith('user-1', 'bluesky', MINE, expect.any(String), 1, KEY)
    expect((await reply({ network: 'bluesky', text: 'x', key: KEY, uri: ROOT, root: ROOT }, SESSION, [{ alt: '' }])).data.code).toBe('ERR_SRV_VALIDATION')
  })

  it('un nouvel essai avec la même clé rend la réponse gardée, sans republier', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify({ network: 'bluesky', uri: MINE, url: null }))
    const res = await reply({ network: 'bluesky', text: 'Merci !', key: KEY, uri: ROOT, root: ROOT })
    expect(res.data.uri).toBe(MINE)
    expect(agent.post).not.toHaveBeenCalled()
  })
})
