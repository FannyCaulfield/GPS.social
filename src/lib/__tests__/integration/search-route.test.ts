import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/search (Recherche v3, S3, S4 et S6). Route, service et quota réels ; middleware, repository, Redis
 * et logger mockés (`TEST_SKIP_DB=1`). Les fonctions SQL (migrations 064 et 066) et le chemin du
 * repository sont testés sur vraie base dans pg-search-accounts.test.ts et pg-search-ranking.test.ts ; l'entrée `searchAccount` de
 * POST /api/follow-jobs dans follow-jobs-route.test.ts.
 */

const mockSearchAccounts = vi.fn()
const mockSearchRanking = vi.fn()
const mockCommunitySizes = vi.fn()
const mockHidden = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockRedisIncr = vi.fn()
const mockRedisExpire = vi.fn()
const mockLogError = vi.fn()
const mockLogWarning = vi.fn()
const mockLinkedin = vi.fn()
const mockMemberYoutube = vi.fn()
const mockChannels = vi.fn()
const mockPlaces = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({
  pgSearchRepository: { searchAccounts: mockSearchAccounts, searchRanking: mockSearchRanking, communitySizes: mockCommunitySizes },
}))
vi.mock('@/lib/repositories/network/pg-member-youtube-repository', () => ({
  pgMemberYoutubeRepository: { findByIdentities: mockMemberYoutube },
}))
vi.mock('@/lib/repositories/network/pg-member-linkedin-repository', () => ({
  pgMemberLinkedinRepository: { findByIdentities: mockLinkedin },
}))
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({
  pgVideoAuthorRepository: { findChannelsByTwitterIds: mockChannels },
}))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet, incr: mockRedisIncr, expire: mockRedisExpire } }))
// Le catalogue de la version en cours (C6) : les noms des communautés, en français et en anglais.
vi.mock('@/lib/services/communityCatalogService', () => ({
  communityCatalogService: {
    current: async () => ({
      version: 3,
      communities: [
        { id: 1, name: { fr: 'Climat & science', en: 'Climate & science' }, hue: 1 },
        { id: 6, name: { fr: 'Médias français', en: 'French media' }, hue: 6 },
        { id: 7, name: { fr: 'Recherche', en: 'Research' }, hue: 7 },
      ],
    }),
    hidden: () => mockHidden(),
  },
}))
vi.mock('@/lib/services/graphMapService', () => ({
  graphMapService: { currentVersion: async () => ({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' }), searchAccounts: mockPlaces },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: mockLogError, logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'

const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function search(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/search/route')
  return (GET as any)(request(params), {}, session)
}

/** Ce que rend le repository : les lignes, et si mes suivis sont connus. */
const found = (rows: unknown[] = [], followingKnown = true) => ({ rows, followingKnown })

const row = (over: Record<string, unknown> = {}) => ({
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Martin', avatar_url: null, community: 3, relation: null,
  accounts: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:m', handle: 'martin.bsky.social', instance: null, status: 'available' }] },
  handle: 'martin.bsky.social', handle_network: 'bluesky', level: 'graph', common_relations: 2, sort_key: null, handle_avatar_url: null,
  ...over,
})

/** La clé de tri d'une ligne de « Tous » à champ vide, et le curseur qui la porte. */
const sortKey = (n: number) => `i:${n.toString(16).padStart(32, '0')}`
const cursorFor = (key: string) => Buffer.from(JSON.stringify({ v: 1, k: key }), 'utf8').toString('base64url')
const pageRows = (count: number, from = 1) => Array.from({ length: count }, (_, index) =>
  row({ person_key: `i:p${from + index}`, sort_key: sortKey(from + index) }))

beforeEach(() => {
  vi.clearAllMocks()
  mockSearchAccounts.mockResolvedValue(found())
  mockSearchRanking.mockResolvedValue([])
  mockCommunitySizes.mockResolvedValue(new Map([[1, 1200], [7, 300]]))
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
  mockRedisIncr.mockResolvedValue(1)
  mockRedisExpire.mockResolvedValue(true)
  mockLinkedin.mockResolvedValue([])
  mockMemberYoutube.mockResolvedValue([])
  mockChannels.mockResolvedValue([])
  mockPlaces.mockResolvedValue({ version: 3, authors: {} })
  mockHidden.mockResolvedValue(new Set<number>())
})

describe('GET /api/search', () => {
  it('401 sans session, sans toucher la base', async () => {
    const res = await search({ list: 'all' }, { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockSearchAccounts).not.toHaveBeenCalled()
  })

  it('400 : liste absente ou inconnue, saisie trop courte ou trop longue, caractère de contrôle, limite, paramètre inconnu — `seed` compris (S6), curseur illisible ou hors de « Tous » à champ vide', async () => {
    for (const params of [
      {},
      { list: 'everyone' },
      { list: 'all', q: 'ab' },
      { list: 'all', q: '@ab' },
      { list: 'all', q: 'a'.repeat(65) },
      { list: 'all', q: 'mar\u0000tin' },
      { list: 'all', q: 'mar\ntin' },
      // S6 : la graine est choisie par le serveur, le paramètre n'existe plus.
      { list: 'all', seed: '42' },
      { list: 'all', seed: '0' },
      { list: 'all', cursor: 'a=b' },
      { list: 'all', cursor: 'bm9u' },
      { list: 'all', cursor: cursorFor('i:abc') },
      { list: 'linked', cursor: cursorFor(sortKey(1)) },
      { list: 'popular', cursor: cursorFor(sortKey(1)) },
      { list: 'all', q: 'martin', cursor: cursorFor(sortKey(1)) },
      { list: 'all', limit: '0' },
      { list: 'all', limit: '21' },
      { list: 'all', user: IDENTITY },
    ] as Record<string, string>[]) {
      const res = await search(params)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockSearchAccounts).not.toHaveBeenCalled()
    // Un appel refusé ne compte pas dans le quota.
    expect(mockRedisIncr).not.toHaveBeenCalled()
  })

  it('les icônes LinkedIn (membre, 101) et YouTube (personne morale, 094) sur les lignes : le réseau seul, jamais le nom ni l’adresse', async () => {
    const legal = row({ person_key: 'x:1994321', identity_id: null, level: 'legal', name: 'FRANCE 24', follow: null,
      accounts: [{ network: 'twitter', accountId: '1994321', handle: 'FRANCE24', instance: null, followedViaGps: false }], handle: 'FRANCE24', handle_network: 'twitter' })
    const other = row({ person_key: 'i:other', identity_id: '00000000-0000-4000-8000-000000000002' })
    mockSearchAccounts.mockResolvedValue(found([row(), legal, other]))
    mockLinkedin.mockResolvedValue([{ identity_id: IDENTITY, name: 'Martin Dupont', profile_slug: 'martin-dupont' }])
    mockChannels.mockResolvedValue([{ channel_id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', title: 'FRANCE 24', twitter_id: '1994321' }])
    const res = await search({ list: 'all' })
    expect(res.data.accounts.map((a: any) => a.networks)).toEqual([['bluesky', 'linkedin'], ['twitter', 'youtube'], ['bluesky']])
    expect(mockLinkedin).toHaveBeenCalledWith([IDENTITY, '00000000-0000-4000-8000-000000000002'])
    expect(mockChannels).toHaveBeenCalledWith(['1994321'])
    const body = JSON.stringify(res.data)
    for (const leak of ['Martin Dupont', 'martin-dupont', 'UCQfwfsi5VrQ8yKZ-UWmAEFg']) expect(body).not.toContain(leak)
  })

  it('03/11 : l’icône YouTube d’un membre dont la chaîne a des vidéos ; rien de la chaîne sur la ligne', async () => {
    mockSearchAccounts.mockResolvedValue(found([row()]))
    mockMemberYoutube.mockResolvedValue([{ identity_id: IDENTITY, channel_id: 'UCcvIHgbfm5QDjdvGgE6Tjcw', custom_url: '@florafougeard1408', title: 'Flora', video_count: '4' }])
    const res = await search({ list: 'all' })
    expect(res.data.accounts[0].networks).toEqual(['bluesky', 'youtube'])
    const body = JSON.stringify(res.data)
    for (const leak of ['UCcvIHgbfm5QDjdvGgE6Tjcw', '@florafougeard1408']) expect(body).not.toContain(leak)
  })

  it('icônes illisibles : les lignes partent sans elles, avertissement au journal', async () => {
    mockSearchAccounts.mockResolvedValue(found([row()]))
    mockLinkedin.mockRejectedValue(new Error('function network.member_linkedin(uuid[]) does not exist'))
    const res = await search({ list: 'all' })
    expect(res.data.accounts[0].networks).toEqual(['bluesky'])
    expect(mockLogWarning).toHaveBeenCalled()
  })

  it('champ vide : la liste de la chip, 20 lignes au plus, aucune graine envoyée à la base, aucune communauté', async () => {
    const res = await search({ list: 'all' })
    expect(res.status).toBeUndefined()
    // « Tous » à champ vide : une ligne de plus que la page, pour savoir s'il y a une suite.
    expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'all', null, 21, null, null)
    expect(res.data).toEqual({ list: 'all', query: '', accounts: [], communities: [], followingKnown: true, nextCursor: null })
    expect(mockSearchRanking).not.toHaveBeenCalled()
    expect(mockCommunitySizes).not.toHaveBeenCalled()

    await search({ list: 'linked', q: '', limit: '5' })
    expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'linked', null, 5, null, null)
  })

  it('159 (05/12) : un compte d’une communauté masquée ne sort que si je le suis (pas s’il me suit seulement) ; le curseur ne bouge pas', async () => {
    mockHidden.mockResolvedValue(new Set([3]))
    mockSearchAccounts.mockResolvedValue(found([
      row({ person_key: 'i:p1', sort_key: sortKey(1), community: 7 }),
      row({ person_key: 'i:p2', sort_key: sortKey(2), community: 3 }),
      row({ person_key: 'i:p3', sort_key: sortKey(3), community: 3, relation: 'following' }),
      row({ person_key: 'i:p4', sort_key: sortKey(4), community: null }),
      row({ person_key: 'i:p5', sort_key: sortKey(5), community: 3, relation: 'follows_you' }),
      row({ person_key: 'i:p6', sort_key: sortKey(6), community: 3, relation: 'mutual' }),
    ]))
    const res = await search({ list: 'all', limit: '3' })
    expect(res.data.accounts.map((a: { id: string }) => a.id)).toEqual(['i:p1', 'i:p3'])
    expect(res.data.nextCursor).toBe(cursorFor(sortKey(3)))
    // avec une saisie aussi
    const typed = await search({ list: 'all', q: 'martin' })
    expect(typed.data.accounts.map((a: { id: string }) => a.id)).toEqual(['i:p1', 'i:p3', 'i:p4', 'i:p6'])
    // catalogue illisible : rien n'est retiré
    mockHidden.mockRejectedValue(new Error('redis down'))
    expect((await search({ list: 'all', q: 'martin' })).data.accounts).toHaveLength(6)
  })

  describe('« Tous » au défilement, borné (S6)', () => {
    it('une page pleine et une suite : 20 lignes, `nextCursor` = la clé de tri de la 20e', async () => {
      mockSearchAccounts.mockResolvedValue(found(pageRows(21)))
      const res = await search({ list: 'all' })
      expect(res.data.accounts).toHaveLength(20)
      expect(res.data.accounts[19].id).toBe('i:p20')
      expect(res.data.nextCursor).toBe(cursorFor(sortKey(20)))
      expect(res.data.nextCursor).not.toMatch(/=|--/)
    })

    it('la page suivante : la clé du curseur part à la base, qui choisit la graine et tient le plafond', async () => {
      mockSearchAccounts.mockResolvedValue(found(pageRows(21, 21)))
      const res = await search({ list: 'all', cursor: cursorFor(sortKey(20)) })
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'all', null, 21, null, sortKey(20))
      expect(res.data.accounts.map((a: { id: string }) => a.id)).toEqual(Array.from({ length: 20 }, (_, i) => `i:p${21 + i}`))
      expect(res.data.nextCursor).toBe(cursorFor(sortKey(40)))
    })

    it('dernière page (la base ne rend rien au-delà de 100) : pas de `nextCursor`', async () => {
      mockSearchAccounts.mockResolvedValue(found(pageRows(20, 81)))
      const res = await search({ list: 'all', cursor: cursorFor(sortKey(80)) })
      expect(res.data.accounts).toHaveLength(20)
      expect(res.data.nextCursor).toBeNull()

      mockSearchAccounts.mockResolvedValue(found([]))
      const after = await search({ list: 'all', cursor: cursorFor(sortKey(100)) })
      expect(after.data.accounts).toEqual([])
      expect(after.data.nextCursor).toBeNull()
    })

    it('une personne morale sans identité en fin de page : son curseur `x:`', async () => {
      const key = `x:${'a'.repeat(32)}`
      mockSearchAccounts.mockResolvedValue(found([...pageRows(1), row({ person_key: 'x:123', identity_id: null, sort_key: key }), ...pageRows(1, 3)]))
      const res = await search({ list: 'all', limit: '2' })
      expect(res.data.nextCursor).toBe(cursorFor(key))
      await search({ list: 'all', limit: '2', cursor: res.data.nextCursor })
      expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'all', null, 3, null, key)
    })

    it('avec une saisie ou sous un filtre : une seule page, jamais de `nextCursor`', async () => {
      mockSearchAccounts.mockResolvedValue(found(pageRows(20)))
      const typed = await search({ list: 'all', q: 'martin' })
      expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'all', 'martin', 20, null, null)
      expect(typed.data.nextCursor).toBeNull()
      const linked = await search({ list: 'linked' })
      expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'linked', null, 20, null, null)
      expect(linked.data.nextCursor).toBeNull()
    })

    it('un curseur refusé par la base (22023) : 400', async () => {
      mockSearchAccounts.mockRejectedValueOnce(Object.assign(new Error('search: invalid cursor'), { code: '22023' }))
      const res = await search({ list: 'all', cursor: cursorFor(sortKey(1)) })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })
  })

  describe('quota : 100 recherches avec une saisie par jour (S6)', () => {
    it('un appel avec une saisie compte, quelle que soit la chip ; un appel à champ vide ne compte pas', async () => {
      await search({ list: 'all' })
      await search({ list: 'popular' })
      await search({ list: 'all', cursor: cursorFor(sortKey(20)) })
      expect(mockRedisIncr).not.toHaveBeenCalled()

      for (const list of ['all', 'relevant', 'popular', 'linked']) await search({ list, q: 'martin' })
      expect(mockRedisIncr).toHaveBeenCalledTimes(4)
      expect(mockRedisIncr.mock.calls[0][0]).toMatch(/^search:quota:user-1:\d{8}$/)
    })

    it('la 100e passe ; la 101e : 429 ERR_SEARCH_DAILY_QUOTA avec `retryAfter`, sans lire la base, alerte au journal', async () => {
      mockRedisIncr.mockResolvedValue(100)
      const last = await search({ list: 'all', q: 'martin' })
      expect(last.status).toBeUndefined()
      expect(mockSearchAccounts).toHaveBeenCalledTimes(1)

      mockRedisIncr.mockResolvedValue(101)
      const refused = await search({ list: 'all', q: 'martin' })
      expect(refused.status).toBe(429)
      expect(refused.data.code).toBe('ERR_SEARCH_DAILY_QUOTA')
      expect(refused.data.retryAfter).toBeGreaterThan(0)
      expect(refused.data.retryAfter).toBeLessThanOrEqual(24 * 3600)
      expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
      expect(mockLogWarning.mock.calls.some(call => call.includes('Daily search quota reached'))).toBe(true)
    })

    it('quota atteint : « Tous » à champ vide reste servi', async () => {
      mockRedisIncr.mockResolvedValue(500)
      expect((await search({ list: 'all', q: 'martin' })).status).toBe(429)
      const browse = await search({ list: 'all' })
      expect(browse.status).toBeUndefined()
      expect(browse.data.list).toBe('all')
    })

    it('Redis en panne (incr rend null) : la recherche continue', async () => {
      mockRedisIncr.mockResolvedValue(null)
      const res = await search({ list: 'all', q: 'martin' })
      expect(res.status ?? 200).toBe(200)
      expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
    })

    it('le code est déclaré, de famille `back` (pas de « Réessayer »), avec ses textes fr et en', async () => {
      const { API_ERROR_CODES } = await import('@/lib/api-errors')
      const { ERROR_RECOVERY } = await import('@/lib/api-errors-recovery')
      expect(API_ERROR_CODES).toContain('ERR_SEARCH_DAILY_QUOTA')
      expect(ERROR_RECOVERY.ERR_SEARCH_DAILY_QUOTA).toBe('back')
    })
  })

  it('la personne vient de la session ; la saisie part nettoyée ; la ligne ne rend que ce qu’elle affiche (S8)', async () => {
    mockSearchAccounts.mockResolvedValue(found([row({ avatar_url: 'https://cdn.bsky.app/img/avatar/plain/did:plc:m/cid@jpeg' })]))
    const res = await search({ list: 'all', q: ' @Martin ' })
    expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'all', 'Martin', 20, null, null)
    expect(res.data.query).toBe('Martin')
    expect(res.data.accounts).toEqual([{
      id: `i:${IDENTITY}`, identityId: IDENTITY, handle: 'martin.bsky.social', handleNetwork: 'bluesky', name: null,
      avatarUrl: null, community: 3, relation: null, level: 'graph', networks: ['bluesky'],
    }])
    // Ni compte, ni cible de suivi, ni « Communs », ni l'avatar que la base rend pour la carte.
    const sent = JSON.stringify(res.data)
    for (const leak of ['did:plc:m', 'accountId', 'targets', 'commonRelations', 'cdn.bsky.app']) expect(sent).not.toContain(leak)
  })

  it('une apostrophe, des tirets ou un `=` sont une saisie comme une autre', async () => {
    for (const q of ["o'brien", 'd’alembert', 'jean--pierre', 'xn--caf-dma.example', 'a=b']) {
      const res = await search({ list: 'all', q })
      expect(res.status ?? 200).toBe(200)
      expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'all', q, 20, null, null)
    }
  })

  it('personne morale sans identité : `identityId` null, son nom, son pseudo X', async () => {
    mockSearchAccounts.mockResolvedValue(found([row({
      person_key: 'x:123', identity_id: null, handle: 'LeMedia', handle_network: 'twitter', level: 'legal', common_relations: null,
      follow: { identityId: null, nodeId: '123', targets: [] },
    })]))
    const res = await search({ list: 'all', q: 'media' })
    expect(res.data.accounts[0]).toMatchObject({ id: 'x:123', identityId: null, name: 'Martin', handle: 'LeMedia', handleNetwork: 'twitter', level: 'legal' })
  })

  describe('`popular` et `relevant` (S4)', () => {
    const A = '00000000-0000-4000-8000-00000000000a'
    const B = '00000000-0000-4000-8000-00000000000b'
    const C = '00000000-0000-4000-8000-00000000000c'
    const person = (identity: string) => row({ person_key: `i:${identity}`, identity_id: identity })
    const legal = (xId: string) => row({ person_key: `x:${xId}`, identity_id: null, handle_network: 'twitter', level: 'legal' })
    const rankings = (popular: string[], relevant: string[]) =>
      mockSearchRanking.mockImplementation(async (_user: string, list: string) => (list === 'popular' ? popular : relevant))

    it('`popular` : la tête part à la base ; ses lignes reviennent dans l’ordre du classement, comptes X seuls mêlés, 20 au plus', async () => {
      const head = ['x:1', `i:${A}`, 'x:2', `i:${B}`]
      rankings(head, [])
      // La base rend les suivables, puis les comptes X seuls.
      mockSearchAccounts.mockResolvedValue(found([person(A), person(B), legal('1'), legal('2')]))
      const res = await search({ list: 'popular' })
      expect(mockSearchRanking).toHaveBeenCalledTimes(1)
      expect(mockSearchRanking).toHaveBeenCalledWith('user-1', 'popular')
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'popular', null, 20, head, null)
      expect(res.data.accounts.map((a: any) => a.id)).toEqual(head)

      const cut = await search({ list: 'popular', limit: '3' })
      expect(cut.data.accounts.map((a: any) => a.id)).toEqual(head.slice(0, 3))
    })

    it('`relevant` : jamais un compte de la tête de `popular` — les deux listes sont disjointes', async () => {
      rankings([`i:${A}`, 'x:1'], [`i:${C}`, `i:${A}`, `i:${B}`])
      mockSearchAccounts.mockResolvedValue(found([person(C), person(B)]))
      const res = await search({ list: 'relevant', q: 'martin' })
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', 'martin', 20, [`i:${C}`, `i:${B}`], null)
      expect(res.data.accounts.map((a: any) => a.id)).toEqual([`i:${C}`, `i:${B}`])
    })

    it('`relevant` : même gardé en cache avant un changement de tête, il perd la tête du moment', async () => {
      // « Pertinent » en cache contient A ; la tête de « Populaire », recalculée depuis, aussi.
      mockRedisGet.mockImplementation(async (key: string) =>
        key === 'search:ranking:relevant:user-1' ? JSON.stringify([`i:${A}`, `i:${B}`]) : null)
      rankings([`i:${A}`], ['jamais lu'])
      await search({ list: 'relevant' })
      expect(mockSearchRanking).toHaveBeenCalledTimes(1)
      expect(mockSearchRanking).toHaveBeenCalledWith('user-1', 'popular')
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', null, 20, [`i:${B}`], null)
    })

    describe('`relevant` à champ vide : la tête du classement d’abord (charge, 14/12)', () => {
      const ids = (n: number, from = 0) =>
        Array.from({ length: n }, (_, i) => `i:00000000-0000-4000-8000-${String(from + i).padStart(12, '0')}`)
      const rowsFor = (keys: string[]) => keys.map((key) => person(key.slice(2)))

      it('page à 3 lignes : les 50 premières clés seulement, une lecture', async () => {
        const ranking = ids(300)
        rankings([], ranking)
        mockSearchAccounts.mockResolvedValue(found(rowsFor(ranking.slice(0, 3))))
        const res = await search({ list: 'relevant', limit: '3' })
        expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
        expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', null, 3, ranking.slice(0, 50), null)
        expect(res.data.accounts.map((a: any) => a.id)).toEqual(ranking.slice(0, 3))
      })

      it('« Tout voir » (20 lignes) : les 200 premières clés', async () => {
        const ranking = ids(500)
        rankings([], ranking)
        mockSearchAccounts.mockResolvedValue(found(rowsFor(ranking.slice(0, 20))))
        await search({ list: 'relevant' })
        expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
        expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', null, 20, ranking.slice(0, 200), null)
      })

      it('la tête rend moins que la limite : relue avec le classement entier, même liste qu’avant', async () => {
        const ranking = ids(300)
        rankings([], ranking)
        const late = [ranking[0], ranking[120], ranking[250]]
        mockSearchAccounts
          .mockResolvedValueOnce(found(rowsFor([ranking[0]])))
          .mockResolvedValueOnce(found(rowsFor(late)))
        const res = await search({ list: 'relevant', limit: '3' })
        expect(mockSearchAccounts).toHaveBeenCalledTimes(2)
        expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', 'relevant', null, 3, ranking, null)
        expect(res.data.accounts.map((a: any) => a.id)).toEqual(late)
      })

      it('classement plus court que la tête, ou une saisie : le classement entier, une lecture', async () => {
        const short = ids(30)
        rankings([], short)
        mockSearchAccounts.mockResolvedValue(found([]))
        await search({ list: 'relevant', limit: '3' })
        expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
        expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', null, 3, short, null)

        mockSearchAccounts.mockClear()
        mockRedisGet.mockResolvedValue(null)
        const ranking = ids(300)
        rankings([], ranking)
        await search({ list: 'relevant', q: 'martin' })
        expect(mockSearchAccounts).toHaveBeenCalledTimes(1)
        expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', 'martin', 20, ranking, null)
      })
    })

    it('cache : l’ordre seulement, 5 minutes, une clé pour tout le monde (`popular`) et une par personne (`relevant`)', async () => {
      rankings(['x:1'], [`i:${B}`])
      await search({ list: 'relevant' })
      expect(mockRedisSet).toHaveBeenCalledWith('search:ranking:popular', JSON.stringify(['x:1']), 300)
      expect(mockRedisSet).toHaveBeenCalledWith('search:ranking:relevant:user-1', JSON.stringify([`i:${B}`]), 300)

      // Classement en cache : il n'est pas recalculé, mais les lignes (donc les droits) sont relues.
      mockSearchRanking.mockClear()
      mockSearchAccounts.mockClear()
      mockRedisGet.mockImplementation(async (key: string) => (key === 'search:ranking:popular' ? JSON.stringify(['x:1', `i:${A}`]) : null))
      mockSearchAccounts.mockResolvedValue(found([legal('1')]))
      const res = await search({ list: 'popular' })
      expect(mockSearchRanking).not.toHaveBeenCalled()
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'popular', null, 20, ['x:1', `i:${A}`], null)
      // A n'est plus montrable : la base ne la rend pas, elle n'est pas dans la réponse.
      expect(res.data.accounts.map((a: any) => a.id)).toEqual(['x:1'])
    })

    it('cache illisible ou Redis en panne (get rend null, set rend false) : le classement est recalculé', async () => {
      rankings(['x:1'], [])
      mockRedisGet.mockResolvedValue('pas du json')
      mockRedisSet.mockResolvedValue(false)
      mockSearchAccounts.mockResolvedValue(found([legal('1')]))
      const res = await search({ list: 'popular' })
      expect(res.status ?? 200).toBe(200)
      expect(mockSearchRanking).toHaveBeenCalledWith('user-1', 'popular')
      expect(res.data.accounts).toHaveLength(1)
    })

    it('`followingKnown` : false quand on ne connaît aucun suivi — `relevant` vide faute de suivis', async () => {
      mockSearchAccounts.mockResolvedValue(found([], false))
      const res = await search({ list: 'relevant' })
      expect(res.data).toEqual({ list: 'relevant', query: '', accounts: [], communities: [], followingKnown: false, nextCursor: null })
      // Un classement vide part tel quel : la base rafraîchit quand même mes suivis.
      expect(mockSearchAccounts).toHaveBeenCalledWith('user-1', 'relevant', null, 20, [], null)
    })

    it('la page du champ vide (07/12) : « À découvrir » et « Les plus suivis » à `limit=3`, le contrat réduit, sans quota ni communauté ni suite', async () => {
      rankings(['x:1', `i:${A}`, `i:${B}`, `i:${C}`], [`i:${C}`, `i:${B}`, `i:${A}`])
      mockSearchAccounts.mockImplementation(async (_user: string, _list: string, _q: unknown, _limit: number, keys: string[]) =>
        found(keys.map((key) => (key.startsWith('x:') ? legal(key.slice(2)) : person(key.slice(2))))))
      for (const list of ['relevant', 'popular']) {
        const res = await search({ list, limit: '3' })
        expect(mockSearchAccounts).toHaveBeenLastCalledWith('user-1', list, null, 3, expect.any(Array), null)
        expect(res.data.accounts.length).toBeLessThanOrEqual(3)
        expect(res.data.nextCursor).toBeNull()
        expect(res.data.communities).toEqual([])
        // Ni compte, ni cible de suivi, ni « Communs » : ce que `toSearchAccount` garde, rien de plus.
        for (const entry of res.data.accounts) {
          expect(Object.keys(entry).sort()).toEqual(['avatarUrl', 'community', 'handle', 'handleNetwork', 'id', 'identityId', 'level', 'name', 'networks', 'relation'])
        }
        const sent = JSON.stringify(res.data)
        for (const leak of ['did:plc:m', 'accountId', 'targets', 'commonRelations']) expect(sent).not.toContain(leak)
      }
      // Un appel à champ vide ne compte pas dans le quota des recherches.
      expect(mockRedisIncr).not.toHaveBeenCalled()
    })

    it('délai dépassé pendant le calcul d’un classement : 503', async () => {
      mockSearchRanking.mockRejectedValue(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
      const res = await search({ list: 'popular' })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      expect(mockSearchAccounts).not.toHaveBeenCalled()
    })
  })

  it('communautés : celles dont le libellé matche, en français comme en anglais, avec leur taille ; quelle que soit la chip', async () => {
    const res = await search({ list: 'popular', q: 'science' })
    expect(res.data.communities).toEqual([{ kind: 'community', id: 1, parentId: null, size: 1200 }])
    expect((await search({ list: 'all', q: 'Research' })).data.communities).toEqual([{ kind: 'community', id: 7, parentId: null, size: 300 }])
    expect((await search({ list: 'all', q: 'recherche' })).data.communities).toEqual([{ kind: 'community', id: 7, parentId: null, size: 300 }])
  })

  it('tailles : lues en cache d’abord, écrites pour 1 h par version du graphe (C6) ; aucune lecture quand rien ne matche', async () => {
    await search({ list: 'all', q: 'science' })
    expect(mockCommunitySizes).toHaveBeenCalledTimes(1)
    expect(mockRedisSet).toHaveBeenCalledWith('search:community_sizes:3', JSON.stringify([[1, 1200], [7, 300]]), 3600)

    mockRedisGet.mockResolvedValue(JSON.stringify([[1, 99]]))
    const cached = await search({ list: 'all', q: 'science' })
    expect(cached.data.communities[0].size).toBe(99)
    expect(mockCommunitySizes).toHaveBeenCalledTimes(1)

    await search({ list: 'all', q: 'martin' })
    expect(mockCommunitySizes).toHaveBeenCalledTimes(1)
  })

  it('tailles indisponibles : les communautés partent avec `size: null`, les comptes aussi', async () => {
    mockCommunitySizes.mockRejectedValue(new Error('permission denied'))
    mockSearchAccounts.mockResolvedValue(found([row()]))
    const res = await search({ list: 'all', q: 'science' })
    expect(res.status).toBeUndefined()
    expect(res.data.communities).toEqual([{ kind: 'community', id: 1, parentId: null, size: null }])
    expect(res.data.accounts).toHaveLength(1)
  })

  it('refus de la base (22023) : 400 ; délai dépassé (57014) : 503 ; autre erreur : 500', async () => {
    mockSearchAccounts.mockRejectedValueOnce(Object.assign(new Error('search: query length out of range'), { code: '22023' }))
    const refused = await search({ list: 'all', q: 'martin' })
    expect(refused.status).toBe(400)
    expect(refused.data.code).toBe('ERR_SRV_VALIDATION')

    mockSearchAccounts.mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
    const slow = await search({ list: 'linked' })
    expect(slow.status).toBe(503)
    expect(slow.data.code).toBe('ERR_SRV_UNAVAILABLE')

    mockSearchAccounts.mockRejectedValueOnce(new Error('connection refused'))
    const broken = await search({ list: 'all', q: 'martin' })
    expect(broken.status).toBe(500)
    expect(broken.data.code).toBe('ERR_SRV_INTERNAL')
  })

  it('la saisie n’est jamais journalisée : sa longueur seulement', async () => {
    const q = 'Dupont-Secret'
    mockSearchAccounts.mockRejectedValue(new Error('connection refused'))
    mockCommunitySizes.mockRejectedValue(new Error('down'))
    await search({ list: 'all', q })
    expect(mockLogError).toHaveBeenCalled()
    const logged = JSON.stringify([...mockLogError.mock.calls, ...mockLogWarning.mock.calls].map(call =>
      call.map((arg: unknown) => (arg instanceof Error ? arg.message : arg))))
    expect(logged).not.toContain(q)
    expect(logged).toContain(`"queryLength":${q.length}`)
  })

  describe('positions=1 (desktop, DK7 : les balises de la Recherche sur la carte)', () => {
    it('sans le paramètre : aucune lecture de place, pas de champ `positions`', async () => {
      mockSearchAccounts.mockResolvedValue(found([row()]))
      const res = await search({ list: 'all', q: 'martin' })
      expect(res.status ?? 200).toBe(200)
      expect(mockPlaces).not.toHaveBeenCalled()
      expect('positions' in res.data).toBe(false)
    })

    it('avec : les places des comptes SERVIS (leur clé i: / x:), lues pour la personne ; le quota compte une seule recherche', async () => {
      mockSearchAccounts.mockResolvedValue(found([row(), row({ person_key: 'x:42', identity_id: null, level: 'legal', handle: 'media', handle_network: 'twitter', follow: null })]))
      mockPlaces.mockResolvedValue({ version: 3, authors: { [`i:${IDENTITY}`]: { x: 1.5, y: -2, community: 3, sub: '3.1' } } })
      const res = await search({ list: 'all', q: 'martin', positions: '1' })
      expect(res.status ?? 200).toBe(200)
      expect(mockPlaces).toHaveBeenCalledWith('user-1', [`i:${IDENTITY}`, 'x:42'])
      expect(res.data.positions).toEqual({ version: 3, authors: { [`i:${IDENTITY}`]: { x: 1.5, y: -2, community: 3, sub: '3.1' } } })
      expect(mockRedisIncr).toHaveBeenCalledTimes(1)
    })

    it('à champ vide aussi (« Tous », par pages) : une lecture par page', async () => {
      mockSearchAccounts.mockResolvedValue(found(pageRows(3)))
      const res = await search({ list: 'all', positions: '1' })
      expect(res.status ?? 200).toBe(200)
      expect(mockPlaces).toHaveBeenCalledTimes(1)
      expect(mockPlaces.mock.calls[0][1]).toHaveLength(3)
      expect(mockRedisIncr).not.toHaveBeenCalled()
    })

    it('places illisibles : la liste servie quand même, `positions: null`, un avertissement', async () => {
      mockSearchAccounts.mockResolvedValue(found([row()]))
      mockPlaces.mockRejectedValue(new Error('canceling statement due to statement timeout'))
      const res = await search({ list: 'all', q: 'martin', positions: '1' })
      expect(res.status ?? 200).toBe(200)
      expect(res.data.accounts).toHaveLength(1)
      expect(res.data.positions).toBeNull()
      expect(mockLogWarning).toHaveBeenCalled()
    })

    it('une autre valeur que 1 : 400', async () => {
      const res = await search({ list: 'all', positions: 'true' })
      expect(res.status).toBe(400)
      expect(mockSearchAccounts).not.toHaveBeenCalled()
    })
  })

  it('limite de débit : 120 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/search']).toMatchObject({ windowMs: 5 * 60 * 1000, maxRequests: 120, identifier: 'userId' })
  })
})
