import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * Le feed de `/discover`, sans compte (Fanny, 22/12 ; docs/etat/ETAT_discover.md) : `GET /api/discover/feed`,
 * `discoverFeedService` et les règles pures de `discoverFeed.ts`. Service feed, Redis, catalogue et badges mockés.
 *
 * La règle : **aucun post d'une personne ne sort**, ni par lui-même, ni par une citation, ni par l'avant-goût des
 * réponses, ni par une vidéo ; aucune session lue, aucune lectrice envoyée ; limite par IP ; `noindex`.
 */

vi.mock('next/server', () => ({
  NextRequest: class {},
  NextResponse: {
    json: (data: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      data,
      status: init?.status ?? 200,
      headers: new Headers(init?.headers),
    }),
  },
}))

const registered: { options: any }[] = []
let middlewareReply: any = null
vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: (req: unknown, data: unknown) => unknown, options: unknown) => {
    registered.push({ options })
    return async (req: unknown) => middlewareReply ?? handler(req, {})
  },
  withValidation: () => {
    throw new Error('une route publique ne passe jamais par withValidation')
  },
}))

const redisStore = new Map<string, string>()
const mockRedisGet = vi.fn(async (key: string): Promise<string | null> => redisStore.get(key) ?? null)
const mockRedisSet = vi.fn(async (key: string, value: string, _ttl?: number) => {
  redisStore.set(key, value)
  return true
})
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))
const mockLogError = vi.fn()
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
const mockHidden = vi.fn(async () => new Set<number>([4]))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { hidden: mockHidden } }))

const mockFetchFeed = vi.fn()
vi.mock('@/lib/repositories/content/feed-api-repository', () => {
  class FeedApiError extends Error {
    constructor(public readonly kind: string, message: string) {
      super(message)
      this.name = 'FeedApiError'
    }
  }
  return { FeedApiError, feedApiRepository: { fetchFeed: mockFetchFeed } }
})

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const BADGE = { level: 'certified' as const, organisation: true, certifications: [], domains: [] }
const mockBadges = vi.fn(async (_viewer: string, _query: unknown, _caller: string) => ({
  byId: new Map([[ORG_ID, BADGE]]),
  byTwitterId: new Map(),
  byUsername: new Map(),
}))
vi.mock('@/lib/services/publicAccountBadgeService', () => ({ publicAccountBadgesOf: mockBadges }))
const CARD_KEY = 'x:4242'
const mockAccounts = vi.fn(async (ids: string[]) => ids.filter((id) => id === ORG_ID).map((id) => ({ id, username: 'org', twitter_id: '4242', identity_id: null })))
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({ pgVideoAuthorRepository: { findPublicAccountsByIds: mockAccounts } }))
const PLACE = { x: 1.5, y: -2, community: 3, sub: '3.1' }
const mockPlaces = vi.fn(async (_user: string, _keys: readonly string[]): Promise<any> => ({ version: 9, authors: { [CARD_KEY]: PLACE } }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { searchAccounts: mockPlaces } }))

const route = await import('@/app/api/discover/feed/route')
const { FeedApiError } = await import('@/lib/repositories/content/feed-api-repository')
const { DISCOVER_FEED_KEY, DISCOVER_FEED_TTL_SECONDS, organisationPosts } = await import('@/lib/v3/discoverFeed')

type Reply = { data: any; status: number; headers: Headers }
const call = async (params: Record<string, string> = {}) =>
  (await (route.GET as unknown as (req: unknown) => Promise<Reply>)({ nextUrl: { searchParams: new URLSearchParams(params) } })) as Reply

/** Chaque trace d'une personne porte ce mot : il ne doit apparaître nulle part dans une réponse. */
const PERSON = 'PERSONNE'

const ORG_POST = {
  platform: 'bluesky',
  uri: 'at://did:plc:org/app.bsky.feed.post/1',
  url: 'https://bsky.app/profile/lemedia/post/1',
  handle: 'lemedia.fr',
  display_name: 'Le Média',
  avatar_url: 'https://cdn.example/lemedia.jpg',
  text: 'Le post d’une organisation',
  created_at: '2026-12-22T09:00:00Z',
  likes: 120,
  reposts: 40,
  replies: 8,
  public_account_id: ORG_ID,
  author_community: 3,
}
const QUOTE = {
  status: 'available',
  platform: 'bluesky',
  uri: `at://did:plc:${PERSON}/app.bsky.feed.post/9`,
  url: `https://bsky.app/profile/${PERSON}/post/9`,
  handle: `${PERSON}.bsky.social`,
  display_name: PERSON,
  text: `Le texte de ${PERSON}`,
  created_at: '2026-12-22T08:00:00Z',
  media: [{ url: `https://cdn.example/${PERSON}.jpg`, type: 'image/jpeg' }],
}
const REPLY_PREVIEW = { platform: 'bluesky', handle: `${PERSON}.bsky.social`, display_name: PERSON, avatar_url: null, text: PERSON, member: true, followed: false }
const TWIN = { platform: 'mastodon', uri: `https://masto.example/${PERSON}/1`, url: `https://masto.example/@${PERSON}/1` }
const MEMBER_POST = {
  ...ORG_POST,
  uri: `at://did:plc:${PERSON}/app.bsky.feed.post/2`,
  url: `https://bsky.app/profile/${PERSON}/post/2`,
  handle: `${PERSON}.bsky.social`,
  display_name: PERSON,
  text: PERSON,
  public_account_id: undefined,
}
const video = (over: Record<string, unknown>) => ({
  platform: 'youtube',
  uri: `https://www.youtube.com/watch?v=${PERSON}`,
  url: `https://www.youtube.com/watch?v=${PERSON}`,
  handle: PERSON,
  display_name: PERSON,
  text: PERSON,
  created_at: '2026-12-22T09:00:00Z',
  ...over,
})

beforeEach(() => {
  redisStore.clear()
  middlewareReply = null
  vi.clearAllMocks()
  mockFetchFeed.mockResolvedValue({ posts: [ORG_POST], headers: {} })
})

describe('GET /api/discover/feed : seuls les posts des organisations', () => {
  it('aucun post d’une personne ne sort : posts, citation, avant-goût, jumeau, vidéos, id hors forme', async () => {
    mockFetchFeed.mockResolvedValue({
      posts: [
        MEMBER_POST,
        { ...ORG_POST, quote: QUOTE, reply_preview: REPLY_PREVIEW, twin: TWIN },
        { ...MEMBER_POST, platform: 'mastodon', uri: `https://masto.example/${PERSON}/3` },
        { ...MEMBER_POST, uri: `at://${PERSON}/4`, public_account_id: null },
        { ...MEMBER_POST, uri: `at://${PERSON}/5`, public_account_id: '' },
        { ...MEMBER_POST, uri: `at://${PERSON}/6`, public_account_id: 'true' },
        video({ author_platform: 'bluesky', author_id: 'did:plc:abcdefghijklmnopqrstuvwx' }),
        // Un auteur hors forme : le feed connecté la lirait comme celle d'une organisation.
        video({ author_platform: 'bluesky', author_id: 'hors forme' }),
        video({}),
        null,
        'texte',
      ],
      headers: {},
    })
    const reply = await call()
    expect(reply.status).toBe(200)
    expect(reply.data.posts).toHaveLength(1)
    expect(JSON.stringify(reply.data)).not.toContain(PERSON)
    // Ce qui est gardé dans Redis non plus.
    expect(redisStore.get(DISCOVER_FEED_KEY)).not.toContain(PERSON)
  })

  it('une liste fermée de champs : ni citation, avant-goût, jumeau, preuve, clé de carte, signet, id de l’organisation', async () => {
    mockFetchFeed.mockResolvedValue({ posts: [{ ...ORG_POST, quote: QUOTE, reply_preview: REPLY_PREVIEW, twin: TWIN, champ_nouveau: PERSON }], headers: {} })
    const [post] = (await call()).data.posts
    expect(Object.keys(post).sort()).toEqual(
      ['actions', 'avatarUrl', 'badge', 'createdAt', 'displayName', 'handle', 'likes', 'media', 'organisation', 'platform', 'replies', 'reposts', 'text', 'twin', 'uri', 'url'].sort(),
    )
    expect(post).toMatchObject({ displayName: 'Le Média', likes: 120, reposts: 40, replies: 8, twin: null, organisation: true, actions: { liked: false, reposted: false }, badge: BADGE })
    expect(JSON.stringify(post)).not.toContain(ORG_ID)
  })

  it('l’ordre du Global gardé ; une communauté masquée et une carte sans texte ni image sont écartées', () => {
    const { posts } = organisationPosts(
      [
        { ...ORG_POST, uri: 'at://b' },
        { ...ORG_POST, uri: 'at://masquee', author_community: 4 },
        { ...ORG_POST, uri: 'at://vide', text: '  ', quote: QUOTE },
        { ...ORG_POST, uri: 'at://image', text: '', media: [{ url: 'https://cdn.example/a.jpg', type: 'image/jpeg' }] },
        { ...ORG_POST, uri: 'at://a', author_community: undefined },
      ],
      new Set([4]),
    )
    expect(posts.map((post) => post.uri)).toEqual(['at://b', 'at://image', 'at://a'])
  })

  it('le service est appelé sans lectrice, et les badges en anonyme', async () => {
    await call()
    expect(mockFetchFeed).toHaveBeenCalledWith({ limit: 200 })
    expect(mockBadges.mock.calls[0][0]).toBe('anonymous')
  })

  it('aucune session lue, aucune route ni lecture d’un membre', () => {
    for (const file of ['src/app/api/discover/feed/route.ts', 'src/lib/services/discoverFeedService.ts', 'src/lib/v3/discoverFeed.ts']) {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      expect(source, file).not.toMatch(/getSession|session\?|feedService'|feedActionService|feedReportService|BookmarksRepository|AuthorProof/)
    }
  })
})

describe('GET /api/discover/feed : cache, limite, erreurs', () => {
  it('une minute dans Redis, la même réponse pour tout le monde ; jamais dans un cache partagé ; noindex', async () => {
    const first = await call()
    expect(DISCOVER_FEED_TTL_SECONDS).toBe(60)
    expect(mockRedisSet).toHaveBeenCalledWith(DISCOVER_FEED_KEY, expect.any(String), 60)
    const second = await call()
    expect(second.data).toEqual(first.data)
    expect(mockFetchFeed).toHaveBeenCalledTimes(1)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    expect(first.headers.get('X-Robots-Tag')).toBe('noindex')
  })

  it('Redis en panne, valeur illisible ou catalogue en panne : le feed est relu et servi', async () => {
    mockRedisGet.mockRejectedValueOnce(new Error('redis'))
    mockRedisSet.mockRejectedValueOnce(new Error('redis'))
    mockHidden.mockRejectedValueOnce(new Error('catalogue'))
    expect((await call()).data.posts).toHaveLength(1)
    redisStore.set(DISCOVER_FEED_KEY, '{illisible')
    expect((await call()).data.posts).toHaveLength(1)
  })

  it('limite par IP, sans session', () => {
    const [{ options }] = registered
    expect(options.customRateLimit).toEqual({ identifier: 'ip', skipAuth: true })
    expect(options.requireAuth).toBeUndefined()
    expect(RATE_LIMIT_CONFIGS['/api/discover/feed']).toMatchObject({ identifier: 'ip', skipAuth: true, maxRequests: 60 })
  })

  it('un paramètre → 400 ; 429 du middleware → noindex aussi', async () => {
    const refused = await call({ mode: 'personal' })
    expect(refused.status).toBe(400)
    expect(refused.data.code).toBe('ERR_SRV_VALIDATION')
    expect(mockFetchFeed).not.toHaveBeenCalled()
    middlewareReply = { data: { code: 'ERR_SRV_RATE_LIMITED' }, status: 429, headers: new Headers() }
    const limited = await call()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('X-Robots-Tag')).toBe('noindex')
  })

  it('service injoignable → 503 ; mal configuré ou panne → 500, rien de gardé', async () => {
    mockFetchFeed.mockRejectedValueOnce(new (FeedApiError as any)('unavailable', 'down'))
    const down = await call()
    expect(down.status).toBe(503)
    expect(down.data.code).toBe('ERR_FEED_SERVICE_UNAVAILABLE')
    mockFetchFeed.mockRejectedValueOnce(new (FeedApiError as any)('unauthorized', 'secret'))
    const misconfigured = await call()
    expect(misconfigured.status).toBe(500)
    expect(misconfigured.data.code).toBe('ERR_SRV_INTERNAL')
    mockFetchFeed.mockRejectedValueOnce(new Error('boum'))
    expect((await call()).status).toBe(500)
    expect(mockLogError).toHaveBeenCalledTimes(2)
    expect(redisStore.size).toBe(0)
  })
})

describe('GET /api/discover/feed : la place des organisations sur la carte (desktop, la carte suit la lecture)', () => {
  it('la place de l’organisation du post, par son compte auteur ; ni sa clé de carte, ni son id', async () => {
    const { data } = await call()
    expect(data.positions).toEqual({ version: 9, authors: { 'b:did:plc:org': PLACE } })
    const sent = JSON.stringify(data)
    expect(sent).not.toContain(CARD_KEY)
    expect(sent).not.toContain(ORG_ID)
  })

  it('seules les clés des organisations servies sont demandées, au nom de personne', async () => {
    mockFetchFeed.mockResolvedValue({ posts: [ORG_POST, MEMBER_POST, { ...ORG_POST, uri: 'at://did:plc:org/app.bsky.feed.post/7' }], headers: {} })
    const { data } = await call()
    expect(mockAccounts).toHaveBeenCalledWith([ORG_ID])
    expect(mockPlaces).toHaveBeenCalledWith('00000000-0000-0000-0000-000000000000', [CARD_KEY])
    expect(Object.keys(data.positions.authors)).toEqual(['b:did:plc:org'])
  })

  it('jamais bloquante : base en panne ou aucune version → le feed est servi, `positions: null`', async () => {
    mockAccounts.mockRejectedValueOnce(new Error('base'))
    const down = (await call()).data
    expect(down.posts).toHaveLength(1)
    expect(down.positions).toBeNull()
    redisStore.clear()
    mockPlaces.mockResolvedValueOnce(null)
    expect((await call()).data.positions).toBeNull()
  })

  it('l’écran : desktop seulement, jamais sous une fiche, rien avant le premier défilement', () => {
    const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')
    const screen = read('src/components/v3/discover/DiscoverScreen.tsx')
    expect(screen.match(/followedByMap/g)).toHaveLength(1)
    expect(screen).toContain('followedByMap={!covered}')
    expect(read('src/components/v3/discover/DiscoverFeed.tsx')).toMatch(/useFeedMapLink\(\{ enabled: followedByMap && [^}]*fromScroll: true \}\)/)
    expect(read('src/components/v3/map/CommunityMap.tsx')).toContain('const publicFeedShown = isPublic && isDesktopScreen;')
  })
})

describe('GET /api/discover/feed?networks= : filtrer par plateforme (Fanny, 22/12)', () => {
  it('une plateforme : filtrée par le service, gardée à part ; les deux : tout', async () => {
    mockFetchFeed.mockResolvedValue({ posts: [ORG_POST, MEMBER_POST], headers: {} })
    const { data } = await call({ networks: 'bluesky' })
    expect(mockFetchFeed).toHaveBeenLastCalledWith({ limit: 200, networks: ['bluesky'] })
    expect(JSON.stringify(data)).not.toContain(PERSON)
    expect([...redisStore.keys()]).toEqual([`${DISCOVER_FEED_KEY}:bluesky`])
    await call({ networks: 'bluesky,mastodon' })
    expect(mockFetchFeed).toHaveBeenLastCalledWith({ limit: 200 })
    expect(redisStore.has(DISCOVER_FEED_KEY)).toBe(true)
  })

  it('autre plateforme, doublon ou illisible → 400, le service n’est pas appelé', async () => {
    for (const networks of ['youtube', 'bluesky,youtube', 'bluesky,bluesky', 'Bluesky', '']) {
      expect((await call({ networks })).status, networks).toBe(400)
    }
    expect(mockFetchFeed).not.toHaveBeenCalled()
  })

  it('un service qui n’applique pas le filtre → 503 ERR_FEED_FILTER_UNAVAILABLE, jamais le feed entier', async () => {
    mockFetchFeed.mockRejectedValueOnce(new (FeedApiError as any)('filter_unsupported', 'networks'))
    const { status, data } = await call({ networks: 'mastodon' })
    expect(status).toBe(503)
    expect(data.code).toBe('ERR_FEED_FILTER_UNAVAILABLE')
    expect(redisStore.size).toBe(0)
  })
})
