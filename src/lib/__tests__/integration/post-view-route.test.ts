import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { encodePostId } from '@/lib/v3/postView'

/**
 * GET /api/contents/post-view — la fiche d'un post (27/11). Route et service réels ; middleware,
 * état de la personne (`withViewerStates`), garde d'adresses, logger et `fetch` mockés.
 */
const mockFetch = vi.fn()
const mockStates = vi.fn()
const mockAssertSafeHost = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => async (request: any, data: any, session: any) => handler(request, data, session),
}))
vi.mock('@/lib/services/feedService', () => ({ withViewerStates: (userId: string, posts: unknown[]) => mockStates(userId, posts) }))
vi.mock('@/lib/services/feedActionService', () => ({
  networkUnavailable: (network: string) => Object.assign(new Error('unavailable'), { name: 'ApiError', status: 502, code: 'ERR_FEED_NETWORK_UNAVAILABLE', contexte: { network } }),
}))
vi.mock('@/lib/validation/mastodon-host', () => ({ assertSafeMastodonHost: mockAssertSafeHost }))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() } }))

const SESSION = { user: { id: 'user-1' } }
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const AT = `at://${DID}/app.bsky.feed.post/3lpost`
const MASTO = 'https://piaille.fr/users/flora/statuses/113000000000000042'

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) })

async function view(id: string, session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/post-view/route')
  const response = await (GET as any)({ nextUrl: { searchParams: new URLSearchParams({ id }) } }, {}, session)
  return { status: response.status ?? 200, data: response.data }
}

describe('la fiche d’un post — route (27/11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)
    mockStates.mockImplementation(async (_user: string, posts: any[]) => posts.map((post) => ({ ...post, actions: { liked: true, reposted: false }, bookmarked: true })))
    mockAssertSafeHost.mockImplementation(async (host: string) => host)
  })

  it('une limite de requêtes explicite', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/post-view']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
  })

  it('Bluesky, par l’adresse bsky.app : le pseudo résolu, le post relu sans jeton, l’état de la personne posé', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)?.Authorization).toBeUndefined()
      if (url.includes('resolveHandle')) return json(200, { did: DID })
      if (url.includes('getPosts')) return json(200, { posts: [{ uri: AT, author: { handle: 'ldh.bsky.social' }, record: { text: 'Bonjour', createdAt: '2026-11-27T09:00:00Z' } }] })
      throw new Error(`appel inattendu : ${url}`)
    })
    const res = await view(encodePostId('https://bsky.app/profile/ldh.bsky.social/post/3lpost'))
    expect(res.data).toMatchObject({ network: 'bluesky', unavailable: null, post: { uri: AT, text: 'Bonjour', actions: { liked: true }, bookmarked: true } })
    expect(mockStates).toHaveBeenCalledWith('user-1', [expect.objectContaining({ uri: AT })])
  })

  it('Bluesky : l’AppView répond sans le post → supprimé', async () => {
    mockFetch.mockResolvedValue(json(200, { posts: [] }))
    expect((await view(encodePostId(AT))).data).toMatchObject({ post: null, unavailable: 'removed', network: 'bluesky' })
  })

  it('Mastodon : 404 → supprimé ; 401 → pas montré ici ; un statut sensible → pas montré ici', async () => {
    mockFetch.mockResolvedValueOnce(json(404, {}))
    expect((await view(encodePostId(MASTO))).data).toMatchObject({ post: null, unavailable: 'removed', url: MASTO })
    mockFetch.mockResolvedValueOnce(json(401, {}))
    expect((await view(encodePostId(MASTO))).data).toMatchObject({ unavailable: 'restricted' })
    mockFetch.mockResolvedValueOnce(json(200, { uri: MASTO, visibility: 'public', sensitive: true, content: '<p>x</p>' }))
    expect((await view(encodePostId(MASTO))).data).toMatchObject({ unavailable: 'restricted' })
    expect(mockAssertSafeHost).toHaveBeenCalledWith('piaille.fr')
  })

  it('identifiant illisible ou pas un post → 400 ; sans session → 401', async () => {
    expect((await view('pas=valide')).status).toBe(400)
    expect((await view(encodePostId('https://www.youtube.com/watch?v=abcdefghijk'))).status).toBe(400)
    expect((await view(encodePostId(AT), null)).status).toBe(401)
  })
})
