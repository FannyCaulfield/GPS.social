import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Client du service feed en lecture (`GET /feed`, F6). Entièrement mocké (`TEST_SKIP_DB=1`) :
 * logger et `fetch`. Rien ne parle au service.
 */

const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }
vi.mock('@/lib/log_utils', () => ({ default: log }))

const { feedApiRepository, FeedApiError, FEED_API_TIMEOUT_MS } = await import(
  '@/lib/repositories/content/feed-api-repository'
)

const SECRET = 'secret-de-lecture-a-ne-jamais-journaliser'
const mockFetch = vi.fn()

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => body,
})

async function failure(run: Promise<unknown>) {
  try {
    await run
  } catch (error) {
    return error as InstanceType<typeof FeedApiError>
  }
  throw new Error('une erreur était attendue')
}

const logged = () => JSON.stringify([log.logError.mock.calls, log.logWarning.mock.calls])

beforeEach(() => {
  vi.stubEnv('FEED_API_URL', 'https://feed.example.org/')
  vi.stubEnv('FEED_READ_SECRET', SECRET)
  vi.stubGlobal('fetch', mockFetch)
  mockFetch.mockReset()
  Object.values(log).forEach(fn => fn.mockReset())
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('feedApiRepository.fetchFeed', () => {
  it('appelle /feed avec le Bearer de lecture et les paramètres, sans sub_community', async () => {
    mockFetch.mockResolvedValue(reply(200, []))
    await feedApiRepository.fetchFeed({ limit: 200, viewer: 'user-1', fallback: true })

    const [url, init] = mockFetch.mock.calls[0]
    const called = new URL(url)
    expect(called.origin + called.pathname).toBe('https://feed.example.org/feed')
    // F15 C1 : la lectrice part dans l'en-tête de requête, jamais dans l'URL.
    expect(Object.fromEntries(called.searchParams)).toEqual({ limit: '200', fallback: '1' })
    expect(url).not.toContain('user-1')
    expect(init.method).toBe('GET')
    expect(init.headers.Authorization).toBe(`Bearer ${SECRET}`)
    expect(init.headers['X-Feed-Viewer-Id']).toBe('user-1')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(FEED_API_TIMEOUT_MS).toBe(5000)
  })

  it('communauté 0 envoyée (0 n’est pas « absent »), pas de viewer', async () => {
    mockFetch.mockResolvedValue(reply(200, []))
    await feedApiRepository.fetchFeed({ limit: 200, community: 0 })
    expect(Object.fromEntries(new URL(mockFetch.mock.calls[0][0]).searchParams)).toEqual({ limit: '200', community: '0' })
    expect(mockFetch.mock.calls[0][1].headers).not.toHaveProperty('X-Feed-Viewer-Id')
  })

  it('lit les six en-têtes et rend les posts tels quels (uri et twin compris)', async () => {
    const posts = [{ platform: 'bluesky', uri: 'at://x', twin: { platform: 'mastodon', uri: 'https://m/1', url: 'https://m/1' } }]
    mockFetch.mockResolvedValue(reply(200, posts, {
      'X-Feed-Viewer': 'no_posts',
      'X-Feed-Fallback': 'global',
      'X-Feed-Community': 'ranked',
      'X-Feed-Computed-At': '2026-10-06T11:03:55Z',
      'X-Feed-Window-Posts': '1803',
      'X-Feed-Source': 'snapshot',
    }))

    const result = await feedApiRepository.fetchFeed({ limit: 200 })
    expect(result.posts).toEqual(posts)
    expect(result.headers).toEqual({
      viewer: 'no_posts', fallback: 'global', community: 'ranked',
      computedAt: '2026-10-06T11:03:55Z', windowPosts: '1803', source: 'snapshot',
    })
  })

  it('en-têtes absents → null', async () => {
    mockFetch.mockResolvedValue(reply(200, []))
    const { headers } = await feedApiRepository.fetchFeed({ limit: 200 })
    expect(Object.values(headers).every(value => value === null)).toBe(true)
  })

  it.each([
    ['FEED_API_URL', 'FEED_API_URL'],
    ['FEED_READ_SECRET', 'FEED_READ_SECRET'],
  ])('sans %s : aucun appel, erreur not_configured qui nomme la variable', async (variable, named) => {
    vi.stubEnv(variable, '')
    const error = await failure(feedApiRepository.fetchFeed({ limit: 200 }))
    expect(error).toBeInstanceOf(FeedApiError)
    expect(error.kind).toBe('not_configured')
    expect(error.message).toContain(named)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('503 feed_unavailable → unavailable', async () => {
    mockFetch.mockResolvedValue(reply(503, { detail: 'feed_unavailable' }, { 'X-Feed-Source': 'snapshot' }))
    const error = await failure(feedApiRepository.fetchFeed({ limit: 200 }))
    expect([error.kind, error.status]).toEqual(['unavailable', 503])
  })

  it.each([500, 502, 504, 429])('%i → unavailable', async status => {
    mockFetch.mockResolvedValue(reply(status, {}))
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('unavailable')
  })

  it('délai dépassé et coupure → unavailable', async () => {
    mockFetch.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('unavailable')
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('unavailable')
  })

  it('401 → unauthorized (erreur de configuration), journalisé en erreur', async () => {
    mockFetch.mockResolvedValue(reply(401, { detail: 'invalid bearer token' }))
    const error = await failure(feedApiRepository.fetchFeed({ limit: 200 }))
    expect([error.kind, error.status]).toEqual(['unauthorized', 401])
    expect(log.logError).toHaveBeenCalledTimes(1)
  })

  it('422 → rejected', async () => {
    mockFetch.mockResolvedValue(reply(422, { detail: [] }))
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('rejected')
  })

  it('corps qui n’est pas un tableau, ou illisible → unavailable', async () => {
    mockFetch.mockResolvedValueOnce(reply(200, { detail: 'oups' }))
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('unavailable')
    mockFetch.mockResolvedValueOnce({ ...reply(200, null), json: async () => { throw new SyntaxError('Unexpected token') } })
    expect((await failure(feedApiRepository.fetchFeed({ limit: 200 }))).kind).toBe('unavailable')
  })

  it('le secret n’apparaît dans aucun journal ni aucun message d’erreur', async () => {
    const leaky = Object.assign(new Error(`connect failed, headers: Bearer ${SECRET}`), { name: 'TypeError' })
    const errors = [
      await (mockFetch.mockRejectedValueOnce(leaky), failure(feedApiRepository.fetchFeed({ limit: 200, viewer: 'user-1' }))),
      await (mockFetch.mockResolvedValueOnce(reply(401, {})), failure(feedApiRepository.fetchFeed({ limit: 200 }))),
      await (mockFetch.mockResolvedValueOnce(reply(503, {})), failure(feedApiRepository.fetchFeed({ limit: 200 }))),
    ]
    expect(logged()).not.toContain(SECRET)
    for (const error of errors) expect(error.message).not.toContain(SECRET)
    expect(log.logError.mock.calls.length + log.logWarning.mock.calls.length).toBe(3)
  })
})

describe('feedApiRepository.fetchAuthorPost (F8-b)', () => {
  const OWNER = '00000000-0000-4000-8000-0000000000aa'

  it('GET /feed/author?owner=…, avec le Bearer de lecture ; rend le post tel quel', async () => {
    mockFetch.mockResolvedValue(reply(200, { post: { platform: 'bluesky', uri: 'at://x' } }))
    const post = await feedApiRepository.fetchAuthorPost(OWNER)
    expect(post).toEqual({ platform: 'bluesky', uri: 'at://x' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe(`https://feed.example.org/feed/author?owner=${OWNER}`)
    expect(init.headers.Authorization).toBe(`Bearer ${SECRET}`)
  })

  it('{ post: null } : null', async () => {
    mockFetch.mockResolvedValue(reply(200, { post: null }))
    expect(await feedApiRepository.fetchAuthorPost(OWNER)).toBeNull()
  })

  it('404 (service pas encore déployé) : null et un avertissement, pas une erreur', async () => {
    mockFetch.mockResolvedValue(reply(404, { detail: 'Not Found' }))
    expect(await feedApiRepository.fetchAuthorPost(OWNER)).toBeNull()
    expect(log.logError).not.toHaveBeenCalled()
    expect(log.logWarning).toHaveBeenCalledTimes(1)
  })

  it('5xx, coupure, corps qui n’est pas un objet : unavailable ; 401 : unauthorized ; 422 : rejected', async () => {
    mockFetch.mockResolvedValueOnce(reply(503, {}))
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('unavailable')
    mockFetch.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'TimeoutError' }))
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('unavailable')
    mockFetch.mockResolvedValueOnce(reply(200, []))
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('unavailable')
    mockFetch.mockResolvedValueOnce(reply(401, {}))
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('unauthorized')
    mockFetch.mockResolvedValueOnce(reply(422, {}))
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('rejected')
  })

  it('sans configuration : aucun appel ; le secret n’est jamais journalisé', async () => {
    mockFetch.mockResolvedValue(reply(500, {}))
    await failure(feedApiRepository.fetchAuthorPost(OWNER))
    expect(logged()).not.toContain(SECRET)
    vi.stubEnv('FEED_READ_SECRET', '')
    mockFetch.mockClear()
    expect((await failure(feedApiRepository.fetchAuthorPost(OWNER))).kind).toBe('not_configured')
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
