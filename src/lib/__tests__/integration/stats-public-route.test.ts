import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/stats/public — les stats globales de la page Découvrir, sans session, plus
 * `stats.communities.total` (même source que `/api/stats/total`, voir `stats-total-route.test.ts`).
 *
 * Route, service et repository sont réels ; la base et Redis sont mockés. `TEST_SKIP_DB=1`.
 */

const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockQueryCache = vi.fn()
const mockQueryPublic = vi.fn()
const mockQueryNetwork = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: (request: any, data: any) => Promise<any>) => {
    return async (request: any, data: any) => handler(request, data)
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

const STATS = {
  users: { total: 37380, onboarded: 16132 },
  connections: {
    followers: 44195509, following: 12910803, withHandle: 23518, withHandleBluesky: 796049,
    withHandleMastodon: 236609, followedOnBluesky: 405175, followedOnMastodon: 55901,
  },
  updated_at: '2026-09-18T13:47:03.495Z',
}

function redisContient(valeurs: Record<string, string | null>) {
  mockRedisGet.mockImplementation(async (key: string) => valeurs[key] ?? null)
}

async function appeler() {
  const { GET } = await import('@/app/api/stats/public/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {})
}

describe('GET /api/stats/public', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockRedisSet.mockResolvedValue(true)
    redisContient({ 'stats:global': JSON.stringify(STATS) })
    mockQueryCache.mockResolvedValue({ rows: [{ communities_total: 10 }] })
  })

  it('sans session : l’enveloppe existante, inchangée, plus stats.communities.total', async () => {
    const res = await appeler()
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({
      success: true,
      stats: {
        users: STATS.users,
        connections: STATS.connections,
        communities: { total: 10 },
        updated_at: STATS.updated_at,
      },
    })
  })

  it('le nombre de communautés est celui du catalogue de la version en cours (celui de /discover), pas communities_total', async () => {
    mockCatalog.mockResolvedValueOnce({ version: 9, communities: Array.from({ length: 17 }, (_, id) => ({ id, name: { fr: `C${id}`, en: `C${id}` }, hue: id })) })
    const res = await appeler()
    expect(res.data.stats.communities).toEqual({ total: 17 })
  })

  it('cache Redis chaud : la base n’est pas interrogée', async () => {
    redisContient({ 'stats:global': JSON.stringify(STATS), 'stats:global:communities': '12' })
    const res = await appeler()
    expect(res.data.stats.communities).toEqual({ total: 12 })
    expect(mockQueryCache).not.toHaveBeenCalled()
  })

  it('colonne absente de cette base : le champ est omis, le reste sort quand même', async () => {
    mockQueryCache.mockRejectedValue(Object.assign(new Error('column "communities_total" does not exist'), { code: '42703' }))
    const res = await appeler()
    expect(res.status).toBeUndefined()
    expect(res.data.success).toBe(true)
    expect(res.data.stats).toEqual(STATS)
    expect(res.data.stats).not.toHaveProperty('communities')
  })

  it('connections.newLast24h reste hors de la réponse publique : réservé à /api/stats/total', async () => {
    mockQueryNetwork.mockResolvedValue({ rows: [{ total: '24005' }] })
    redisContient({ 'stats:global': JSON.stringify(STATS), 'stats:global:new_relations_24h': '24005' })
    const res = await appeler()
    expect(res.data.stats.connections).toEqual(STATS.connections)
    expect(mockQueryNetwork).not.toHaveBeenCalled()
  })

  it('la réponse publique reste une liste fermée de champs', async () => {
    redisContient({ 'stats:global': JSON.stringify({ ...STATS, interne: 'ne doit pas sortir' }) })
    const res = await appeler()
    expect(Object.keys(res.data.stats).sort()).toEqual(['communities', 'connections', 'updated_at', 'users'])
  })

  it('stats globales introuvables : 500 ERR_SRV_INTERNAL, sans détail de la base', async () => {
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
