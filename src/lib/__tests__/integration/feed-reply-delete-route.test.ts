import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { BLUESKY_REQUESTED_SCOPE, blueskyScopeAllowsPostDelete } from '@/lib/auth/bluesky-scopes'
import { MASTODON_APP_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * POST /api/contents/reply/delete — supprimer une de ses réponses (27/11/2026). Route et service
 * réels ; middleware, repositories, client OAuth Bluesky, agent atproto, service feed, logger et
 * `fetch` mockés (`TEST_SKIP_DB=1`). Rien n'est supprimé pour de vrai.
 */

const mockGetProviderAccount = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockRestore = vi.fn()
const mockStoredSession = vi.fn()
const mockAssertSafeHost = vi.fn()
const mockRefresh = vi.fn()
const mockFetch = vi.fn()
const deleteRecord = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({ pgAccountRepository: { getProviderAccount: mockGetProviderAccount } }))
vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({ pgSocialAccountRepository: { getSocialAccountsByUserId: mockGetSocialAccounts } }))
vi.mock('@/lib/repositories/instances/pg-fediverse-instance-repository', () => ({ pgFediverseInstanceRepository: { getInstance: vi.fn() } }))
vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({ pgConsentRepository: { getFeedConsentState: vi.fn() } }))
vi.mock('@/lib/repositories/network/pg-feed-published-posts-repository', () => ({ pgFeedPublishedPostsRepository: { record: vi.fn() } }))
vi.mock('@/lib/repositories/content/feed-api-repository', () => ({ feedApiRepository: { refreshReplies: mockRefresh } }))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(), set: vi.fn() } }))
vi.mock('@/lib/services/rateLimitService', () => ({ checkRateLimit: vi.fn(), consumeRateLimit: vi.fn() }))
vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: async () => ({ restore: mockRestore }),
  getStoredBlueskySession: mockStoredSession,
}))
vi.mock('@atproto/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@atproto/api')>()),
  Agent: class {
    com = { atproto: { repo: { deleteRecord } } }
  },
}))
vi.mock('@/lib/validation/mastodon-host', () => ({
  MastodonHostError: class MastodonHostError extends Error {},
  assertSafeMastodonHost: mockAssertSafeHost,
}))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() } }))

const SESSION = { user: { id: 'user-1' } }
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const ROOT = 'at://did:plc:author000000000000000000/app.bsky.feed.post/3lroot'
const MINE = `at://${DID}/app.bsky.feed.post/3lmine`
const OTHERS = 'at://did:plc:someone00000000000000000/app.bsky.feed.post/3lreply'
const INSTANCE = 'https://piaille.fr'
const MASTO_ROOT = 'https://mastodon.social/@author/111'
const MASTO_MINE = 'https://piaille.fr/users/flora/statuses/900'

async function remove(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/reply/delete/route')
  const response = await (POST as any)({ nextUrl: { searchParams: new URLSearchParams() } }, body, session)
  return { status: response.status ?? 200, data: response.data }
}

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body })

describe('supprimer une de ses réponses — route (27/11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)
    mockGetProviderAccount.mockImplementation(async (provider: string) =>
      provider === 'bluesky' ? { provider_account_id: DID, access_token: 'unused', scope: BLUESKY_REQUESTED_SCOPE } : { provider_account_id: '42', access_token: 'masto-token', scope: MASTODON_APP_SCOPES },
    )
    mockGetSocialAccounts.mockResolvedValue([{ provider: 'mastodon', instance: INSTANCE }])
    mockStoredSession.mockResolvedValue({ tokenSet: { scope: BLUESKY_REQUESTED_SCOPE } })
    mockRestore.mockResolvedValue({ did: DID })
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
    mockRefresh.mockResolvedValue(undefined)
    deleteRecord.mockResolvedValue({ success: true })
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith(`${INSTANCE}/api/v2/search`)) return json(200, { statuses: [{ id: '900', url: MASTO_MINE, uri: MASTO_MINE }] })
      if (url === `${INSTANCE}/api/v1/statuses/900` && init?.method === 'DELETE') return json(200, {})
      throw new Error(`appel inattendu : ${url}`)
    })
  })

  it('une limite de requêtes explicite', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/reply/delete']).toMatchObject({ maxRequests: 40, identifier: 'userId' })
  })

  it('le droit Bluesky : demandé à la connexion ; une session d’avant ne l’a pas', () => {
    expect(BLUESKY_REQUESTED_SCOPE).toContain('repo:app.bsky.feed.post?action=create&action=delete')
    expect(blueskyScopeAllowsPostDelete(BLUESKY_REQUESTED_SCOPE)).toBe(true)
    expect(blueskyScopeAllowsPostDelete('atproto transition:generic')).toBe(true)
    expect(blueskyScopeAllowsPostDelete('atproto repo:app.bsky.feed.post?action=create')).toBe(false)
    expect(blueskyScopeAllowsPostDelete('atproto repo:app.bsky.feed.post')).toBe(true)
    expect(blueskyScopeAllowsPostDelete(null)).toBeNull()
  })

  it('Bluesky : sa réponse supprimée de son dépôt, puis le fil à relire demandé au service', async () => {
    const res = await remove({ network: 'bluesky', uri: MINE, root: ROOT })
    expect(res).toEqual({ status: 200, data: { network: 'bluesky', uri: MINE, deleted: true } })
    expect(deleteRecord).toHaveBeenCalledWith({ repo: DID, collection: 'app.bsky.feed.post', rkey: '3lmine' })
    expect(mockRefresh).toHaveBeenCalledWith([ROOT])
  })

  it('Bluesky : la réponse d’un autre → 404, rien n’est supprimé', async () => {
    const res = await remove({ network: 'bluesky', uri: OTHERS, root: ROOT })
    expect(res.status).toBe(404)
    expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
    expect(deleteRecord).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('Bluesky : une session d’avant le droit → 403 ERR_FEED_SCOPE_MISSING, se reconnecter le donne', async () => {
    mockStoredSession.mockResolvedValue({ tokenSet: { scope: 'atproto repo:app.bsky.feed.post?action=create' } })
    const res = await remove({ network: 'bluesky', uri: MINE, root: ROOT })
    expect(res.status).toBe(403)
    expect(res.data.code).toBe('ERR_FEED_SCOPE_MISSING')
    expect(JSON.stringify(res.data)).toContain('canReconnect')
    expect(deleteRecord).not.toHaveBeenCalled()
  })

  it('Bluesky : le PDS refuse (403) → droit manquant', async () => {
    deleteRecord.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }))
    expect((await remove({ network: 'bluesky', uri: MINE, root: ROOT })).data.code).toBe('ERR_FEED_SCOPE_MISSING')
  })

  it('Mastodon : l’identifiant lu dans l’adresse de sa réponse, DELETE avec son jeton, sans recherche', async () => {
    const res = await remove({ network: 'mastodon', uri: MASTO_MINE, root: MASTO_ROOT })
    expect(mockFetch.mock.calls.some((c) => String(c[0]).includes('/api/v2/search'))).toBe(false)
    expect(res.data).toEqual({ network: 'mastodon', uri: MASTO_MINE, deleted: true })
    const call = mockFetch.mock.calls.find((c) => c[1]?.method === 'DELETE')!
    expect(call[0]).toBe(`${INSTANCE}/api/v1/statuses/900`)
    expect(call[1].headers.Authorization).toBe('Bearer masto-token')
    expect(mockRefresh).toHaveBeenCalledWith([MASTO_ROOT])
  })

  it('Mastodon : l’instance refuse le statut d’un autre (404 au DELETE) → 404', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith(`${INSTANCE}/api/v2/search`)) return json(200, { statuses: [{ id: '900', url: MASTO_MINE, uri: MASTO_MINE }] })
      if (init?.method === 'DELETE') return json(404, { error: 'Record not found' })
      throw new Error(`appel inattendu : ${url}`)
    })
    expect((await remove({ network: 'mastodon', uri: MASTO_MINE, root: MASTO_ROOT })).status).toBe(404)
  })

  it('Mastodon : un statut que la recherche ne trouve pas n’est jamais compté comme supprimé', async () => {
    // Une adresse de son instance dont l'identifiant ne se lit pas : la recherche, qui ne rend rien.
    const unknown = 'https://piaille.fr/objects/abc-def'
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith(`${INSTANCE}/api/v2/search`)) return json(200, { statuses: [] })
      if (init?.method === 'DELETE') throw new Error('rien à supprimer')
      throw new Error(`appel inattendu : ${url}`)
    })
    const res = await remove({ network: 'mastodon', uri: unknown, root: MASTO_ROOT })
    expect(res.status).toBe(404)
    expect(res.data.code).toBe('ERR_FEED_POST_NOT_FOUND')
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('Mastodon : les formes d’adresse de sa réponse (web et ActivityPub)', async () => {
    const { mastodonLocalStatusId } = await import('@/lib/services/feedComposeService')
    expect(mastodonLocalStatusId('https://piaille.fr/@flora/900', 'piaille.fr')).toBe('900')
    expect(mastodonLocalStatusId('https://Piaille.fr/users/flora/statuses/900', 'piaille.fr')).toBe('900')
    expect(mastodonLocalStatusId('https://mastodon.social/@flora/900', 'piaille.fr')).toBeNull()
    expect(mastodonLocalStatusId('https://piaille.fr/@flora', 'piaille.fr')).toBeNull()
  })

  it('corps invalide → 400 ; sans session → 401', async () => {
    expect((await remove({ network: 'bluesky', uri: 'pas-une-uri', root: ROOT })).status).toBe(400)
    expect((await remove({ network: 'youtube', uri: MINE, root: ROOT })).status).toBe(400)
    expect((await remove({ network: 'bluesky', uri: MINE, root: ROOT }, null)).status).toBe(401)
  })
})
