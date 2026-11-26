import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DISCOVER_SEARCH_CANDIDATES, DISCOVER_SEARCH_LIMIT } from '@/lib/types/discover'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * « Explorer incognito » (`/discover`, la carte v3 sans compte) : les routes publiques
 * `/api/discover/{names,card,cards,search,account}`, leur service et ce que le repository envoie à
 * la base (migration 142). Base, Redis, logger, version et catalogue mockés (`TEST_SKIP_DB=1`).
 *
 * La règle : un visiteur sans compte ne reçoit que ce qu'un membre voit déjà de tout le monde —
 * jamais d'id X nu, de label, de part de mon réseau, de post, de relation ni de cible de suivi ;
 * aucune session lue ; limite par IP ; `X-Robots-Tag: noindex` sur toute réponse.
 */

// next/server : des en-têtes réels (le mock commun rend un objet sans `headers.set`).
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

// Le middleware : les options déclarées sont gardées ; `middlewareReply` simule sa réponse (429…).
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

const mockClientQuery = vi.fn()
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryNetwork: vi.fn(),
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
const redisStore = new Map<string, string>()
const mockRedisSet = vi.fn(async (key: string, value: string, _ttl?: number) => {
  redisStore.set(key, value)
  return true
})
vi.mock('@/lib/redis', () => ({
  redis: { get: vi.fn(async (key: string) => redisStore.get(key) ?? null), set: mockRedisSet },
}))
const mockLogWarning = vi.fn()
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/services/memberIdentityService', () => ({ memberIdentitiesByIdentityOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/communityCatalogService', () => ({
  communityCatalogService: { has: vi.fn(async (c: number) => [0, 3, 5].includes(c)), hidden: async () => new Set<number>() },
}))
vi.mock('@/lib/services/searchService', () => ({
  searchService: { communitySize: vi.fn(async (c: number) => (c === 3 ? 42931 : null)) },
}))

const VERSION = { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' }
const mockNames = vi.fn()
const mockCommunities = vi.fn()
const mockClusters = vi.fn()
const mockAccount = vi.fn()
vi.mock('@/lib/services/graphMapService', async () => {
  const actual = await vi.importActual<typeof import('@/lib/services/graphMapService')>('@/lib/services/graphMapService')
  return {
    withMemberNames: actual.withMemberNames,
    graphMapService: {
      currentVersion: vi.fn(async () => VERSION),
      names: mockNames,
      communities: mockCommunities,
      clusters: mockClusters,
      account: mockAccount,
    },
  }
})

const names = await import('@/app/api/discover/names/route')
const card = await import('@/app/api/discover/card/route')
const cards = await import('@/app/api/discover/cards/route')
const search = await import('@/app/api/discover/search/route')
const account = await import('@/app/api/discover/account/route')
const profile = await import('@/app/api/discover/profile/route')

type Reply = { data: any; status: number; headers: Headers }
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as any
const call = async (route: { GET: unknown }, params: Record<string, string> = {}) =>
  (await (route.GET as (req: unknown) => Promise<Reply>)(request(params))) as Reply

const IDENTITY = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'

/** Les requêtes SQL envoyées, hors plafond de temps. */
const sentSql = () => mockClientQuery.mock.calls.map((c) => String(c[0])).filter((text) => !text.startsWith('SET LOCAL'))

/** Ni id X nu, ni label, ni donnée d'un membre, nulle part dans une réponse publique. */
function expectNothingPersonal(body: unknown) {
  const json = JSON.stringify(body)
  for (const field of ['"id":', '"label":', '"share":', '"post":', '"relation":', '"follow":', '"identityId":', '"common', '"targets":', '"rank":']) {
    // `version.id` est le seul `id` permis : le numéro de version du graphe.
    if (field === '"id":') {
      expect(json.replace(/"version":\{"id":\d+/g, '')).not.toContain(field)
      continue
    }
    expect(json, field).not.toContain(field)
  }
  // Un id X (≥ 10 chiffres) ne sort que dans une clé `x:` (une clé `i:` est un uuid).
  expect(json.replace(/x:-?\d+/g, 'x:…').replace(/i:[0-9a-f-]{36}/g, 'i:…')).not.toMatch(/\d{10,}/)
}

type TopRow = { person_key: string; name: string | null; handle: string | null; handle_network: string | null; avatar_url: string | null; followers: number | string }
let topRows: Record<string, TopRow[]> = {}
let topError: unknown = null
let searchRows: any[] = []
let searchError: unknown = null
let profileRows: any[] = []
let profileError: unknown = null

beforeEach(() => {
  vi.clearAllMocks()
  redisStore.clear()
  middlewareReply = null
  topRows = {}
  topError = null
  searchRows = []
  searchError = null
  mockAccount.mockResolvedValue(null)
  profileRows = []
  profileError = null
  mockClientQuery.mockImplementation(async (text: string, params: unknown[] = []) => {
    if (text.startsWith('SET LOCAL')) return { rows: [] }
    if (text.includes('network.public_top_accounts')) {
      if (topError) throw topError
      const [community, sub] = params as [number, string | null]
      return { rows: topRows[sub ?? String(community)] ?? [] }
    }
    if (text.includes('network.public_accounts_search')) {
      if (searchError) throw searchError
      return { rows: searchRows }
    }
    if (text.includes('network.public_profile')) {
      if (profileError) throw profileError
      return { rows: profileRows }
    }
    throw new Error(`requête inattendue : ${text}`)
  })
  mockNames.mockResolvedValue({
    version: VERSION,
    names: [
      { key: `i:${IDENTITY}`, name: 'Prof. Martin', x: 0.1, y: 0.2, community: 3 },
      { key: 'x:1234567890123', name: 'Le Monde', x: 0.3, y: 0.4, community: 5 },
    ],
  })
  mockCommunities.mockResolvedValue({
    version: VERSION,
    communities: [
      { id: 0, size: 900, cx: 0.1, cy: 0.1, spread: 0.1 },
      { id: 3, size: 42931, cx: 0.5, cy: 0.5, spread: 0.1 },
      { id: 5, size: 12000, cx: 0.8, cy: 0.8, spread: 0.1 },
    ],
  })
  mockClusters.mockResolvedValue({ version: VERSION, estimated: 0, clusters: [{ key: '3.1', community: 3, size: 5000, cx: 0, cy: 0, r: 0 }] })
})

describe('le middleware : publique, par IP, jamais la session', () => {
  it('chaque route passe par withPublicValidation avec une limite par IP, et a son entrée par IP', () => {
    expect(registered).toHaveLength(6)
    for (const { options } of registered) {
      expect(options.customRateLimit).toEqual({ identifier: 'ip', skipAuth: true })
      expect(options.requireAuth).toBeUndefined()
    }
    for (const endpoint of ['names', 'card', 'cards', 'search', 'account', 'profile']) {
      const config = RATE_LIMIT_CONFIGS[`/api/discover/${endpoint}`]
      expect(config, endpoint).toBeDefined()
      expect(config.identifier).toBe('ip')
      expect(config.skipAuth).toBe(true)
      expect(config.maxRequests).toBeGreaterThan(10)
    }
  })

  it('429 par IP (le middleware) : X-Robots-Tag aussi, sans lire la base', async () => {
    middlewareReply = { data: { code: 'ERR_SRV_RATE_LIMITED', retryAfter: 120 }, status: 429, headers: new Headers({ 'Cache-Control': 'private, no-store' }) }
    for (const route of [names, card, cards, search, account, profile]) {
      const res = await call(route, { v: '7' })
      expect(res.status).toBe(429)
      expect(res.data.code).toBe('ERR_SRV_RATE_LIMITED')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })
})

describe('GET /api/discover/names', () => {
  it('sans session : la réponse de la carte connectée, cache public court, noindex', async () => {
    const res = await call(names, { v: '7' })
    expect(res.status).toBe(200)
    expect(res.data.names.map((n: { key: string }) => n.key)).toEqual([`i:${IDENTITY}`, 'x:1234567890123'])
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=120')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    expectNothingPersonal(res.data)
  })

  it('400 sans version ou avec un paramètre en trop ; 503 sans version en cours — noindex, no-store', async () => {
    for (const params of <Record<string, string>[]>[{}, { v: '0' }, { v: 'abc' }, { v: '7', q: 'x' }]) {
      const res = await call(names, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
    mockNames.mockResolvedValueOnce(null)
    const res = await call(names, { v: '7' })
    expect(res.status).toBe(503)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
  })
})

describe('GET /api/discover/card', () => {
  const dora: TopRow = { person_key: `i:${IDENTITY}`, name: 'Dora', handle: 'dora.bsky.social', handle_network: 'bluesky', avatar_url: 'https://cdn.example/d.jpg', followers: '3' }
  const lemonde: TopRow = { person_key: 'x:1234567890123', name: 'Le Monde', handle: 'lemonde', handle_network: 'twitter', avatar_url: null, followers: 2 }

  it('une communauté : taille et comptes influents (142, 8 au plus), rien de personnel, cache public court', async () => {
    topRows = { '3': [dora, lemonde] }
    const res = await call(card, { community: '3' })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({
      community: 3,
      size: 42931,
      influencers: [
        { key: `i:${IDENTITY}`, name: 'Dora', handle: 'dora.bsky.social', handleNetwork: 'bluesky', avatarUrl: 'https://cdn.example/d.jpg', followers: 3 },
        { key: 'x:1234567890123', name: 'Le Monde', handle: 'lemonde', handleNetwork: 'twitter', avatarUrl: null, followers: 2 },
      ],
    })
    expectNothingPersonal(res.data)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=120')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    expect(sentSql()[0]).toContain('network.public_top_accounts($1::integer, $2::text, $3::integer)')
    expect(mockClientQuery.mock.calls.find((c) => String(c[0]).includes('public_top_accounts'))?.[1]).toEqual([3, null, 8])
    expect(mockClientQuery).toHaveBeenCalledWith(expect.stringContaining('statement_timeout = 5000'))
  })

  it('une ligne illisible de la base (id X nu, clé inconnue, suivie par personne) ne sort pas', async () => {
    topRows = { '3': [{ ...dora, person_key: '1234567890123' }, { ...dora, person_key: 'b:did:plc:x' }, { ...lemonde, followers: 0 }, lemonde] }
    const res = await call(card, { community: '3' })
    expect(res.data.influencers.map((i: { key: string }) => i.key)).toEqual(['x:1234567890123'])
    expectNothingPersonal(res.data)
  })

  it('une sous-communauté de la communauté : sa taille (route des sous-communautés) et ses comptes influents', async () => {
    topRows = { '3.1': [dora] }
    const res = await call(card, { community: '3', sub: '3.1' })
    expect(res.status).toBe(200)
    expect(res.data).toMatchObject({ community: 3, sub: '3.1', size: 5000 })
    expect(res.data.influencers).toHaveLength(1)
    expect(mockClientQuery.mock.calls.find((c) => String(c[0]).includes('public_top_accounts'))?.[1]).toEqual([3, '3.1', 8])
  })

  it('400 : communauté hors du catalogue, sous-communauté d’une autre ou inconnue, paramètre en trop — sans lire la base', async () => {
    for (const params of <Record<string, string>[]>[{}, { community: '9' }, { community: 'a' }, { community: '3', sub: '5.1' }, { community: '3', sub: '3.9' }, { community: '3', sub: 'x' }, { community: '3', v: '7' }]) {
      const res = await call(card, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('142 absente (42883) ou délai dépassé : la fiche part sans comptes influents, un avertissement', async () => {
    topError = Object.assign(new Error('function does not exist'), { code: '42883' })
    let res = await call(card, { community: '3' })
    expect(res.status).toBe(200)
    expect(res.data.influencers).toEqual([])
    topError = Object.assign(new Error('canceling statement'), { code: '57014' })
    res = await call(card, { community: '5' })
    expect(res.status).toBe(200)
    expect(res.data.influencers).toEqual([])
    expect(mockLogWarning).toHaveBeenCalledTimes(2)
    // Une lecture en échec n'est pas gardée : la prochaine fiche relit la base.
    expect(mockRedisSet).not.toHaveBeenCalled()
  })

  it('Redis : 5 minutes, une clé par version et par cible, sans membre ; un retrait de consentement disparaît à la relecture', async () => {
    topRows = { '3': [dora, lemonde] }
    await call(card, { community: '3' })
    expect(mockRedisSet).toHaveBeenCalledWith('discover:influencers:7:3', expect.any(String), 300)
    // Dora retire « Visibilité sur le graphe » : la fonction ne la rend plus (consentement relu à chaque appel).
    topRows = { '3': [lemonde] }
    expect((await call(card, { community: '3' })).data.influencers).toHaveLength(2) // encore en cache (5 min au plus)
    redisStore.clear() // les 5 minutes passées
    const res = await call(card, { community: '3' })
    expect(res.data.influencers.map((i: { key: string }) => i.key)).toEqual(['x:1234567890123'])
  })
})

describe('GET /api/discover/cards', () => {
  it('une carte par communauté, triée par taille, chacune avec ses comptes influents — rien de personnel', async () => {
    topRows = { '5': [{ person_key: 'x:1234567890123', name: 'Le Monde', handle: 'lemonde', handle_network: 'twitter', avatar_url: null, followers: 4 }] }
    const res = await call(cards)
    expect(res.status).toBe(200)
    expect(res.data.version).toEqual({ id: 7 })
    expect(res.data.cards.map((c: { community: number }) => c.community)).toEqual([3, 5, 0])
    expect(res.data.cards[1].influencers).toHaveLength(1)
    expect(res.data.cards[0]).toEqual({ community: 3, size: 42931, influencers: [] })
    expectNothingPersonal(res.data)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=120')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
  })

  it('400 avec un paramètre ; 503 sans version en cours', async () => {
    expect((await call(cards, { community: '3' })).status).toBe(400)
    mockCommunities.mockResolvedValueOnce(null)
    const res = await call(cards)
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })
})

describe('GET /api/discover/search', () => {
  const row = { person_key: 'x:1234567890123', name: 'Le Monde', handle: 'lemonde.fr', handle_network: 'bluesky', avatar_url: 'https://cdn.example/lm.jpg', community: 5 }

  it('les personnes morales placées, 20 candidats demandés à la base, private no-store, noindex', async () => {
    searchRows = [row, { ...row, person_key: `i:${OTHER}`, name: 'Radio France', handle: null, handle_network: null, avatar_url: null, community: '3' }]
    const res = await call(search, { q: "l'monde" })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({
      accounts: [
        { key: 'x:1234567890123', name: 'Le Monde', handle: 'lemonde.fr', handleNetwork: 'bluesky', avatarUrl: 'https://cdn.example/lm.jpg', community: 5 },
        { key: `i:${OTHER}`, name: 'Radio France', handle: null, handleNetwork: null, avatarUrl: null, community: 3 },
      ],
    })
    expectNothingPersonal(res.data)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    expect(sentSql()[0]).toContain('network.public_accounts_search($1::text, $2::integer)')
    expect(mockClientQuery.mock.calls.find((c) => String(c[0]).includes('public_accounts_search'))?.[1]).toEqual(["l'monde", DISCOVER_SEARCH_CANDIDATES])
  })

  it('le @ initial est retiré ; une ligne sans place ou à clé illisible ne sort pas', async () => {
    searchRows = [row, { ...row, community: null }, { ...row, person_key: '1234567890123' }]
    const res = await call(search, { q: '@lemonde' })
    expect(res.data.accounts).toHaveLength(1)
    expect(mockClientQuery.mock.calls.find((c) => String(c[0]).includes('public_accounts_search'))?.[1]).toEqual(['lemonde', DISCOVER_SEARCH_CANDIDATES])
  })

  it('4 au plus, le nom affiché le plus court d’abord ; à longueur égale, l’ordre de la base (26/11)', async () => {
    const named = (name: string, n: number) => ({ ...row, person_key: `x:${1234567890100 + n}`, name })
    // L'ordre de la base (142) : un nom qui commence par la saisie, puis le degré du nœud.
    searchRows = [named('Le Monde diplomatique', 1), named('Monde Afrique', 2), named('Le Monde', 3), named('MondeTV', 4), named('Mondes', 5), named('Monde.fr', 6)]
    const res = await call(search, { q: 'monde' })
    expect(DISCOVER_SEARCH_LIMIT).toBe(4)
    expect(res.data.accounts.map((a: { name: string }) => a.name)).toEqual(['Mondes', 'MondeTV', 'Le Monde', 'Monde.fr'])
  })

  it('400 : saisie absente, trop courte, trop longue, paramètre en trop — sans lire la base', async () => {
    for (const params of <Record<string, string>[]>[{}, { q: '' }, { q: 'ab' }, { q: '@ab' }, { q: 'a'.repeat(65) }, { q: 'monde', list: 'all' }]) {
      const res = await call(search, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('22023 (saisie refusée après normalisation) → 400 ; délai dépassé ou 142 absente → 503', async () => {
    searchError = Object.assign(new Error('query length'), { code: '22023' })
    expect((await call(search, { q: '   x  ' + 'y' })).status).toBe(400)
    searchError = Object.assign(new Error('canceling statement'), { code: '57014' })
    expect((await call(search, { q: 'monde' })).status).toBe(503)
    searchError = Object.assign(new Error('function does not exist'), { code: '42883' })
    const res = await call(search, { q: 'monde' })
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
  })
})

describe('GET /api/discover/account', () => {
  it('une personne que la carte nomme (118, 16/11 : aussi un compte influent) : sa position, private no-store, noindex', async () => {
    mockAccount.mockResolvedValue({ version: VERSION, account: { key: `i:${IDENTITY}`, name: 'Prof. Martin', x: 0.123457, y: 0.5, community: 3 } })
    const res = await call(account, { v: '7', key: `i:${IDENTITY}` })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({ version: VERSION, account: { key: `i:${IDENTITY}`, name: 'Prof. Martin', x: 0.123457, y: 0.5, community: 3 } })
    expectNothingPersonal(res.data)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    // Le filtre des noms de la carte (118), sans membre : la même fonction que la carte connectée.
    expect(mockAccount).toHaveBeenCalledWith(`i:${IDENTITY}`)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('tout ce que la carte ne nomme pas (non consentant, inconnu, 118 absente, aucune version) : le même 404', async () => {
    mockAccount.mockResolvedValue(null)
    for (const key of [`i:${IDENTITY}`, 'x:42']) {
      const res = await call(account, { v: '7', key })
      expect(res.status).toBe(404)
      expect(res.data).toEqual({ error: 'No map position for this account', code: 'ERR_GRAPH_NODE_NOT_FOUND' })
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    }
  })

  it('400 : clé mal formée, version absente, paramètre en trop (mine=1 compris) — sans lire la base', async () => {
    for (const params of <Record<string, string>[]>[{ v: '7' }, { v: '7', key: '1234567890' }, { v: '7', key: 'i:pas-un-uuid' }, { key: 'x:1' }, { v: '7', key: 'x:1', mine: '1' }]) {
      const res = await call(account, params)
      expect(res.status, JSON.stringify(params)).toBe(400)
    }
    expect(mockAccount).not.toHaveBeenCalled()
  })

  it('délai dépassé : 503', async () => {
    const { ApiError } = await import('@/lib/api-errors')
    mockAccount.mockRejectedValue(new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Graph map account took too long'))
    const res = await call(account, { v: '7', key: 'x:42' })
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })
})

describe('GET /api/discover/profile', () => {
  it('une personne de la carte : nom, photo, communauté, sous-communauté, réseaux — jamais un pseudo (144), private no-store, noindex', async () => {
    profileRows = [{ person_key: 'x:1234567890123', name: ' Le Monde ', avatar_url: 'https://cdn.bsky.app/a.jpg', community: 5, sub_community: '5.2', networks: ['twitter', 'bluesky', 'linkedin', 'bluesky'] }]
    const res = await call(profile, { key: 'x:1234567890123' })
    expect(res.status).toBe(200)
    expect(res.data).toEqual({
      profile: { key: 'x:1234567890123', name: 'Le Monde', avatarUrl: 'https://cdn.bsky.app/a.jpg', community: 5, sub: '5.2', networks: ['twitter', 'bluesky'] },
    })
    expectNothingPersonal(res.data)
    expect(JSON.stringify(res.data)).not.toMatch(/handle|username|accountId/)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    expect(sentSql()[0]).toContain('network.public_profile($1::text)')
  })

  it('tout ce que la carte ne nomme pas (non consentant, inconnu, autre clé rendue), 144 absente : le même 404', async () => {
    const replies: Reply[] = []
    profileRows = []
    replies.push(await call(profile, { key: `i:${IDENTITY}` }))
    profileRows = [{ person_key: `i:${OTHER}`, name: 'Autre', avatar_url: null, community: 3, sub_community: null, networks: ['twitter'] }]
    replies.push(await call(profile, { key: `i:${IDENTITY}` }))
    profileRows = []
    profileError = Object.assign(new Error('function does not exist'), { code: '42883' })
    replies.push(await call(profile, { key: 'x:42' }))
    for (const res of replies) {
      expect(res.status).toBe(404)
      expect(res.data).toEqual({ error: 'No public profile for this account', code: 'ERR_GRAPH_NODE_NOT_FOUND' })
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    }
  })

  it('400 : clé absente ou mal formée, paramètre en trop — sans lire la base ; délai dépassé : 503', async () => {
    for (const params of <Record<string, string>[]>[{}, { key: '1234567890' }, { key: 'i:pas-un-uuid' }, { key: 'x:1', v: '7' }]) {
      expect((await call(profile, params)).status, JSON.stringify(params)).toBe(400)
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
    profileError = Object.assign(new Error('canceling statement'), { code: '57014' })
    const res = await call(profile, { key: 'x:42' })
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })
})
