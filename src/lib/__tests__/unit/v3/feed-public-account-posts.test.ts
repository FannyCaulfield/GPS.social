import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `GET /feed/author/posts?public_account=` (28/12) : les posts d'une personne morale non inscrite. Un
 * service pas encore à jour (422, 404) n'est pas une panne. Et la garde de la fiche : la requête en base.
 */
const queryNetwork = vi.fn()
vi.mock('@/lib/database', () => ({ queryNetwork: (...args: unknown[]) => queryNetwork(...args) }))
vi.mock('@/lib/feedCallStats', () => ({ recordFeedCall: vi.fn(), outcomeOfError: () => 'unreachable' }))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn() } }))

const ORG = 'cbeb1aef-8b0a-4866-95d6-e0724f52675c'
const fetchMock = vi.fn()
const repository = async () => (await import('@/lib/repositories/content/feed-api-repository')).feedApiRepository
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })

describe('fetchPublicAccountPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('FEED_API_URL', 'https://feed.example/')
    vi.stubEnv('FEED_READ_SECRET', 'secret')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('demande la personne morale, sans `owner`', async () => {
    fetchMock.mockResolvedValue(reply(200, { posts: [{ uri: 'a' }] }))
    expect(await (await repository()).fetchPublicAccountPosts(ORG, 1)).toEqual([{ uri: 'a' }])
    expect(fetchMock.mock.calls[0][0]).toBe(`https://feed.example/feed/author/posts?public_account=${ORG}&limit=1`)
  })

  it('service pas à jour (422, 404) : aucun post, pas une erreur', async () => {
    for (const status of [422, 404]) {
      fetchMock.mockResolvedValueOnce(reply(status, { detail: [] }))
      expect(await (await repository()).fetchPublicAccountPosts(ORG, 1)).toEqual([])
    }
  })

  it('panne, ou corps illisible : `unavailable`', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect((await repository()).fetchPublicAccountPosts(ORG, 1)).rejects.toMatchObject({ kind: 'unavailable' })
    fetchMock.mockResolvedValueOnce(reply(503, {}))
    await expect((await repository()).fetchPublicAccountPosts(ORG, 1)).rejects.toMatchObject({ kind: 'unavailable' })
    fetchMock.mockResolvedValueOnce(reply(200, []))
    await expect((await repository()).fetchPublicAccountPosts(ORG, 1)).rejects.toMatchObject({ kind: 'unavailable' })
  })
})

describe('getUnregisteredPublicAccount : un « non » reste un « non »', () => {
  const read = async (key: string) =>
    (await import('@/lib/repositories/network/pg-feed-author-repository')).pgFeedAuthorRepository.getUnregisteredPublicAccount(key)

  it('l’identité ou l’id X de la clé ; une autre clé : rien n’est lu', async () => {
    queryNetwork.mockResolvedValue({ rows: [{ id: ORG }] })
    expect(await read('x:492648852')).toBe(ORG)
    expect(queryNetwork.mock.calls[0][1]).toEqual([null, '492648852'])
    await read('i:00000000-0000-4000-8000-000000000001')
    expect(queryNetwork.mock.calls[1][1]).toEqual(['00000000-0000-4000-8000-000000000001', null])
    queryNetwork.mockClear()
    expect(await read('b:did:plc:abc')).toBeNull()
    expect(queryNetwork).not.toHaveBeenCalled()
  })

  it('la requête écarte un membre, un compte lié, un compte modéré et une fiche retirée du feed', async () => {
    queryNetwork.mockResolvedValue({ rows: [] })
    expect(await read('x:1')).toBeNull()
    const sql = String(queryNetwork.mock.calls[0][0]).replace(/\s+/g, ' ')
    expect(sql).toContain('WHERE a.feed_optout_at IS NULL')
    expect(sql).toContain('WHERE i.app_user_id IS NOT NULL')
    expect(sql).toContain('p.auth_social_account_id IS NOT NULL OR p.moderation_blocked_at IS NOT NULL')
    expect(sql).toContain('"next-auth".social_accounts')
  })
})
