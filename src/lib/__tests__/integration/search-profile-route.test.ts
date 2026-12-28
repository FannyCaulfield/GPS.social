import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/search/profile (Recherche v3, S8) : la carte d'une personne, la seule lecture de la
 * recherche qui rend ses comptes. Route, service et quota réels ; middleware, repository, Redis et
 * logger mockés (`TEST_SKIP_DB=1`). La liste `card` de network.search_accounts_page (069) est
 * testée sur vraie base dans pg-search-accounts.test.ts.
 */
const mockCard = vi.fn()
const mockGetOwner = vi.fn()
const mockFetchAuthorPost = vi.fn()
const mockPublicAccount = vi.fn()
const mockFetchPublicPosts = vi.fn()
const mockRedisIncr = vi.fn()
const mockRedisExpire = vi.fn()
const mockLogError = vi.fn()
const mockLogWarning = vi.fn()
const mockChannels = vi.fn()
const mockLinkedin = vi.fn()
const mockMemberYoutube = vi.fn()
/** L'état ♡ ↻ et signet de la personne (27/11) : sans réponse, le post tel quel. */
const mockWithViewerStates = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({
  pgSearchRepository: { searchAccountCard: mockCard },
}))
vi.mock('@/lib/repositories/network/pg-feed-author-repository', () => ({
  pgFeedAuthorRepository: { getConsentingOwner: mockGetOwner, getUnregisteredPublicAccount: mockPublicAccount },
}))
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({
  pgVideoAuthorRepository: { findChannelsByTwitterIds: mockChannels },
}))
vi.mock('@/lib/repositories/network/pg-member-youtube-repository', () => ({
  pgMemberYoutubeRepository: { findByIdentities: mockMemberYoutube },
}))
vi.mock('@/lib/repositories/network/pg-member-linkedin-repository', () => ({
  pgMemberLinkedinRepository: { findByIdentities: mockLinkedin },
}))
vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({ pgMyNetworkRepository: {} }))
vi.mock('@/lib/repositories/content/feed-api-repository', () => ({
  feedApiRepository: { fetchAuthorPost: mockFetchAuthorPost, fetchPublicAccountPosts: mockFetchPublicPosts },
  FeedApiError: class FeedApiError extends Error {},
}))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(), set: vi.fn(), incr: mockRedisIncr, expire: mockRedisExpire } }))
vi.mock('@/lib/services/feedService', () => ({
  withViewerStates: async (userId: string, posts: unknown[]) => (await mockWithViewerStates(userId, posts)) ?? posts,
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const KEY = `i:${IDENTITY}`

const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function profile(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/search/profile/route')
  return (GET as any)(request(params), {}, session)
}

const row = (over: Record<string, unknown> = {}) => ({
  person_key: KEY, identity_id: IDENTITY, name: 'Martin', avatar_url: 'https://cdn.bsky.app/img/avatar/plain/did:plc:m/cid@jpeg',
  community: 3, relation: 'follows_you',
  accounts: [
    { network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, followedViaGps: false },
    { network: 'mastodon', accountId: '1', handle: 'martin@piaille.fr', instance: 'piaille.fr', followedViaGps: false },
  ],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, status: 'available' }] },
  handle: 'martin@piaille.fr', handle_network: 'mastodon', level: 'graph', common_relations: 2, sort_key: null, handle_avatar_url: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockCard.mockResolvedValue(row())
  mockGetOwner.mockResolvedValue(null)
  mockPublicAccount.mockResolvedValue(null)
  mockRedisIncr.mockResolvedValue(1)
  mockRedisExpire.mockResolvedValue(true)
  mockChannels.mockResolvedValue([])
  mockLinkedin.mockResolvedValue([])
  mockMemberYoutube.mockResolvedValue([])
})

describe('GET /api/search/profile', () => {
  it('401 sans session, sans toucher la base ni le quota', async () => {
    const res = await profile({ id: KEY }, { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockCard).not.toHaveBeenCalled()
    expect(mockRedisIncr).not.toHaveBeenCalled()
  })

  it('400 : clé absente ou mal formée, paramètre inconnu — sans compter dans le quota', async () => {
    for (const params of [
      {},
      { id: '' },
      { id: IDENTITY },
      { id: 'i:abc' },
      { id: `b:${IDENTITY}` },
      { id: 'x:abc' },
      { id: 'x:9223372036854775808' },
      { id: 'x:12345678901234567890' },
      { id: `${KEY}' OR 1=1` },
      { id: KEY, list: 'all' },
      { id: KEY, user: 'user-2' },
    ] as Record<string, string>[]) {
      const res = await profile(params)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockCard).not.toHaveBeenCalled()
    expect(mockRedisIncr).not.toHaveBeenCalled()
  })

  it('200 : la carte complète — comptes, cibles de suivi, « Communs » — pour la personne de la session', async () => {
    const res = await profile({ id: KEY })
    expect(res.status).toBeUndefined()
    expect(mockCard).toHaveBeenCalledWith('user-1', KEY)
    expect(res.data).toEqual({
      profile: {
        id: KEY, identityId: IDENTITY, name: 'Martin', avatarUrl: row().avatar_url, community: 3, relation: 'follows_you',
        accounts: row().accounts, follow: row().follow, becameFollowableAt: null, commonRelations: 2,
        handle: 'martin@piaille.fr', handleNetwork: 'mastodon', level: 'graph',
      },
      lastPost: null,
    })
  })

  describe('le dernier post, rendu avec la carte (sous son quota)', () => {
    const OWNER = '00000000-0000-4000-8000-0000000000aa'
    const URI = 'https://piaille.fr/@martin/117399327480783860'
    const servicePost = {
      platform: 'mastodon', uri: URI, url: URI, handle: 'martin@piaille.fr', text: '<p>Un &amp; deux</p>',
      created_at: '2026-10-01T10:00:00+00:00', likes: 3, reposts: 1, replies: 0, score: 1,
    }

    it('une personne qui partage ses posts : son post, texte nettoyé, sans la personne', async () => {
      mockGetOwner.mockResolvedValue(OWNER)
      mockFetchAuthorPost.mockResolvedValue(servicePost)
      const res = await profile({ id: KEY })
      expect(mockGetOwner).toHaveBeenCalledWith(IDENTITY)
      expect(mockFetchAuthorPost).toHaveBeenCalledWith(OWNER)
      expect(res.data.lastPost).toMatchObject({ platform: 'mastodon', uri: URI, text: 'Un & deux', actions: { liked: false, reposted: false } })
      expect(JSON.stringify(res.data)).not.toContain(OWNER)
    })

    it('l’état ♡ ↻ et signet de la personne posé sur le post (27/11 : les boutons de la carte de profil sont ceux du feed)', async () => {
      mockGetOwner.mockResolvedValue(OWNER)
      mockFetchAuthorPost.mockResolvedValue(servicePost)
      mockWithViewerStates.mockImplementationOnce(async (_user: string, posts: any[]) => posts.map((post) => ({ ...post, actions: { liked: false, reposted: true }, bookmarked: true })))
      const res = await profile({ id: KEY })
      expect(res.data.lastPost).toMatchObject({ uri: URI, actions: { liked: false, reposted: true }, bookmarked: true })
    })

    it('elle ne les partage pas : null, sans appeler le service', async () => {
      const res = await profile({ id: KEY })
      expect(res.data.lastPost).toBeNull()
      expect(mockFetchAuthorPost).not.toHaveBeenCalled()
    })

    it('service feed en panne : la carte part sans post, pas une erreur', async () => {
      mockGetOwner.mockResolvedValue(OWNER)
      mockFetchAuthorPost.mockRejectedValue(new Error('down'))
      const res = await profile({ id: KEY })
      expect(res.status).toBeUndefined()
      expect(res.data.profile).not.toBeNull()
      expect(res.data.lastPost).toBeNull()
    })

    it('pas de carte : rien n’est cherché', async () => {
      mockCard.mockResolvedValueOnce(null)
      await profile({ id: KEY })
      expect(mockGetOwner).not.toHaveBeenCalled()
      expect(mockPublicAccount).not.toHaveBeenCalled()
    })

    describe('une personne morale non inscrite (28/12)', () => {
      const ORG = 'cbeb1aef-8b0a-4866-95d6-e0724f52675c'
      const orgRow = () => row({ person_key: 'x:-123', identity_id: null, level: 'legal', follow: { identityId: null, nodeId: '-123', targets: [] } })

      it('le dernier post de sa fiche, sous le quota de la carte', async () => {
        mockCard.mockResolvedValue(orgRow())
        mockPublicAccount.mockResolvedValue(ORG)
        mockFetchPublicPosts.mockResolvedValue([{ ...servicePost, public_account_id: ORG }])
        const res = await profile({ id: 'x:-123' })
        expect(mockRedisIncr).toHaveBeenCalledTimes(1)
        expect(mockGetOwner).not.toHaveBeenCalled()
        expect(mockPublicAccount).toHaveBeenCalledWith('x:-123')
        expect(mockFetchPublicPosts).toHaveBeenCalledWith(ORG, 1)
        expect(res.data.lastPost).toMatchObject({ uri: URI, text: 'Un & deux' })
        expect(JSON.stringify(res.data)).not.toContain(ORG)
      })

      it('service injoignable, ou fiche illisible : la carte part sans post, pas une erreur', async () => {
        mockCard.mockResolvedValue(orgRow())
        mockPublicAccount.mockResolvedValueOnce(ORG)
        mockFetchPublicPosts.mockRejectedValueOnce(new Error('down'))
        mockPublicAccount.mockRejectedValueOnce(new Error('timeout'))
        for (let i = 0; i < 2; i += 1) {
          const res = await profile({ id: 'x:-123' })
          expect(res.status).toBeUndefined()
          expect(res.data.profile).not.toBeNull()
          expect(res.data.lastPost).toBeNull()
        }
      })
    })
  })

  it('personne morale sans identité : sa clé `x:`, rien à suivre', async () => {
    mockCard.mockResolvedValue(row({ person_key: 'x:-123', identity_id: null, level: 'legal', follow: { identityId: null, nodeId: '-123', targets: [] }, common_relations: 7 }))
    const res = await profile({ id: 'x:-123' })
    expect(mockCard).toHaveBeenCalledWith('user-1', 'x:-123')
    expect(res.data.profile).toMatchObject({ id: 'x:-123', identityId: null, follow: null, commonRelations: null })
  })

  it('personne morale : sa chaîne YouTube ajoutée à ses comptes ; une autre personne : rien n’est lu', async () => {
    const x = { network: 'twitter', accountId: '1994321', handle: 'FRANCE24', instance: null, followedViaGps: false }
    mockCard.mockResolvedValue(row({ person_key: 'x:1994321', identity_id: null, level: 'legal', accounts: [x], follow: null }))
    mockChannels.mockResolvedValue([{ channel_id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', title: 'FRANCE 24' }])
    const res = await profile({ id: 'x:1994321' })
    expect(mockChannels).toHaveBeenCalledWith(['1994321'])
    expect(res.data.profile.accounts).toEqual([
      x,
      { network: 'youtube', accountId: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', handle: 'FRANCE 24', instance: null, followedViaGps: false },
    ])

    mockChannels.mockClear()
    mockCard.mockResolvedValue(row())
    await profile({ id: KEY })
    expect(mockChannels).not.toHaveBeenCalled()
  })

  it('personne morale : la description de sa chaîne (113) portée par son compte YouTube, nettoyée ; vide → absente', async () => {
    const x = { network: 'twitter', accountId: '1994321', handle: 'FRANCE24', instance: null, followedViaGps: false }
    mockCard.mockResolvedValue(row({ person_key: 'x:1994321', identity_id: null, level: 'legal', accounts: [x], follow: null }))
    mockChannels.mockResolvedValue([{ channel_id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', title: 'FRANCE 24', description: '  Info en continu.\r\n\r\n\r\nhttps://www.france24.com  ' }])
    let res = await profile({ id: 'x:1994321' })
    expect(res.data.profile.accounts[1]).toEqual({
      network: 'youtube', accountId: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', handle: 'FRANCE 24', instance: null, followedViaGps: false,
      description: 'Info en continu.\n\nhttps://www.france24.com',
    })

    mockChannels.mockResolvedValue([{ channel_id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', title: 'FRANCE 24', description: ' \n ' }])
    res = await profile({ id: 'x:1994321' })
    expect(res.data.profile.accounts[1]).not.toHaveProperty('description')
  })

  it('chaînes illisibles : la carte part avec ses autres comptes, avertissement au journal', async () => {
    mockCard.mockResolvedValue(row({ person_key: 'x:1994321', identity_id: null, level: 'legal', follow: null }))
    mockChannels.mockRejectedValue(new Error('permission denied'))
    const res = await profile({ id: 'x:1994321' })
    expect(res.status ?? 200).toBe(200)
    expect(res.data.profile.accounts).toHaveLength(2)
    expect(mockLogWarning).toHaveBeenCalled()
  })

  it('101 : un membre — son LinkedIn ajouté à ses comptes ; une personne morale sans identité : rien n’est lu', async () => {
    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'Martin Dupont', profile_slug: 'martin-dupont' }])
    const res = await profile({ id: KEY })
    expect(mockLinkedin).toHaveBeenCalledWith([IDENTITY])
    expect(res.data.profile.accounts).toEqual([
      ...row().accounts,
      { network: 'linkedin', accountId: 'martin-dupont', handle: 'Martin Dupont', instance: null, followedViaGps: false },
    ])

    mockLinkedin.mockClear()
    mockCard.mockResolvedValue(row({ person_key: 'x:1994321', identity_id: null, level: 'legal', follow: null }))
    await profile({ id: 'x:1994321' })
    expect(mockLinkedin).not.toHaveBeenCalled()
  })

  it('101 : un nom en forme d’e-mail n’est jamais rendu ; LinkedIn illisible → la carte part sans lui', async () => {
    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'martin@example.org', profile_slug: 'martin-dupont' }])
    let res = await profile({ id: KEY })
    expect(res.data.profile.accounts).toEqual(row().accounts)
    expect(JSON.stringify(res.data)).not.toContain('example.org')

    mockLinkedin.mockRejectedValue(new Error('permission denied'))
    res = await profile({ id: KEY })
    expect(res.status ?? 200).toBe(200)
    expect(res.data.profile.accounts).toEqual(row().accounts)
    expect(mockLogWarning).toHaveBeenCalled()
  })

  it('03/11 : un membre — sa chaîne YouTube (avec des vidéos) avant son LinkedIn ; jamais l’e-mail', async () => {
    mockMemberYoutube.mockResolvedValue([{ identity_id: IDENTITY, channel_id: 'UCcvIHgbfm5QDjdvGgE6Tjcw', custom_url: '@florafougeard1408', title: 'Flora', video_count: '3' }])
    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'Martin Dupont', profile_slug: null }])
    const res = await profile({ id: KEY })
    expect(mockMemberYoutube).toHaveBeenCalledWith([IDENTITY])
    expect(res.data.profile.accounts.map((a: any) => a.network)).toEqual(['bluesky', 'mastodon', 'youtube', 'linkedin'])
    expect(res.data.profile.accounts[2]).toEqual({ network: 'youtube', accountId: 'UCcvIHgbfm5QDjdvGgE6Tjcw', handle: '@florafougeard1408', instance: null, followedViaGps: false })
    expect(JSON.stringify(res.data)).not.toMatch(/@gmail|@example/)
  })

  it('04/11 : un id X récent à 19 chiffres (personne morale) a sa carte, pas un 400', async () => {
    const key = 'x:1580661436132757506'
    mockCard.mockResolvedValue(row({ person_key: key, identity_id: null, level: 'legal', follow: { identityId: null, nodeId: '1580661436132757506', targets: [] } }))
    const res = await profile({ id: key })
    expect(res.data.code).toBeUndefined()
    expect(mockCard).toHaveBeenCalledWith('user-1', key)
    expect(res.data.profile).toMatchObject({ id: key, identityId: null })
  })

  it('pas de carte pour cette personne : `profile: null`, la même réponse quelle qu’en soit la raison', async () => {
    mockCard.mockResolvedValue(null)
    const res = await profile({ id: KEY })
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({ profile: null, lastPost: null })
  })

  describe('quota : 500 cartes par jour', () => {
    it('chaque appel valide compte, même sans carte au bout ; un compteur à part de celui des recherches', async () => {
      mockCard.mockResolvedValue(null)
      await profile({ id: KEY })
      await profile({ id: KEY })
      expect(mockRedisIncr).toHaveBeenCalledTimes(2)
      expect(mockRedisIncr.mock.calls[0][0]).toMatch(/^search:profile_quota:user-1:\d{8}$/)
    })

    it('la 500e passe ; la 501e : 429 ERR_SEARCH_PROFILE_QUOTA avec `retryAfter`, sans lire la base, alerte au journal', async () => {
      mockRedisIncr.mockResolvedValue(500)
      expect((await profile({ id: KEY })).status).toBeUndefined()
      expect(mockCard).toHaveBeenCalledTimes(1)

      mockRedisIncr.mockResolvedValue(501)
      const refused = await profile({ id: KEY })
      expect(refused.status).toBe(429)
      expect(refused.data.code).toBe('ERR_SEARCH_PROFILE_QUOTA')
      expect(refused.data.retryAfter).toBeGreaterThan(0)
      expect(refused.data.retryAfter).toBeLessThanOrEqual(24 * 3600)
      expect(mockCard).toHaveBeenCalledTimes(1)
      expect(mockLogWarning.mock.calls.some(call => call.includes('Daily search profile quota reached'))).toBe(true)
    })

    it('Redis en panne (incr rend null) : la carte s’ouvre', async () => {
      mockRedisIncr.mockResolvedValue(null)
      const res = await profile({ id: KEY })
      expect(res.status).toBeUndefined()
      expect(res.data.profile).not.toBeNull()
    })

    it('le code est déclaré, de famille `back` (pas de « Réessayer »)', async () => {
      const { API_ERROR_CODES } = await import('@/lib/api-errors')
      const { ERROR_RECOVERY } = await import('@/lib/api-errors-recovery')
      expect(API_ERROR_CODES).toContain('ERR_SEARCH_PROFILE_QUOTA')
      expect(ERROR_RECOVERY.ERR_SEARCH_PROFILE_QUOTA).toBe('back')
    })
  })

  it('refus de la base (22023) : 400 ; délai dépassé (57014) : 503 ; autre erreur : 500', async () => {
    mockCard.mockRejectedValueOnce(Object.assign(new Error('search: card takes exactly one key'), { code: '22023' }))
    expect((await profile({ id: KEY })).data.code).toBe('ERR_SRV_VALIDATION')

    mockCard.mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
    const slow = await profile({ id: KEY })
    expect(slow.status).toBe(503)
    expect(slow.data.code).toBe('ERR_SRV_UNAVAILABLE')

    mockCard.mockRejectedValueOnce(new Error('connection refused'))
    const broken = await profile({ id: KEY })
    expect(broken.status).toBe(500)
    expect(broken.data.code).toBe('ERR_SRV_INTERNAL')
  })

  it('limite de débit : 60 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/search/profile']).toMatchObject({ windowMs: 5 * 60 * 1000, maxRequests: 60, identifier: 'userId' })
  })
})
