import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/stats/total — les stats globales, plus `communities.total` et `connections.newLast24h`.
 *
 * Le nombre de communautés vient de `cache.global_stats_cache.communities_total`, lu à part :
 * ni `get_global_stats_v2()` ni le NOTIFY qui réécrit `stats:global` ne portent cette colonne.
 * Les nouvelles relations en 24 h viennent de `network.count_new_relations_24h()` (migration 042),
 * lues à part elles aussi, en cache 5 minutes sous leur propre clé.
 * Route, service et repository sont réels ; la base et Redis sont mockés. `TEST_SKIP_DB=1`.
 */

const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockQueryCache = vi.fn()
const mockQueryPublic = vi.fn()
const mockQueryNetwork = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet, del: vi.fn() } }))

vi.mock('@/lib/database', () => ({
  queryCache: mockQueryCache,
  queryPublic: mockQueryPublic,
  queryNetwork: mockQueryNetwork,
}))

// Le catalogue de la version en cours (16/11 : la source du nombre de communautés) ; illisible par défaut,
// pour que `communities_total` serve de repli.
const mockCatalog = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: {
  current: mockCatalog,
  // 159 : les numéros masqués, lus dans le catalogue simulé.
  hidden: async () => new Set<number>(((await mockCatalog()) as { hidden?: number[] } | null)?.hidden ?? []),
} }))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }

const STATS = {
  users: { total: 37380, onboarded: 16132 },
  connections: {
    followers: 44195509, following: 12910803, withHandle: 23518, withHandleBluesky: 796049,
    withHandleMastodon: 236609, followedOnBluesky: 405175, followedOnMastodon: 55901,
  },
  updated_at: '2026-09-18T13:47:03.495Z',
}

/** Ce que la route renvoie quand tout répond : pg rend un bigint en chaîne. */
const AVEC_NOUVELLES = { ...STATS, connections: { ...STATS.connections, newLast24h: 24005 } }

/** Redis : `stats:global`, `stats:global:communities` et `stats:global:new_relations_24h` sont trois clés distinctes. */
function redisContient(valeurs: Record<string, string | null>) {
  mockRedisGet.mockImplementation(async (key: string) => valeurs[key] ?? null)
}

async function appeler(session: any = SESSION) {
  const { GET } = await import('@/app/api/stats/total/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {}, session)
}

describe('GET /api/stats/total', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockRedisSet.mockResolvedValue(true)
    redisContient({ 'stats:global': JSON.stringify(STATS) })
    mockQueryCache.mockResolvedValue({ rows: [{ communities_total: 10 }] })
    mockQueryNetwork.mockResolvedValue({ rows: [{ total: '24005' }] })
  })

  it('renvoie les stats existantes, inchangées, plus communities.total et connections.newLast24h', async () => {
    const res = await appeler()
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({ ...AVEC_NOUVELLES, communities: { total: 10 } })
  })

  it('lit la colonne communities_total, et la met en cache une heure sous sa propre clé', async () => {
    await appeler()
    expect(mockQueryCache).toHaveBeenCalledTimes(1)
    expect(mockQueryCache.mock.calls[0][0]).toContain('communities_total')
    expect(mockRedisSet).toHaveBeenCalledWith('stats:global:communities', '10', 3600)
  })

  it('cache Redis chaud : la base n’est pas interrogée', async () => {
    redisContient({ 'stats:global': JSON.stringify(STATS), 'stats:global:communities': '12' })
    const res = await appeler()
    expect(res.data.communities).toEqual({ total: 12 })
    expect(mockQueryCache).not.toHaveBeenCalled()
  })

  it('bigint rendu en chaîne par pg : converti en nombre', async () => {
    mockQueryCache.mockResolvedValue({ rows: [{ communities_total: '10' }] })
    expect((await appeler()).data.communities).toEqual({ total: 10 })
  })

  it('0 communauté est une vraie valeur, pas une absence', async () => {
    mockQueryCache.mockResolvedValue({ rows: [{ communities_total: 0 }] })
    expect((await appeler()).data.communities).toEqual({ total: 0 })
  })

  describe('nombre inconnu : le champ est omis, les stats sortent quand même', () => {
    it('colonne absente de cette base (42703)', async () => {
      mockQueryCache.mockRejectedValue(Object.assign(new Error('column "communities_total" does not exist'), { code: '42703' }))
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual(AVEC_NOUVELLES)
      expect(res.data).not.toHaveProperty('communities')
    })

    it('colonne à NULL, ou table vide', async () => {
      mockQueryCache.mockResolvedValue({ rows: [{ communities_total: null }] })
      expect((await appeler()).data).not.toHaveProperty('communities')
      mockQueryCache.mockResolvedValue({ rows: [] })
      expect((await appeler()).data).not.toHaveProperty('communities')
    })
  })

  it('Redis en panne : tout est lu en base, communities compris', async () => {
    mockRedisGet.mockRejectedValue(new Error('ECONNREFUSED'))
    mockQueryPublic.mockResolvedValue({ rows: [{ stats: STATS }] })
    const res = await appeler()
    expect(res.data).toEqual({ ...AVEC_NOUVELLES, communities: { total: 10 } })
  })

  describe('connections.newLast24h', () => {
    it('appelle network.count_new_relations_24h(), et met en cache 5 minutes sous sa propre clé', async () => {
      await appeler()
      expect(mockQueryNetwork).toHaveBeenCalledTimes(1)
      expect(mockQueryNetwork.mock.calls[0][0]).toContain('network.count_new_relations_24h()')
      expect(mockRedisSet).toHaveBeenCalledWith('stats:global:new_relations_24h', '24005', 300)
    })

    it('cache Redis chaud : la base n’est pas interrogée', async () => {
      redisContient({ 'stats:global': JSON.stringify(STATS), 'stats:global:new_relations_24h': '31' })
      const res = await appeler()
      expect(res.data.connections.newLast24h).toBe(31)
      expect(mockQueryNetwork).not.toHaveBeenCalled()
    })

    it('n’est jamais écrit dans stats:global (le NOTIFY le réécrirait sans lui)', async () => {
      redisContient({})
      mockQueryPublic.mockResolvedValue({ rows: [{ stats: STATS }] })
      await appeler()
      const ecrit = mockRedisSet.mock.calls.find(([key]) => key === 'stats:global')
      expect(ecrit).toBeDefined()
      expect(JSON.parse(ecrit![1])).toEqual(STATS)
    })

    it('0 nouvelle relation est une vraie valeur, pas une absence', async () => {
      mockQueryNetwork.mockResolvedValue({ rows: [{ total: '0' }] })
      expect((await appeler()).data.connections.newLast24h).toBe(0)
    })

    it('les autres compteurs de connections ne bougent pas', async () => {
      const { newLast24h, ...reste } = (await appeler()).data.connections
      expect(newLast24h).toBe(24005)
      expect(reste).toEqual(STATS.connections)
    })

    describe('nombre inconnu : le champ est omis, les stats sortent quand même', () => {
      it('migration 042 absente de cette base (42883)', async () => {
        mockQueryNetwork.mockRejectedValue(
          Object.assign(new Error('function network.count_new_relations_24h() does not exist'), { code: '42883' })
        )
        const res = await appeler()
        expect(res.status).toBeUndefined()
        expect(res.data).toEqual({ ...STATS, communities: { total: 10 } })
        expect(res.data.connections).not.toHaveProperty('newLast24h')
      })

      it('droit EXECUTE manquant (42501)', async () => {
        mockQueryNetwork.mockRejectedValue(Object.assign(new Error('permission denied'), { code: '42501' }))
        expect((await appeler()).data.connections).not.toHaveProperty('newLast24h')
      })

      it('valeur NULL, non numérique ou négative, ou aucune ligne', async () => {
        for (const rows of [[{ total: null }], [{ total: 'abc' }], [{ total: '-4' }], []]) {
          mockQueryNetwork.mockResolvedValue({ rows })
          expect((await appeler()).data.connections).not.toHaveProperty('newLast24h')
        }
      })

      it('rien n’est mis en cache quand le nombre est inconnu', async () => {
        mockQueryNetwork.mockRejectedValue(new Error('timeout'))
        await appeler()
        expect(mockRedisSet.mock.calls.some(([key]) => key === 'stats:global:new_relations_24h')).toBe(false)
      })
    })
  })

  it('401 ERR_AUTH_REQUIRED sans session', async () => {
    const res = await appeler(null)
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
  })

  it('les stats globales introuvables restent une erreur, communities n’y change rien', async () => {
    redisContient({})
    mockQueryPublic.mockRejectedValue(new Error('function get_global_stats_v2() does not exist'))
    mockQueryCache.mockImplementation(async (sql: string) => {
      if (sql.includes('communities_total')) return { rows: [{ communities_total: 10 }] }
      throw new Error('relation "global_stats_cache" does not exist')
    })
    const res = await appeler()
    expect(res.status).toBe(500)
    expect(res.data.code).toBe('ERR_SRV_INTERNAL')
    expect(JSON.stringify(res.data)).not.toContain('does not exist')
  })
})
