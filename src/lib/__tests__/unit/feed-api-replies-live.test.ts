import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le client du service feed demande les réponses lues en direct (`live=1`, 27/11/2026) ; un service
 * d'avant, qui refuse ce paramètre (422), est relu sans lui.
 */
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const POST = 'at://did:plc:author000000000000000000/app.bsky.feed.post/3lroot'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('feedApiRepository.fetchReplies — lecture en direct', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.resetModules()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('FEED_API_URL', 'https://feed.test')
    vi.stubEnv('FEED_READ_SECRET', 'secret')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('demande live=1, la personne dans l’en-tête', async () => {
    fetchMock.mockResolvedValue(json(200, { threads: [], replies: [] }))
    const { feedApiRepository } = await import('@/lib/repositories/content/feed-api-repository')
    await feedApiRepository.fetchReplies([POST, 'https://mastodon.social/@a/1'], 'user-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.searchParams.getAll('uri')).toEqual([POST, 'https://mastodon.social/@a/1'])
    expect(url.searchParams.get('live')).toBe('1')
    expect(fetchMock.mock.calls[0][1].headers['X-Feed-Viewer-Id']).toBe('user-1')
  })

  it('un service d’avant (422 sur live) : relu sans live', async () => {
    fetchMock.mockResolvedValueOnce(json(422, { detail: [] })).mockResolvedValueOnce(json(200, { threads: [], replies: [] }))
    const { feedApiRepository } = await import('@/lib/repositories/content/feed-api-repository')
    expect(await feedApiRepository.fetchReplies([POST], 'user-1')).toEqual({ threads: [], replies: [] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.has('live')).toBe(false)
  })
})
