import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { decodeMyNetworkCursor, encodeMyNetworkCursor } from '@/lib/v3/myNetworkCursor'

/**
 * GET /api/my_network — écran Relations v3. Route et service réels ; middleware, repository et
 * logger mockés (`TEST_SKIP_DB=1`). Le calcul SQL (migrations 041 et 045) est testé sur vraie base dans
 * pg-my-network-repository.test.ts.
 */

const mockGetPage = vi.fn()
const mockGetToFollow = vi.fn()
const mockGetToFollowUnlinked = vi.fn()
/** 193 : première page, blocs et chiffres d'un appel ; null = fonction absente, la route reprend les appels d'avant. */
const mockGetToFollowFirst = vi.fn()
const mockWithCounts = vi.fn()
const mockGetRecentFollows = vi.fn()
const mockGetRecentFollowsCount = vi.fn()
const mockGetCommonRelations = vi.fn()
const mockGetFollowersInCommunityPage = vi.fn()
const mockGetFollowersInSubCommunityPage = vi.fn()
const mockClusters = vi.fn()
const mockCatalog = vi.fn()
const mockLinkedin = vi.fn()
const mockMemberYoutube = vi.fn()
const mockChannels = vi.fn()
/** new_count renvoyé par la page d'À suivre (052). */
let newCount = 0

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({
  PG_INVALID_PARAMETER_VALUE: '22023',
  pgMyNetworkRepository: {
    getPage: mockGetPage,
    // 052 : la page d'À suivre renvoie aussi new_count ; mockGetToFollow garde les lignes.
    getToFollowPage: async (...args: unknown[]) => ({ rows: await mockGetToFollow(...args), newCount }),
    getToFollowUnlinked: mockGetToFollowUnlinked,
    getToFollowFirst: mockGetToFollowFirst,
    getRecentFollows: mockGetRecentFollows,
    getRecentFollowsCount: mockGetRecentFollowsCount,
    getCommonRelations: mockGetCommonRelations,
    getFollowersInCommunityPage: mockGetFollowersInCommunityPage,
    getFollowersInSubCommunityPage: mockGetFollowersInSubCommunityPage,
  },
}))
// 101 : le LinkedIn d'un membre.
vi.mock('@/lib/repositories/network/pg-member-youtube-repository', () => ({
  pgMemberYoutubeRepository: { findByIdentities: mockMemberYoutube },
}))
vi.mock('@/lib/repositories/network/pg-member-linkedin-repository', () => ({
  pgMemberLinkedinRepository: { findByIdentities: mockLinkedin },
}))
// 094 : la chaîne YouTube d'une personne morale.
vi.mock('@/lib/repositories/network/pg-video-author-repository', () => ({
  pgVideoAuthorRepository: { findChannelsByTwitterIds: mockChannels },
}))
// 090 : le catalogue de la version en cours (numéros acceptés, version portée par le curseur).
vi.mock('@/lib/services/communityCatalogService', () => ({
  communityCatalogService: { current: mockCatalog, hidden: async () => new Set<number>() },
}))
// 122 : les sous-communautés de la version en cours (nommées ou non).
vi.mock('@/lib/services/graphMapService', () => ({
  graphMapService: { clusters: mockClusters },
}))
// 193 : les chiffres rendus par la première page d'À suivre gardés pour GET /api/stats/relations.
vi.mock('@/lib/services/relationsCountsService', () => ({
  relationsCountsService: { withCountsFromToFollow: mockWithCounts },
  relationsFingerprint: async () => null,
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', social_accounts: [{ provider: 'twitter' }, { provider: 'bluesky', username: 'moi.bsky.social' }] } }
/** Les réseaux liés de SESSION, tels que le service les passe au SQL. */
const LINKED = { bluesky: true, mastodon: false }
const sessionAvec = (...providers: string[]) => ({ user: { id: 'user-1', social_accounts: providers.map(provider => ({ provider })) } })

function row(overrides: Record<string, unknown> = {}) {
  return {
    person_key: 'x:1',
    segment: 'x',
    seg_key: '1',
    sort_at: null,
    identity_id: null,
    node_id: '1',
    name: 'Bob',
    avatar_url: null,
    community: 3,
    relation: 'follows_you',
    accounts: [{ network: 'twitter', accountId: '1', handle: '@bob', instance: null, followedViaGps: false }],
    follow: null,
    ...overrides,
  }
}

function rows(n: number, from = 1) {
  return Array.from({ length: n }, (_, i) => row({ person_key: `x:${from + i}`, seg_key: String(from + i), node_id: String(from + i) }))
}

/** Le catalogue de la version 2 : communautés 0, 1 et 17. */
const CATALOG = {
  version: 2,
  communities: [0, 1, 17].map(id => ({ id, name: { fr: `C${id}`, en: `C${id}` }, hue: id })),
}

/** Les sous-communautés de la version 2 (122). */
const CLUSTERS = {
  version: { id: 2, calculatedAt: '2026-07-22T00:00:00.000Z' },
  estimated: 0,
  clusters: [
    { key: '17.2', community: 17, size: 120, noise: 0, cx: 0.4, cy: 0.4, r: 0.01 },
    { key: '17.3', community: 17, size: 80, noise: 0, cx: 0.5, cy: 0.5, r: 0.01 },
    { key: '1.0', community: 1, size: 500, noise: 0, cx: 0.2, cy: 0.2, r: 0.02 },
  ],
}

async function appeler(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/my_network/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams(params) } }, {}, session)
}

describe('GET /api/my_network', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetPage.mockResolvedValue([])
    mockGetToFollow.mockResolvedValue([])
    mockGetToFollowUnlinked.mockResolvedValue([])
    mockGetToFollowFirst.mockResolvedValue(null)
    mockWithCounts.mockImplementation(async (_userId: string, run: () => Promise<{ result: unknown }>) => (await run()).result)
    mockGetRecentFollows.mockResolvedValue([])
    mockGetRecentFollowsCount.mockResolvedValue(0)
    mockGetCommonRelations.mockResolvedValue(new Map())
    mockGetFollowersInCommunityPage.mockResolvedValue([])
    mockGetFollowersInSubCommunityPage.mockResolvedValue([])
    mockClusters.mockResolvedValue(CLUSTERS)
    mockCatalog.mockResolvedValue(CATALOG)
    mockLinkedin.mockResolvedValue([])
    mockMemberYoutube.mockResolvedValue([])
    mockChannels.mockResolvedValue([])
    newCount = 0
  })

  describe('validation', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans toucher la base', async () => {
      const res = await appeler({ tab: 'followers' }, { user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('400 ERR_SRV_VALIDATION sans tab, tab inconnu, limit hors bornes, paramètre en trop', async () => {
      const cas: Array<Record<string, string>> = [{}, { tab: 'nope' }, { tab: 'followers', limit: '0' }, { tab: 'followers', limit: '101' }, { tab: 'followers', limit: 'x' }, { tab: 'followers', foo: '1' }]
      for (const params of cas) {
        const res = await appeler(params)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('400 sur un curseur illisible ou d’un autre onglet, sans toucher la base', async () => {
      const autre = encodeMyNetworkCursor({ v: 1, t: 'following', s: 'x', k: '1' })
      for (const cursor of ['pas-du-base64url==', 'AAAA', autre]) {
        const res = await appeler({ tab: 'followers', cursor })
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('400 quand le SQL refuse le curseur (22023)', async () => {
      mockGetPage.mockRejectedValue(Object.assign(new Error('my_network: invalid cursor for segment x'), { code: '22023' }))
      const res = await appeler({ tab: 'followers', cursor: encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: 'abc' }) })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })
  })

  describe('contrat', () => {
    it('liste vide : { tab, items: [], nextCursor: null, linked }', async () => {
      const res = await appeler({ tab: 'followers' })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ tab: 'followers', items: [], nextCursor: null, linked: { bluesky: true, mastodon: false } })
    })

    it('demande limit + 1 lignes au SQL (50 par défaut) et sert au plus limit', async () => {
      mockGetPage.mockResolvedValue(rows(51))
      const res = await appeler({ tab: 'following' })
      expect(mockGetPage).toHaveBeenCalledWith('user-1', 'following', null, null, 51)
      expect(res.data.items).toHaveLength(50)
      expect(res.data.nextCursor).not.toBeNull()
    })

    it('moins de limit + 1 lignes : pas de page suivante', async () => {
      mockGetPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers', limit: '3' })
      expect(mockGetPage).toHaveBeenCalledWith('user-1', 'followers', null, null, 4)
      expect(res.data.items).toHaveLength(3)
      expect(res.data.nextCursor).toBeNull()
    })

    it('le curseur suivant = segment et clé de la dernière ligne servie, et il est relu tel quel', async () => {
      mockGetPage.mockResolvedValue([row({ segment: 'x', seg_key: '7' }), row({ segment: 'bsky', seg_key: 'did:plc:a', person_key: 'b:did:plc:a' }), row({ segment: 'bsky', seg_key: 'did:plc:b' })])
      const res = await appeler({ tab: 'mutual', limit: '2' })
      expect(decodeMyNetworkCursor(res.data.nextCursor, 'mutual')).toEqual({ v: 1, t: 'mutual', s: 'bsky', k: 'did:plc:a' })

      await appeler({ tab: 'mutual', limit: '2', cursor: res.data.nextCursor })
      expect(mockGetPage).toHaveBeenLastCalledWith('user-1', 'mutual', 'bsky', 'did:plc:a', 3)
    })

    it('À suivre : curseur (became_followable_at, identité), relu en date et identité (048)', async () => {
      mockGetToFollow.mockResolvedValue([
        row({ sort_at: '2025-03-01T00:00:00.000Z', identity_id: '00000000-0000-4000-8000-000000000005', node_id: '5', follow: { identityId: '00000000-0000-4000-8000-000000000005', nodeId: '5', targets: [] } }),
        row({ sort_at: '2025-02-01T00:00:00.000Z', identity_id: '00000000-0000-4000-8000-000000000006', node_id: null, follow: { identityId: '00000000-0000-4000-8000-000000000006', nodeId: null, targets: [] } }),
      ])
      const res = await appeler({ tab: 'to_follow', limit: '1' })
      expect(mockGetToFollow).toHaveBeenCalledWith('user-1', null, null, 2, LINKED)
      expect(res.data.items).toHaveLength(1)
      // Champ additif du 29/09 : la date de tri, pour le point « nouveaux contacts » de l'onglet.
      expect(res.data.items[0].becameFollowableAt).toBe('2025-03-01T00:00:00.000Z')
      expect(decodeMyNetworkCursor(res.data.nextCursor, 'to_follow')).toEqual({ v: 2, t: 'to_follow', at: '2025-03-01T00:00:00.000Z', i: '00000000-0000-4000-8000-000000000005' })

      await appeler({ tab: 'to_follow', limit: '1', cursor: res.data.nextCursor })
      expect(mockGetToFollow).toHaveBeenLastCalledWith('user-1', '2025-03-01T00:00:00.000Z', '00000000-0000-4000-8000-000000000005', 2, LINKED)
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('une ligne ne porte que les champs du contrat, en camelCase, sans clé interne', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: 'i:abc', identity_id: 'abc', avatar_url: 'https://cdn/a.jpg', relation: 'mutual' })])
      const res = await appeler({ tab: 'followers' })
      expect(res.data.items[0]).toEqual({
        id: 'i:abc', name: 'Bob', avatarUrl: 'https://cdn/a.jpg', community: 3, relation: 'mutual',
        accounts: [{ network: 'twitter', accountId: '1', handle: '@bob', instance: null, followedViaGps: false }],
        follow: null, becameFollowableAt: null, commonRelations: null,
      })
      expect(Object.keys(res.data.items[0]).sort()).toEqual(['accounts', 'avatarUrl', 'becameFollowableAt', 'commonRelations', 'community', 'follow', 'id', 'name', 'relation'])
      expect(JSON.stringify(res.data)).not.toContain('seg_key')
      expect(JSON.stringify(res.data)).not.toContain('user-1')
    })

    it('linked reflète les comptes de la session', async () => {
      const res = await appeler({ tab: 'followers' }, { user: { id: 'user-1', social_accounts: [{ provider: 'mastodon' }] } })
      expect(res.data.linked).toEqual({ bluesky: false, mastodon: true })
      const sans = await appeler({ tab: 'followers' }, { user: { id: 'user-1' } })
      expect(sans.data.linked).toEqual({ bluesky: false, mastodon: false })
    })
  })

  describe('À suivre : blocs des réseaux non liés (unlinked)', () => {
    const apercu = (network: string, total: number, n: number) => ({
      network,
      total,
      row: row({
        person_key: `i:${network}-${n}`, node_id: String(n), sort_at: '2025-03-01T00:00:00.000Z', relation: 'following',
        follow: { identityId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, nodeId: String(n), targets: [{ network, accountId: `id-${n}`, handle: `h${n}`, instance: null, status: 'available' }] },
      }),
    })

    it('première page : un bloc par réseau non lié, avec son nombre et 3 lignes d’aperçu', async () => {
      mockGetToFollowUnlinked.mockResolvedValue([apercu('mastodon', 26, 1), apercu('mastodon', 26, 2), apercu('mastodon', 26, 3)])
      const res = await appeler({ tab: 'to_follow' })
      expect(mockGetToFollowUnlinked).toHaveBeenCalledWith('user-1', LINKED, 3)
      expect(res.data.unlinked).toHaveLength(1)
      expect(res.data.unlinked[0]).toMatchObject({ network: 'mastodon', count: 26 })
      expect(res.data.unlinked[0].preview.map((i: any) => i.id)).toEqual(['i:mastodon-1', 'i:mastodon-2', 'i:mastodon-3'])
    })

    it('une ligne d’aperçu a la forme d’une ligne d’À suivre, sans clé interne', async () => {
      mockGetToFollowUnlinked.mockResolvedValue([apercu('mastodon', 1, 1)])
      const res = await appeler({ tab: 'to_follow' })
      const [ligne] = res.data.unlinked[0].preview
      expect(Object.keys(ligne).sort()).toEqual(['accounts', 'avatarUrl', 'becameFollowableAt', 'commonRelations', 'community', 'follow', 'id', 'name', 'relation'])
      expect(ligne.follow.targets[0]).toMatchObject({ network: 'mastodon', status: 'available' })
      expect(Object.keys(res.data.unlinked[0]).sort()).toEqual(['count', 'network', 'preview'])
    })

    it('aucun réseau lié : deux blocs, Bluesky avant Mastodon, un même contact peut être dans les deux', async () => {
      mockGetToFollowUnlinked.mockResolvedValue([
        apercu('bluesky', 251, 1), apercu('bluesky', 251, 2),
        { ...apercu('mastodon', 46, 2), row: apercu('bluesky', 0, 2).row },
      ])
      const res = await appeler({ tab: 'to_follow' }, sessionAvec('twitter'))
      expect(mockGetToFollow).toHaveBeenCalledWith('user-1', null, null, 51, { bluesky: false, mastodon: false })
      expect(mockGetToFollowUnlinked).toHaveBeenCalledWith('user-1', { bluesky: false, mastodon: false }, 3)
      expect(res.data.unlinked.map((b: any) => [b.network, b.count, b.preview.length])).toEqual([['bluesky', 251, 2], ['mastodon', 46, 1]])
      expect(res.data.unlinked[1].preview[0].id).toBe(res.data.unlinked[0].preview[1].id)
    })

    it('liste principale vide mais un bloc : items [], unlinked non vide (l’onglet reste)', async () => {
      mockGetToFollowUnlinked.mockResolvedValue([apercu('bluesky', 4, 1)])
      const res = await appeler({ tab: 'to_follow' }, sessionAvec('twitter'))
      expect(res.data.items).toEqual([])
      expect(res.data.nextCursor).toBeNull()
      expect(res.data.unlinked).toHaveLength(1)
    })

    it('aucun contact dans les blocs : unlinked = [] (À suivre vide si items l’est aussi)', async () => {
      const res = await appeler({ tab: 'to_follow' })
      expect(res.data).toEqual({ tab: 'to_follow', items: [], nextCursor: null, linked: LINKED, unlinked: [], newCount: 0 })
    })

    it('Bluesky et Mastodon liés : unlinked = [], sans interroger la base pour les blocs', async () => {
      const res = await appeler({ tab: 'to_follow' }, sessionAvec('twitter', 'bluesky', 'mastodon'))
      expect(mockGetToFollow).toHaveBeenCalledWith('user-1', null, null, 51, { bluesky: true, mastodon: true })
      expect(mockGetToFollowUnlinked).not.toHaveBeenCalled()
      expect(res.data.unlinked).toEqual([])
    })

    it('pages suivantes : pas de champ unlinked, pas de second appel', async () => {
      const cursor = encodeMyNetworkCursor({ v: 2, t: 'to_follow', at: '2025-03-01T00:00:00.000Z', i: '00000000-0000-4000-8000-000000000005' })
      const res = await appeler({ tab: 'to_follow', cursor })
      expect(res.data).not.toHaveProperty('unlinked')
      expect(mockGetToFollowUnlinked).not.toHaveBeenCalled()
      expect(mockGetToFollow).toHaveBeenCalledWith('user-1', '2025-03-01T00:00:00.000Z', '00000000-0000-4000-8000-000000000005', 51, LINKED)
    })

    it('autres onglets : ni champ unlinked, ni appel', async () => {
      for (const tab of ['followers', 'following', 'mutual']) {
        const res = await appeler({ tab })
        expect(res.data).not.toHaveProperty('unlinked')
      }
      expect(mockGetToFollowUnlinked).not.toHaveBeenCalled()
    })

    it('les blocs en échec font échouer la page : jamais une liste sans ses blocs', async () => {
      mockGetToFollow.mockResolvedValue(rows(2))
      mockGetToFollowUnlinked.mockRejectedValue(new Error('function network.my_network_to_follow_unlinked(uuid, boolean, boolean, integer) does not exist'))
      const res = await appeler({ tab: 'to_follow' })
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(JSON.stringify(res.data)).not.toContain('does not exist')
    })
  })

  describe('193 : la première page d’À suivre d’un seul appel', () => {
    const COUNTS = { reconnectable: 12, reconnected: 4 }
    const first = (overrides: Record<string, unknown> = {}) => ({
      page: { rows: rows(2), newCount: 5 },
      unlinked: [{
        network: 'mastodon', total: 7,
        row: row({ person_key: 'i:m-1', relation: 'following', follow: { identityId: '00000000-0000-4000-8000-000000000001', nodeId: null, targets: [] } }),
      }],
      counts: COUNTS,
      ...overrides,
    })

    it('première page : un appel (limit + 1, réseaux liés, 3 aperçus), ni page ni blocs d’avant', async () => {
      mockGetToFollowFirst.mockResolvedValue(first())
      const res = await appeler({ tab: 'to_follow' })
      expect(mockGetToFollowFirst).toHaveBeenCalledWith('user-1', 51, LINKED, 3)
      expect(mockGetToFollow).not.toHaveBeenCalled()
      expect(mockGetToFollowUnlinked).not.toHaveBeenCalled()
      expect(res.data.items.map((i: any) => i.id)).toEqual(['x:1', 'x:2'])
      expect(res.data.newCount).toBe(5)
      expect(res.data.unlinked).toEqual([expect.objectContaining({ network: 'mastodon', count: 7 })])
    })

    it('les chiffres partent vers le cache des chiffres « Mes relations », pas dans la réponse', async () => {
      mockGetToFollowFirst.mockResolvedValue(first())
      let kept: unknown
      mockWithCounts.mockImplementation(async (_userId: string, run: () => Promise<{ result: unknown; counts: unknown }>) => {
        const out = await run()
        kept = out.counts
        return out.result
      })
      const res = await appeler({ tab: 'to_follow' })
      expect(mockWithCounts).toHaveBeenCalledWith('user-1', expect.any(Function))
      expect(kept).toEqual(COUNTS)
      expect(JSON.stringify(res.data)).not.toContain('reconnectable')
    })

    it('193 absente (null) : les appels d’avant, même réponse', async () => {
      mockGetToFollow.mockResolvedValue(rows(2))
      const res = await appeler({ tab: 'to_follow' })
      expect(mockGetToFollowFirst).toHaveBeenCalledTimes(1)
      expect(mockGetToFollow).toHaveBeenCalledWith('user-1', null, null, 51, LINKED)
      expect(mockGetToFollowUnlinked).toHaveBeenCalledWith('user-1', LINKED, 3)
      expect(res.data.items.map((i: any) => i.id)).toEqual(['x:1', 'x:2'])
    })

    it('pages suivantes et autres onglets : jamais l’appel de 193', async () => {
      const cursor = encodeMyNetworkCursor({ v: 2, t: 'to_follow', at: '2025-03-01T00:00:00.000Z', i: '00000000-0000-4000-8000-000000000005' })
      await appeler({ tab: 'to_follow', cursor })
      await appeler({ tab: 'followers' })
      expect(mockGetToFollowFirst).not.toHaveBeenCalled()
      expect(mockWithCounts).not.toHaveBeenCalled()
    })

    it('erreur de l’appel de 193 : la page échoue (500), sans repli silencieux', async () => {
      mockGetToFollowFirst.mockRejectedValue(new Error('canceling statement due to statement timeout'))
      const res = await appeler({ tab: 'to_follow' })
      expect(res.status).toBe(500)
      expect(mockGetToFollow).not.toHaveBeenCalled()
    })
  })

  describe('filtrer par plateforme (18/12)', () => {
    const bsky = (id: number) => ({ network: 'bluesky', accountId: `did:${id}`, handle: `b${id}.bsky.social`, instance: null, followedViaGps: false })
    const masto = (id: number) => ({ network: 'mastodon', accountId: `m${id}`, handle: `m${id}`, instance: 'piaille.fr', followedViaGps: false })
    const mixed = (n: number, from = 1) =>
      Array.from({ length: n }, (_, i) => {
        const id = from + i
        return row({ person_key: `x:${id}`, seg_key: String(id), node_id: String(id), accounts: id % 2 === 0 ? [bsky(id)] : [masto(id)] })
      })

    it('Vous suit : seules les personnes présentes sur une plateforme cochée, la suite relue au besoin', async () => {
      mockGetPage.mockResolvedValueOnce(mixed(4)).mockResolvedValueOnce(mixed(4, 4)).mockResolvedValue([])
      const res = await appeler({ tab: 'followers', limit: '3', networks: 'bluesky' })
      expect(res.status ?? 200).toBe(200)
      expect(res.data.items.map((i: any) => i.id)).toEqual(['x:2', 'x:4', 'x:6'])
      // La suite relue après la dernière ligne LUE (x:3), pas après la dernière gardée.
      expect(mockGetPage).toHaveBeenNthCalledWith(2, 'user-1', 'followers', 'x', '3', 4)
      expect(res.data.nextCursor).toEqual(expect.any(String))
    })

    it('les trois plateformes cochées : pas de filtre, une seule lecture', async () => {
      mockGetPage.mockResolvedValue(mixed(4))
      const res = await appeler({ tab: 'followers', limit: '3', networks: 'twitter,bluesky,mastodon' })
      expect(res.data.items).toHaveLength(3)
      expect(mockGetPage).toHaveBeenCalledTimes(1)
    })

    it('À suivre, X seul coché : rien de filtré (on n’y suit pas sur X)', async () => {
      mockGetToFollow.mockResolvedValue(mixed(2))
      const res = await appeler({ tab: 'to_follow', networks: 'twitter' })
      expect(res.data.items).toHaveLength(2)
    })

    it('À suivre, Mastodon : les cibles Mastodon, et les blocs des réseaux non liés réduits à Mastodon', async () => {
      const target = (network: string, i: number) =>
        row({ person_key: `i:${i}`, follow: { identityId: `00000000-0000-4000-8000-00000000000${i}`, nodeId: null, targets: [{ network, accountId: `a${i}`, handle: `h${i}`, instance: null, state: 'available' }] } })
      mockGetToFollow.mockResolvedValue([target('bluesky', 1), target('mastodon', 2)])
      mockGetToFollowUnlinked.mockResolvedValue([
        { network: 'mastodon', total: 3, row: target('mastodon', 3) },
        { network: 'bluesky', total: 2, row: target('bluesky', 4) },
      ])
      const res = await appeler({ tab: 'to_follow', networks: 'mastodon' })
      expect(res.data.items.map((i: any) => i.id)).toEqual(['i:2'])
      expect(res.data.unlinked.map((b: any) => b.network)).toEqual(['mastodon'])
    })

    it.each(['youtube', 'bluesky,bluesky', 'X', 'bluesky;mastodon'])('valeur refusée « %s » : 400, sans toucher la base', async (networks) => {
      const res = await appeler({ tab: 'followers', networks })
      expect(res.status).toBe(400)
      expect(mockGetPage).not.toHaveBeenCalled()
    })
  })

  describe('isolation', () => {
    it('la base n’est interrogée qu’avec l’id de la session', async () => {
      await appeler({ tab: 'followers' }, { user: { id: 'user-2', social_accounts: [] } })
      expect(mockGetPage).toHaveBeenCalledWith('user-2', 'followers', null, null, 51)
    })
  })

  describe('panne de notre côté', () => {
    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable', async () => {
      mockGetPage.mockRejectedValue(Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' }))
      const res = await appeler({ tab: 'followers' })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500 ERR_SRV_INTERNAL si la fonction manque (045 non appliquée)', async () => {
      mockGetToFollow.mockRejectedValue(new Error('function network.my_network_to_follow(uuid, timestamp with time zone, uuid, integer, boolean, boolean) does not exist'))
      const res = await appeler({ tab: 'to_follow' })
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to fetch my network')
    })
  })

  describe('052 : nouveaux dans À suivre, suivis récents dans Suivi', () => {
    it('À suivre, première page : newCount ; pages suivantes : absent', async () => {
      newCount = 3
      mockGetToFollow.mockResolvedValue([
        row({ sort_at: '2025-03-01T00:00:00.000Z', identity_id: '00000000-0000-4000-8000-000000000005', follow: { identityId: '00000000-0000-4000-8000-000000000005', nodeId: '5', targets: [] } }),
        row({ sort_at: '2025-02-01T00:00:00.000Z', identity_id: '00000000-0000-4000-8000-000000000006', follow: { identityId: '00000000-0000-4000-8000-000000000006', nodeId: null, targets: [] } }),
      ])
      const first = await appeler({ tab: 'to_follow', limit: '1' })
      expect(first.data.newCount).toBe(3)

      const next = await appeler({ tab: 'to_follow', limit: '1', cursor: first.data.nextCursor })
      expect(next.data).not.toHaveProperty('newCount')
    })

    it('Suivi, première page : le bloc recent (20 lignes), total sans requête de plus quand tout tient', async () => {
      mockGetRecentFollows.mockResolvedValue([
        row({ person_key: 'i:a', seg_key: 'i:a', sort_at: '2026-09-30T10:00:00.000Z', relation: 'following' }),
        row({ person_key: 'i:b', seg_key: 'i:b', sort_at: '2026-09-29T10:00:00.000Z', relation: 'following' }),
      ])
      const res = await appeler({ tab: 'following' })
      expect(mockGetRecentFollows).toHaveBeenCalledWith('user-1', null, null, 21)
      expect(mockGetRecentFollowsCount).not.toHaveBeenCalled()
      expect(res.data.recent).toEqual({ count: 2, items: expect.any(Array), nextCursor: null })
      expect(res.data.recent.items.map((item: any) => item.id)).toEqual(['i:a', 'i:b'])
    })

    it('Suivi : plus de 20 suivis récents → total compté, curseur de la suite ; la suite par section=recent', async () => {
      mockGetRecentFollows.mockResolvedValue(
        Array.from({ length: 21 }, (_, i) => row({ person_key: `i:${i}`, seg_key: `i:${i}`, sort_at: `2026-09-30T10:${String(59 - i).padStart(2, '0')}:00.000Z` })),
      )
      mockGetRecentFollowsCount.mockResolvedValue(400)
      const res = await appeler({ tab: 'following' })
      expect(res.data.recent.count).toBe(400)
      expect(res.data.recent.items).toHaveLength(20)
      expect(decodeMyNetworkCursor(res.data.recent.nextCursor, 'recent')).toEqual({ v: 1, t: 'recent', at: '2026-09-30T10:40:00.000Z', k: 'i:19' })

      mockGetRecentFollows.mockResolvedValue([row({ person_key: 'i:20', seg_key: 'i:20', sort_at: '2026-09-30T10:39:00.000Z' })])
      const more = await appeler({ tab: 'following', section: 'recent', cursor: res.data.recent.nextCursor })
      expect(mockGetRecentFollows).toHaveBeenLastCalledWith('user-1', '2026-09-30T10:40:00.000Z', 'i:19', 51)
      expect(more.data.items.map((item: any) => item.id)).toEqual(['i:20'])
      expect(more.data.nextCursor).toBeNull()
      expect(more.data).not.toHaveProperty('recent')
    })

    it('Suivi sans suivi récent : count 0 ; Vous suit, Lien mutuel, page suivante de Suivi : pas de bloc', async () => {
      expect((await appeler({ tab: 'following' })).data.recent).toEqual({ count: 0, items: [], nextCursor: null })
      mockGetRecentFollows.mockClear()
      expect((await appeler({ tab: 'followers' })).data).not.toHaveProperty('recent')
      expect((await appeler({ tab: 'mutual' })).data).not.toHaveProperty('recent')
      const cursor = encodeMyNetworkCursor({ v: 1, t: 'following', s: 'x', k: '12' })
      expect((await appeler({ tab: 'following', cursor })).data).not.toHaveProperty('recent')
      expect(mockGetRecentFollows).not.toHaveBeenCalled()
    })

    it('section=recent : 400 hors Suivi, avec un curseur d’onglet, ou section inconnue', async () => {
      expect((await appeler({ tab: 'followers', section: 'recent' })).status).toBe(400)
      const tabCursor = encodeMyNetworkCursor({ v: 1, t: 'following', s: 'x', k: '12' })
      expect((await appeler({ tab: 'following', section: 'recent', cursor: tabCursor })).status).toBe(400)
      expect((await appeler({ tab: 'following', section: 'nope' })).status).toBe(400)
      // et un curseur du bloc n'est pas un curseur d'onglet
      const recentCursor = encodeMyNetworkCursor({ v: 1, t: 'recent', at: '2026-09-30T10:00:00.000Z', k: 'i:a' })
      expect((await appeler({ tab: 'following', cursor: recentCursor })).status).toBe(400)
    })
  })

  describe('relations en commun (062)', () => {
    const A = '00000000-0000-4000-8000-00000000000a'
    const B = '00000000-0000-4000-8000-00000000000b'
    const C = '00000000-0000-4000-8000-00000000000c'

    it('un appel par page, sur les identités de la page ; le chiffre est porté par la ligne', async () => {
      mockGetPage.mockResolvedValue([
        row({ person_key: `i:${A}`, identity_id: A }),
        row({ person_key: `i:${B}`, identity_id: B }),
        row({ person_key: 'x:9', identity_id: null }),
        row({ person_key: `i:${C}`, identity_id: C }),
      ])
      mockGetCommonRelations.mockResolvedValue(new Map<string, number | null>([[A, 47], [B, null], [C, 0]]))
      const res = await appeler({ tab: 'followers' })
      expect(mockGetCommonRelations).toHaveBeenCalledTimes(1)
      expect(mockGetCommonRelations).toHaveBeenCalledWith('user-1', [A, B, C])
      // 0 est un chiffre (suivis connus des deux côtés, aucun en commun), null est « inconnu ».
      expect(res.data.items.map((i: any) => i.commonRelations)).toEqual([47, null, null, 0])
    })

    it('la ligne en trop (limit + 1) n’est pas demandée ; une page sans identité n’appelle rien', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A }), row({ person_key: `i:${B}`, identity_id: B })])
      await appeler({ tab: 'followers', limit: '1' })
      expect(mockGetCommonRelations).toHaveBeenCalledWith('user-1', [A])

      mockGetCommonRelations.mockClear()
      mockGetPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers' })
      expect(mockGetCommonRelations).not.toHaveBeenCalled()
      expect(res.data.items.every((i: any) => i.commonRelations === null)).toBe(true)
    })

    it('jamais bloquant : 062 absente, délai dépassé ou erreur → la page part, sans chiffre', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A })])
      mockGetCommonRelations.mockRejectedValue(Object.assign(new Error('function network.common_relations(uuid, uuid[]) does not exist'), { code: '42883' }))
      const res = await appeler({ tab: 'followers' })
      expect(res.data.code).toBeUndefined()
      expect(res.data.items).toHaveLength(1)
      expect(res.data.items[0].commonRelations).toBeNull()
    })

    it('À suivre : la liste et les aperçus des blocs non liés en un seul appel', async () => {
      mockGetToFollow.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A, sort_at: '2025-03-01T00:00:00.000Z' })])
      mockGetToFollowUnlinked.mockResolvedValue([{ network: 'mastodon', total: 1, row: row({ person_key: `i:${B}`, identity_id: B, sort_at: '2025-03-01T00:00:00.000Z' }) }])
      mockGetCommonRelations.mockResolvedValue(new Map<string, number | null>([[A, 3], [B, 12]]))
      const res = await appeler({ tab: 'to_follow' })
      expect(mockGetCommonRelations).toHaveBeenCalledTimes(1)
      expect(mockGetCommonRelations).toHaveBeenCalledWith('user-1', [A, B])
      expect(res.data.items[0].commonRelations).toBe(3)
      expect(res.data.unlinked[0].preview[0].commonRelations).toBe(12)
    })

    it('Suivi : le bloc « Suivis ces 7 derniers jours » porte aussi le chiffre', async () => {
      mockGetRecentFollows.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A, sort_at: '2026-10-10T10:00:00.000Z', seg_key: `i:${A}`, relation: 'following' })])
      mockGetCommonRelations.mockResolvedValue(new Map<string, number | null>([[A, 5]]))
      const res = await appeler({ tab: 'following' })
      expect(res.data.recent.items[0].commonRelations).toBe(5)
    })
  })

  describe('le LinkedIn d’un membre (101)', () => {
    const A = '00000000-0000-4000-8000-00000000000a'
    const B = '00000000-0000-4000-8000-00000000000b'
    const LINKEDIN = { network: 'linkedin', accountId: 'bob-martin-12', handle: 'Bob Martin', instance: null, followedViaGps: false }

    it('un appel par page, sur les identités de la page ; le compte s’ajoute après les autres', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A }), row({ person_key: 'x:9', identity_id: null }), row({ person_key: `i:${B}`, identity_id: B })])
      mockLinkedin.mockResolvedValue([{ identity_id: A, name: 'Bob Martin', profile_slug: 'bob-martin-12' }, { identity_id: B, name: 'Bea Martin', profile_slug: null }])
      const res = await appeler({ tab: 'followers' })
      expect(mockLinkedin).toHaveBeenCalledTimes(1)
      expect(mockLinkedin).toHaveBeenCalledWith([A, B])
      expect(res.data.items[0].accounts).toEqual([row().accounts[0], LINKEDIN])
      expect(res.data.items[1].accounts).toEqual(row().accounts)
      expect(res.data.items[2].accounts[1]).toEqual({ ...LINKEDIN, accountId: null, handle: 'Bea Martin' })
    })

    it('jamais un e-mail ; jamais bloquant (101 absente → la page part sans LinkedIn)', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A })])
      mockLinkedin.mockResolvedValue([{ identity_id: A, name: 'bob@example.org', profile_slug: null }])
      let res = await appeler({ tab: 'followers' })
      expect(JSON.stringify(res.data)).not.toContain('example.org')

      mockLinkedin.mockRejectedValue(Object.assign(new Error('function network.member_linkedin(uuid[]) does not exist'), { code: '42883' }))
      res = await appeler({ tab: 'followers' })
      expect(res.data.code).toBeUndefined()
      expect(res.data.items[0].accounts).toEqual(row().accounts)
    })

    it('Suivi : le bloc « Suivis ces 7 derniers jours » aussi', async () => {
      mockGetRecentFollows.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A, sort_at: '2026-10-10T10:00:00.000Z', seg_key: `i:${A}`, relation: 'following' })])
      mockLinkedin.mockResolvedValue([{ identity_id: A, name: 'Bob Martin', profile_slug: 'bob-martin-12' }])
      const res = await appeler({ tab: 'following' })
      expect(res.data.recent.items[0].accounts.at(-1)).toEqual(LINKEDIN)
    })
  })

  describe('la chaîne YouTube d’une personne morale (094)', () => {
    const CHANNEL = 'UCQfwfsi5VrQ8yKZ-UWmAEFg'
    const YOUTUBE = { network: 'youtube', accountId: CHANNEL, handle: 'FRANCE 24', instance: null, followedViaGps: false }

    it('un appel par page, sur les comptes X de la page ; la chaîne s’ajoute après les autres comptes', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: 'x:1994321', node_id: '1994321', name: 'FRANCE 24', accounts: [{ network: 'twitter', accountId: '1994321', handle: '@FRANCE24', instance: null, followedViaGps: false }] }), row()])
      mockChannels.mockResolvedValue([{ channel_id: CHANNEL, title: 'FRANCE 24', twitter_id: '1994321' }])
      const res = await appeler({ tab: 'followers' })
      expect(mockChannels).toHaveBeenCalledTimes(1)
      expect(mockChannels).toHaveBeenCalledWith(['1994321', '1'])
      expect(res.data.items[0].accounts.at(-1)).toEqual(YOUTUBE)
      expect(res.data.items[1].accounts).toEqual(row().accounts)
    })

    it('avec un LinkedIn : la chaîne puis le LinkedIn ; chaînes illisibles → la page part sans elles', async () => {
      const A = '00000000-0000-4000-8000-00000000000a'
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A })])
      mockChannels.mockResolvedValue([{ channel_id: CHANNEL, title: 'FRANCE 24', twitter_id: '1' }])
      mockLinkedin.mockResolvedValue([{ identity_id: A, name: 'Bob Martin', profile_slug: null }])
      let res = await appeler({ tab: 'followers' })
      expect(res.data.items[0].accounts.map((a: any) => a.network)).toEqual(['twitter', 'youtube', 'linkedin'])

      mockChannels.mockRejectedValue(new Error('permission denied'))
      res = await appeler({ tab: 'followers' })
      expect(res.data.code).toBeUndefined()
      expect(res.data.items[0].accounts.map((a: any) => a.network)).toEqual(['twitter', 'linkedin'])
    })
  })

  describe('la chaîne YouTube d’un membre (03/11)', () => {
    const A = '00000000-0000-4000-8000-00000000000a'

    it('un appel par page ; la chaîne avant le LinkedIn ; une chaîne sans vidéo ne vient pas', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A })])
      mockMemberYoutube.mockResolvedValue([{ identity_id: A, channel_id: 'UCcvIHgbfm5QDjdvGgE6Tjcw', custom_url: '@florafougeard1408', title: 'Flora', video_count: '2' }])
      mockLinkedin.mockResolvedValue([{ identity_id: A, name: 'Bob Martin', profile_slug: null }])
      let res = await appeler({ tab: 'followers' })
      expect(mockMemberYoutube).toHaveBeenCalledTimes(1)
      expect(mockMemberYoutube).toHaveBeenCalledWith([A])
      expect(res.data.items[0].accounts.map((a: any) => a.network)).toEqual(['twitter', 'youtube', 'linkedin'])
      expect(res.data.items[0].accounts[1]).toEqual({ network: 'youtube', accountId: 'UCcvIHgbfm5QDjdvGgE6Tjcw', handle: '@florafougeard1408', instance: null, followedViaGps: false })

      mockMemberYoutube.mockResolvedValue([{ identity_id: A, channel_id: 'UCcvIHgbfm5QDjdvGgE6Tjcw', custom_url: '@florafougeard1408', title: 'Flora', video_count: '0' }])
      res = await appeler({ tab: 'followers' })
      expect(res.data.items[0].accounts.map((a: any) => a.network)).toEqual(['twitter', 'linkedin'])
    })

    it('jamais bloquant : lecture en échec → la page part sans la chaîne', async () => {
      mockGetPage.mockResolvedValue([row({ person_key: `i:${A}`, identity_id: A })])
      mockMemberYoutube.mockRejectedValue(new Error('permission denied'))
      const res = await appeler({ tab: 'followers' })
      expect(res.data.code).toBeUndefined()
      expect(res.data.items[0].accounts).toEqual(row().accounts)
    })
  })

  describe('Vous suit filtré par communauté (090)', () => {
    const filtre = (k: string, s = 'x', c = 17, g = 2) => encodeMyNetworkCursor({ v: 1, t: 'followers', s: s as 'x', k, c, g })

    it('première page : la fonction filtrée, limit + 1, sans toucher la page sans filtre', async () => {
      mockGetFollowersInCommunityPage.mockResolvedValue([row({ community: 17 })])
      const res = await appeler({ tab: 'followers', community: '17' })
      expect(res.status).toBeUndefined()
      expect(mockGetFollowersInCommunityPage).toHaveBeenCalledWith('user-1', 17, null, null, 51)
      expect(mockGetPage).not.toHaveBeenCalled()
      expect(res.data.items).toHaveLength(1)
      expect(res.data.nextCursor).toBeNull()
    })

    it('la communauté 0 est un filtre (pas « aucun »)', async () => {
      await appeler({ tab: 'followers', community: '0' })
      expect(mockGetFollowersInCommunityPage).toHaveBeenCalledWith('user-1', 0, null, null, 51)
    })

    it('le curseur rendu porte le filtre et la version ; la page suivante le reprend', async () => {
      mockGetFollowersInCommunityPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers', community: '17', limit: '2' })
      const cursor = decodeMyNetworkCursor(res.data.nextCursor, 'followers', { community: 17, version: 2 })
      expect(cursor).toEqual({ v: 1, t: 'followers', s: 'x', k: '2', c: 17, g: 2 })

      await appeler({ tab: 'followers', community: '17', cursor: res.data.nextCursor })
      expect(mockGetFollowersInCommunityPage).toHaveBeenLastCalledWith('user-1', 17, 'x', '2', 51)
    })

    it('sans filtre, le curseur ne change pas de forme', async () => {
      mockGetPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers', limit: '2' })
      expect(decodeMyNetworkCursor(res.data.nextCursor, 'followers')).toEqual({ v: 1, t: 'followers', s: 'x', k: '2' })
    })

    it('400 : community sur un autre onglet, pas un entier ≥ 0, hors du catalogue', async () => {
      const cas: Array<Record<string, string>> = [
        { tab: 'following', community: '1' },
        { tab: 'mutual', community: '1' },
        { tab: 'to_follow', community: '1' },
        { tab: 'following', section: 'recent', community: '1' },
        { tab: 'followers', community: '-1' },
        { tab: 'followers', community: '1.5' },
        { tab: 'followers', community: '' },
        { tab: 'followers', community: '1e1' },
        { tab: 'followers', community: 'abc' },
        { tab: 'followers', community: '5' },
      ]
      for (const params of cas) {
        const res = await appeler(params)
        expect(res.status, JSON.stringify(params)).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetFollowersInCommunityPage).not.toHaveBeenCalled()
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('400 : curseur d’un autre filtre, d’une autre version, sans filtre, ou filtré sans filtre demandé', async () => {
      const cas: Array<Record<string, string>> = [
        { tab: 'followers', community: '17', cursor: filtre('5', 'x', 1) },
        { tab: 'followers', community: '17', cursor: filtre('5', 'x', 17, 1) },
        { tab: 'followers', community: '17', cursor: encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: '5' }) },
        { tab: 'followers', cursor: filtre('5') },
      ]
      for (const params of cas) {
        const res = await appeler(params)
        expect(res.status, JSON.stringify(params)).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetFollowersInCommunityPage).not.toHaveBeenCalled()
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('503 ERR_SRV_UNAVAILABLE : délai dépassé (57014), ou catalogue illisible', async () => {
      mockGetFollowersInCommunityPage.mockRejectedValue(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
      let res = await appeler({ tab: 'followers', community: '17' })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')

      mockCatalog.mockResolvedValue(null)
      res = await appeler({ tab: 'followers', community: '17' })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('400 quand le SQL refuse le curseur filtré (22023)', async () => {
      mockGetFollowersInCommunityPage.mockRejectedValue(Object.assign(new Error('my_network: invalid cursor for segment x'), { code: '22023' }))
      const res = await appeler({ tab: 'followers', community: '17', cursor: filtre('abc') })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })

    it('le catalogue n’est pas lu sans filtre', async () => {
      await appeler({ tab: 'followers' })
      expect(mockCatalog).not.toHaveBeenCalled()
    })

    it('la limite tient dix changements de filtre d’affilée, avec leur première page et une suite', () => {
      // Un clic = une première page ; un défilement = une page de plus. 10 clics + 10 suites = 20.
      expect(RATE_LIMIT_CONFIGS['/api/my_network'].maxRequests).toBeGreaterThanOrEqual(20)
    })
  })

  describe('Vous suit filtré par sous-communauté (122, desktop DK5)', () => {
    const filtre = (k: string, sc?: string, s = 'x', c = 17, g = 2) =>
      encodeMyNetworkCursor({ v: 1, t: 'followers', s: s as 'x', k, c, g, ...(sc ? { sc } : {}) })

    it('première page : la fonction par sous-communauté, limit + 1, sans toucher les autres', async () => {
      mockGetFollowersInSubCommunityPage.mockResolvedValue([row({ community: 17 })])
      const res = await appeler({ tab: 'followers', community: '17', sub: '17.2' })
      expect(res.status).toBeUndefined()
      expect(mockGetFollowersInSubCommunityPage).toHaveBeenCalledWith('user-1', 17, '17.2', null, null, 51)
      expect(mockGetFollowersInCommunityPage).not.toHaveBeenCalled()
      expect(mockGetPage).not.toHaveBeenCalled()
      expect(res.data.items).toHaveLength(1)
      expect(res.data.nextCursor).toBeNull()
    })

    it('le curseur rendu porte la communauté, la version ET la sous-communauté ; la page suivante le reprend', async () => {
      mockGetFollowersInSubCommunityPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers', community: '17', sub: '17.2', limit: '2' })
      const cursor = decodeMyNetworkCursor(res.data.nextCursor, 'followers', { community: 17, version: 2, sub: '17.2' })
      expect(cursor).toEqual({ v: 1, t: 'followers', s: 'x', k: '2', c: 17, g: 2, sc: '17.2' })
      // Le curseur reste dans l'alphabet base64url (ni « = » ni « -- »).
      expect(res.data.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/)

      await appeler({ tab: 'followers', community: '17', sub: '17.2', cursor: res.data.nextCursor })
      expect(mockGetFollowersInSubCommunityPage).toHaveBeenLastCalledWith('user-1', 17, '17.2', 'x', '2', 51)
    })

    it('sans sub, rien ne change : la fonction par communauté, le curseur sans `sc`, les sous-communautés pas lues', async () => {
      mockGetFollowersInCommunityPage.mockResolvedValue(rows(3))
      const res = await appeler({ tab: 'followers', community: '17', limit: '2' })
      expect(mockGetFollowersInCommunityPage).toHaveBeenCalledWith('user-1', 17, null, null, 3)
      expect(mockGetFollowersInSubCommunityPage).not.toHaveBeenCalled()
      expect(mockClusters).not.toHaveBeenCalled()
      expect(decodeMyNetworkCursor(res.data.nextCursor, 'followers', { community: 17, version: 2 }))
        .toEqual({ v: 1, t: 'followers', s: 'x', k: '2', c: 17, g: 2 })

      await appeler({ tab: 'followers' })
      expect(mockClusters).not.toHaveBeenCalled()
      expect(mockGetFollowersInSubCommunityPage).not.toHaveBeenCalled()
    })

    it('400 : sub sans community, sur un autre onglet, mal formée, d’une autre communauté, absente de la version', async () => {
      const cas: Array<Record<string, string>> = [
        { tab: 'followers', sub: '17.2' },
        { tab: 'following', sub: '17.2' },
        { tab: 'following', community: '17', sub: '17.2' },
        { tab: 'to_follow', community: '17', sub: '17.2' },
        { tab: 'following', section: 'recent', sub: '17.2' },
        { tab: 'followers', community: '17', sub: '17' },
        { tab: 'followers', community: '17', sub: 'abc' },
        { tab: 'followers', community: '17', sub: '' },
        { tab: 'followers', community: '17', sub: '17.2.1' },
        { tab: 'followers', community: '17', sub: '1.0' },
        { tab: 'followers', community: '1', sub: '17.2' },
        { tab: 'followers', community: '17', sub: '17.9' },
        { tab: 'followers', community: '5', sub: '5.1' },
      ]
      for (const params of cas) {
        const res = await appeler(params)
        expect(res.status, JSON.stringify(params)).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetFollowersInSubCommunityPage).not.toHaveBeenCalled()
      expect(mockGetFollowersInCommunityPage).not.toHaveBeenCalled()
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('400 : curseur d’une autre sous-communauté, de la communauté seule, d’une autre version, ou par sous-communauté sans elle', async () => {
      const cas: Array<Record<string, string>> = [
        { tab: 'followers', community: '17', sub: '17.2', cursor: filtre('5', '17.3') },
        { tab: 'followers', community: '17', sub: '17.2', cursor: filtre('5') },
        { tab: 'followers', community: '17', sub: '17.2', cursor: filtre('5', '17.2', 'x', 17, 1) },
        { tab: 'followers', community: '17', sub: '17.2', cursor: encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: '5' }) },
        { tab: 'followers', community: '17', cursor: filtre('5', '17.2') },
        { tab: 'followers', cursor: filtre('5', '17.2') },
      ]
      for (const params of cas) {
        const res = await appeler(params)
        expect(res.status, JSON.stringify(params)).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockGetFollowersInSubCommunityPage).not.toHaveBeenCalled()
      expect(mockGetFollowersInCommunityPage).not.toHaveBeenCalled()
      expect(mockGetPage).not.toHaveBeenCalled()
    })

    it('un `sc` mal formé dans le curseur est illisible', () => {
      const raw = Buffer.from(JSON.stringify({ v: 1, t: 'followers', s: 'x', k: '5', c: 17, g: 2, sc: 'x--' }), 'utf8').toString('base64url')
      expect(decodeMyNetworkCursor(raw, 'followers', { community: 17, version: 2, sub: 'x--' })).toBeNull()
    })

    it('503 ERR_SRV_UNAVAILABLE : sous-communautés illisibles, délai dépassé (57014), 122 absente (42883)', async () => {
      mockClusters.mockResolvedValue(null)
      let res = await appeler({ tab: 'followers', community: '17', sub: '17.2' })
      expect(res.status).toBe(503)
      mockClusters.mockRejectedValue(new Error('boom'))
      res = await appeler({ tab: 'followers', community: '17', sub: '17.2' })
      expect(res.status).toBe(503)
      expect(mockGetFollowersInSubCommunityPage).not.toHaveBeenCalled()

      mockClusters.mockResolvedValue(CLUSTERS)
      for (const code of ['57014', '42883']) {
        mockGetFollowersInSubCommunityPage.mockRejectedValueOnce(Object.assign(new Error(code), { code }))
        res = await appeler({ tab: 'followers', community: '17', sub: '17.2' })
        expect(res.status, code).toBe(503)
        expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      }
    })

    it('400 quand le SQL refuse la sous-communauté ou le curseur (22023)', async () => {
      mockGetFollowersInSubCommunityPage.mockRejectedValue(Object.assign(new Error('my_network: invalid cursor for segment x'), { code: '22023' }))
      const res = await appeler({ tab: 'followers', community: '17', sub: '17.2', cursor: filtre('abc', '17.2') })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })
  })

  describe('rate limit', () => {
    it('l’entrée existe, par personne, plus large que le défaut (scroll)', () => {
      const config = RATE_LIMIT_CONFIGS['/api/my_network']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
      expect(config.maxRequests).toBeGreaterThan(RATE_LIMIT_CONFIGS.default.maxRequests)
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/my_network']
      const moi = `rl-my-network-${Date.now()}`
      for (let i = 0; i < maxRequests; i += 1) {
        expect((await checkRateLimit('/api/my_network', moi)).allowed).toBe(true)
      }
      expect((await checkRateLimit('/api/my_network', moi)).allowed).toBe(false)
      expect((await checkRateLimit('/api/my_network', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
