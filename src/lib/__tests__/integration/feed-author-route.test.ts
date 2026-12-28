import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { FEED_AUTHOR_PROOF_TTL_S, signFeedAuthorProof } from '@/lib/services/feedAuthorProof'
import { feedAuthorLookup } from '@/lib/v3/feedAuthor'

/**
 * POST /api/contents/author et GET /api/contents/author-post (F8) — la carte de profil d'un auteur
 * du feed et le dernier post d'un contact. Routes et service réels ; middleware, repositories et
 * logger mockés (`TEST_SKIP_DB=1`). Les fonctions SQL (migration 059) sont testées sur vraie base
 * dans pg-feed-author.test.ts.
 */

const mockGetProfile = vi.fn()
const mockGetOwner = vi.fn()
const mockFetchAuthorPost = vi.fn()
const mockPublicAccount = vi.fn()
const mockFetchPublicPosts = vi.fn()
const mockGetCommonRelations = vi.fn()
const mockCard = vi.fn()
const mockLinkedin = vi.fn()
const mockMemberYoutube = vi.fn()
/** L'état ♡ ↻ et signet de la personne (27/11) : sans réponse, le post tel quel. */
const mockWithViewerStates = vi.fn()

class FeedApiError extends Error {
  constructor(public readonly kind: string, message: string, public readonly status: number | null = null) {
    super(message)
    this.name = 'FeedApiError'
  }
}

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/network/pg-feed-author-repository', () => ({
  pgFeedAuthorRepository: { getProfile: mockGetProfile, getConsentingOwner: mockGetOwner, getUnregisteredPublicAccount: mockPublicAccount },
}))
vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({
  pgMyNetworkRepository: { getCommonRelations: mockGetCommonRelations },
}))
vi.mock('@/lib/repositories/network/pg-member-youtube-repository', () => ({
  pgMemberYoutubeRepository: { findByIdentities: mockMemberYoutube },
}))
vi.mock('@/lib/repositories/network/pg-member-linkedin-repository', () => ({
  pgMemberLinkedinRepository: { findByIdentities: mockLinkedin },
}))
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({
  pgSearchRepository: { searchAccountCard: mockCard },
}))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(), set: vi.fn(), incr: vi.fn(), expire: vi.fn() } }))
vi.mock('@/lib/repositories/content/feed-api-repository', () => ({
  feedApiRepository: { fetchAuthorPost: mockFetchAuthorPost, fetchPublicAccountPosts: mockFetchPublicPosts },
  FeedApiError,
}))
vi.mock('@/lib/services/feedService', () => ({
  withViewerStates: async (userId: string, posts: unknown[]) => (await mockWithViewerStates(userId, posts)) ?? posts,
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const BSKY_URI = `at://${DID}/app.bsky.feed.post/3mxbsteabti2x`
const MASTO_URI = 'https://piaille.fr/@politis/117399327480783860'
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const OWNER = '00000000-0000-4000-8000-0000000000aa'

const request = (params: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'

/** Le corps tel que l'écran l'envoie pour un auteur servi : avec la preuve que GET /api/contents/feed a posée. */
function served<T extends { platform: 'bluesky' | 'mastodon'; uri: string; handle: string }>(body: T, userId = 'user-1', now = Date.now()) {
  const lookup = feedAuthorLookup(body.platform, body.uri, body.handle)
  if (!lookup) throw new Error('corps sans compte')
  return { ...body, proof: signFeedAuthorProof(userId, lookup, now) }
}

async function author(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/author/route')
  return (POST as any)(request(), body, session)
}
async function lastPost(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/contents/author-post/route')
  return (GET as any)(request(params), {}, session)
}

const row = (over: Record<string, unknown> = {}) => ({
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Politis', avatar_url: null, community: 6, relation: 'follows_you',
  accounts: [{ network: 'bluesky', accountId: DID, handle: 'politis.fr', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: DID, handle: 'politis.fr', instance: null, status: 'available' }] },
  is_self: false,
  ...over,
})

// La ligne `card` de network.search_accounts_page (069) : ce que la route relit pour la relation.
const card = (over: Record<string, unknown> = {}) => ({
  ...row(), handle: 'politis.fr', handle_network: 'bluesky', level: 'graph', common_relations: null,
  sort_key: null, handle_avatar_url: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockGetProfile.mockResolvedValue(row())
  mockGetOwner.mockResolvedValue(OWNER)
  mockPublicAccount.mockResolvedValue(null)
  mockGetCommonRelations.mockResolvedValue(new Map())
  mockCard.mockResolvedValue(card())
  mockLinkedin.mockResolvedValue([])
  mockMemberYoutube.mockResolvedValue([])
  mockFetchAuthorPost.mockResolvedValue({
    platform: 'mastodon', uri: MASTO_URI, url: MASTO_URI, handle: 'politis@piaille.fr', text: '<p>Un &amp; deux</p>',
    created_at: '2026-10-01T10:00:00+00:00', likes: 3, reposts: 1, replies: 0, score: 1,
  })
})

describe('POST /api/contents/author', () => {
  it('401 sans session, sans toucher la base', async () => {
    const res = await author({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }, { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockGetProfile).not.toHaveBeenCalled()
  })

  it('400 : uri d’un autre réseau, pseudo mal formé, identité injectée', async () => {
    for (const body of [
      { platform: 'bluesky', uri: MASTO_URI, handle: 'politis.fr' },
      { platform: 'bluesky', uri: BSKY_URI, handle: 'a b' },
      { platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr', identityId: IDENTITY },
      { platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr', did: 'did:plc:zzzzzzzzzzzzzzzzzzzzzzzz' },
      {},
    ]) {
      const res = await author(body)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockGetProfile).not.toHaveBeenCalled()
  })

  it('Bluesky : la personne de la session et le DID de l’uri partent à la base ; le profil a la forme d’une ligne de Relations', async () => {
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(res.status).toBeUndefined()
    expect(mockGetProfile).toHaveBeenCalledWith('user-1', { platform: 'bluesky', accountId: DID, username: 'politis.fr', instance: null })
    expect(res.data.profile).toEqual({
      id: `i:${IDENTITY}`, name: 'Politis', avatarUrl: null, community: 6, relation: 'follows_you',
      accounts: row().accounts, follow: row().follow, becameFollowableAt: null, commonRelations: null, self: false,
    })
  })

  it('« Communs » (062) : le chiffre de l’auteur ; jamais bloquant ; rien n’est lu pour sa propre carte', async () => {
    mockGetCommonRelations.mockResolvedValueOnce(new Map([[IDENTITY, 12]]))
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(mockGetCommonRelations).toHaveBeenCalledWith('user-1', [IDENTITY])
    expect(res.data.profile.commonRelations).toBe(12)

    mockGetCommonRelations.mockRejectedValueOnce(new Error('function network.common_relations(uuid, uuid[]) does not exist'))
    const sans = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(sans.data.profile.commonRelations).toBeNull()
    expect(sans.data.profile.name).toBe('Politis')

    mockGetCommonRelations.mockClear()
    mockGetProfile.mockResolvedValueOnce(row({ is_self: true, relation: null }))
    const moi = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(mockGetCommonRelations).not.toHaveBeenCalled()
    expect(moi.data.profile.commonRelations).toBeNull()
  })

  it('Mastodon : pseudo + instance, jamais un identifiant de compte', async () => {
    await author(served({ platform: 'mastodon', uri: MASTO_URI, handle: 'politis@piaille.fr' }))
    expect(mockGetProfile).toHaveBeenCalledWith('user-1', { platform: 'mastodon', accountId: null, username: 'politis', instance: 'piaille.fr' })
  })

  it('101 : le LinkedIn d’un membre ajouté à ses comptes ; jamais un e-mail', async () => {
    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'Rosa Politis', profile_slug: 'rosa-politis' }])
    let res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(mockLinkedin).toHaveBeenCalledWith([IDENTITY])
    expect(res.data.profile.accounts.at(-1)).toEqual({ network: 'linkedin', accountId: 'rosa-politis', handle: 'Rosa Politis', instance: null, followedViaGps: false })

    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'rosa@example.org', profile_slug: null }])
    res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(res.data.profile.accounts).toEqual(row().accounts)
    expect(JSON.stringify(res.data)).not.toContain('example.org')
  })

  it('03/11 : la chaîne YouTube d’un membre (avec des vidéos) ajoutée à ses comptes', async () => {
    mockMemberYoutube.mockResolvedValue([{ identity_id: IDENTITY, channel_id: 'UCcvIHgbfm5QDjdvGgE6Tjcw', custom_url: '@florafougeard1408', title: 'Flora', video_count: '1' }])
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(mockMemberYoutube).toHaveBeenCalledWith([IDENTITY])
    expect(res.data.profile.accounts.at(-1)).toEqual({ network: 'youtube', accountId: 'UCcvIHgbfm5QDjdvGgE6Tjcw', handle: '@florafougeard1408', instance: null, followedViaGps: false })
  })

  it('auteur inconnu ou non consentant : { profile: null }, pas une erreur', async () => {
    mockGetProfile.mockResolvedValueOnce(null)
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({ profile: null })
  })

  it('rien ne désigne un compte : { profile: null } sans lecture', async () => {
    const res = await author({ platform: 'mastodon', uri: 'https://misskey.example/notes/abc', handle: '' })
    expect(res.data).toEqual({ profile: null })
    expect(mockGetProfile).not.toHaveBeenCalled()
  })

  it('soi-même : self, hors relation, sans cible', async () => {
    mockGetProfile.mockResolvedValueOnce(row({ is_self: true, relation: null, follow: { identityId: IDENTITY, nodeId: null, targets: [] } }))
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'moi.bsky.social' }))
    expect(res.data.profile.self).toBe(true)
    expect(res.data.profile.follow.targets).toEqual([])
  })

  describe('la preuve d’un auteur servi (sécurité, 12/11)', () => {
    const BODY = { platform: 'bluesky' as const, uri: BSKY_URI, handle: 'politis.fr' }

    it('auteur servi à cette personne : sa carte', async () => {
      const res = await author(served(BODY))
      expect(mockGetProfile).toHaveBeenCalledTimes(1)
      expect(res.data.profile.name).toBe('Politis')
    })

    it('même compte sans preuve, preuve d’une autre personne, expirée, d’un autre compte, altérée : { profile: null } sans lire la base', async () => {
      const otherDid = 'did:plc:zzzzzzzzzzzzzzzzzzzzzzzz'
      const longAgo = Date.now() - (FEED_AUTHOR_PROOF_TTL_S + 60) * 1000
      const good = served(BODY).proof
      for (const body of [
        BODY,
        { ...BODY, proof: '' },
        { ...BODY, proof: served(BODY, 'user-2').proof },
        { ...BODY, proof: served(BODY, 'user-1', longAgo).proof },
        { ...BODY, proof: served({ ...BODY, uri: `at://${otherDid}/app.bsky.feed.post/3mxbsteabti2x` }).proof },
        { ...BODY, proof: served({ ...BODY, handle: 'autre.bsky.social' }).proof },
        { ...BODY, proof: `${Number(good.split('.')[0]) + 3600}.${good.split('.')[1]}` },
        { ...BODY, proof: `${good.split('.')[0]}.${'0'.repeat(64)}` },
        { ...BODY, proof: 'n’importe quoi' },
      ]) {
        const res = await author(body)
        expect(res.status).toBeUndefined()
        expect(res.data).toEqual({ profile: null })
      }
      expect(mockGetProfile).not.toHaveBeenCalled()
    })

    it('Mastodon : la preuve tient à la casse près (la base ignore la casse), pas à un autre compte', async () => {
      const masto = { platform: 'mastodon' as const, uri: MASTO_URI, handle: 'politis@piaille.fr' }
      expect((await author({ ...masto, handle: 'Politis@Piaille.fr', proof: served(masto).proof })).data.profile).not.toBeNull()
      expect((await author({ ...masto, handle: 'autre@piaille.fr', proof: served(masto).proof })).data).toEqual({ profile: null })
      expect(mockGetProfile).toHaveBeenCalledTimes(1)
    })

    it('la preuve d’une autre session ne vaut pas pour moi, même pour un auteur que je pourrais voir', async () => {
      const res = await author(served(BODY, 'user-2'), SESSION)
      expect(res.data).toEqual({ profile: null })
    })
  })

  it('base en panne : 500, pas de profil inventé', async () => {
    mockGetProfile.mockRejectedValueOnce(new Error('boom'))
    const res = await author(served({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }))
    expect(res.status).toBe(500)
  })
})

describe('GET /api/contents/author-post', () => {
  it('401 sans session ; 400 sans identité, identité mal formée, paramètre en trop', async () => {
    expect((await lastPost({ identity: IDENTITY }, { user: null })).status).toBe(401)
    for (const params of [{}, { identity: 'abc' }, { identity: IDENTITY, owner: OWNER }, { id: 'x:abc' }, { id: IDENTITY }, { id: `i:${IDENTITY}`, identity: IDENTITY }] as Record<string, string>[]) {
      const res = await lastPost(params)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockGetOwner).not.toHaveBeenCalled()
  })

  it('le post du service, texte Mastodon nettoyé, sans la personne', async () => {
    const res = await lastPost({ identity: IDENTITY })
    expect(res.status).toBeUndefined()
    expect(mockCard).toHaveBeenCalledWith('user-1', `i:${IDENTITY}`)
    expect(mockGetOwner).toHaveBeenCalledWith(IDENTITY)
    expect(mockFetchAuthorPost).toHaveBeenCalledWith(OWNER)
    expect(res.data.post).toMatchObject({ platform: 'mastodon', uri: MASTO_URI, text: 'Un & deux', likes: 3, reposts: 1, actions: { liked: false, reposted: false } })
    expect(JSON.stringify(res.data)).not.toContain(OWNER)
  })

  it('l’état ♡ ↻ et signet de la personne posé sur le post (27/11 : les boutons de la carte de profil sont ceux du feed)', async () => {
    mockWithViewerStates.mockImplementationOnce(async (_user: string, posts: any[]) => posts.map((post) => ({ ...post, actions: { liked: true, reposted: false }, bookmarked: true })))
    const res = await lastPost({ identity: IDENTITY })
    expect(mockWithViewerStates).toHaveBeenCalledWith('user-1', [expect.objectContaining({ uri: MASTO_URI })])
    expect(res.data.post).toMatchObject({ uri: MASTO_URI, actions: { liked: true, reposted: false }, bookmarked: true })
  })

  it('pas une de mes relations (personne montrable sans relation, ou sans carte) : { post: null } sans chercher la personne ni appeler le service', async () => {
    for (const found of [card({ relation: null }), null]) {
      mockCard.mockResolvedValueOnce(found)
      const res = await lastPost({ identity: IDENTITY })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ post: null })
    }
    expect(mockGetOwner).not.toHaveBeenCalled()
    expect(mockFetchAuthorPost).not.toHaveBeenCalled()
  })

  it('la clé de la ligne (`id`) : une identité, comme `identity`', async () => {
    const res = await lastPost({ id: `i:${IDENTITY}` })
    expect(mockCard).toHaveBeenCalledWith('user-1', `i:${IDENTITY}`)
    expect(mockGetOwner).toHaveBeenCalledWith(IDENTITY)
    expect(res.data.post).toMatchObject({ uri: MASTO_URI })
  })

  it('une personne morale non inscrite (clé x:) que je suis : le post de sa fiche ; sans relation : rien n’est cherché', async () => {
    const org = 'cbeb1aef-8b0a-4866-95d6-e0724f52675c'
    const orgCard = (relation: string | null) => card({ person_key: 'x:492648852', identity_id: null, level: 'legal', relation, follow: { identityId: null, nodeId: '492648852', targets: [] } })
    mockPublicAccount.mockResolvedValue(org)
    mockFetchPublicPosts.mockResolvedValue([{ platform: 'bluesky', uri: BSKY_URI, handle: 'legorafi.bsky.social', text: 'Un titre', created_at: '2026-12-28T09:00:00+00:00', likes: 1, reposts: 0, replies: 0, score: 1, public_account_id: org }])
    mockCard.mockResolvedValueOnce(orgCard('following'))
    const res = await lastPost({ id: 'x:492648852' })
    expect(mockCard).toHaveBeenCalledWith('user-1', 'x:492648852')
    expect(mockFetchPublicPosts).toHaveBeenCalledWith(org, 1)
    expect(res.data.post).toMatchObject({ platform: 'bluesky', uri: BSKY_URI })
    expect(JSON.stringify(res.data)).not.toContain(org)

    mockFetchPublicPosts.mockClear()
    mockPublicAccount.mockClear()
    mockCard.mockResolvedValueOnce(orgCard(null))
    expect((await lastPost({ id: 'x:492648852' })).data).toEqual({ post: null })
    expect(mockPublicAccount).not.toHaveBeenCalled()
    expect(mockFetchPublicPosts).not.toHaveBeenCalled()
  })

  it('pas un membre qui partage ses posts : { post: null } sans appeler le service', async () => {
    mockGetOwner.mockResolvedValueOnce(null)
    const res = await lastPost({ identity: IDENTITY })
    expect(res.data).toEqual({ post: null })
    expect(mockFetchAuthorPost).not.toHaveBeenCalled()
  })

  it('aucun post, ou post illisible : { post: null }', async () => {
    mockFetchAuthorPost.mockResolvedValueOnce(null)
    expect((await lastPost({ identity: IDENTITY })).data).toEqual({ post: null })
    mockFetchAuthorPost.mockResolvedValueOnce({ platform: 'mastodon', text: 'sans uri' })
    expect((await lastPost({ identity: IDENTITY })).data).toEqual({ post: null })
  })

  it('service en panne : 503 ERR_FEED_SERVICE_UNAVAILABLE ; mal configuré : 500', async () => {
    mockFetchAuthorPost.mockRejectedValueOnce(new FeedApiError('unavailable', 'down'))
    const down = await lastPost({ identity: IDENTITY })
    expect(down.status).toBe(503)
    expect(down.data.code).toBe('ERR_FEED_SERVICE_UNAVAILABLE')
    mockFetchAuthorPost.mockRejectedValueOnce(new FeedApiError('unauthorized', 'no'))
    const refused = await lastPost({ identity: IDENTITY })
    expect(refused.status).toBe(500)
    expect(refused.data.code).toBe('ERR_SRV_INTERNAL')
  })
})

describe('limites de débit', () => {
  it('120 / 5 min par personne sur les deux routes', () => {
    for (const path of ['/api/contents/author', '/api/contents/author-post']) {
      expect(RATE_LIMIT_CONFIGS[path]).toMatchObject({ windowMs: 5 * 60 * 1000, maxRequests: 120, identifier: 'userId' })
    }
    expect(typeof checkRateLimit).toBe('function')
  })
})
