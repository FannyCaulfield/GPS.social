import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * C6 — le service du catalogue des communautés : Redis par version, base en repli, jamais
 * d'exception. Repository, version en cours, Redis et logger mockés.
 */

const mockCatalog = vi.fn()
const mockCurrentVersion = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()

vi.mock('@/lib/repositories/graph/pg-graph-map-repository', () => ({ pgGraphMapRepository: { communityCatalog: mockCatalog } }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockCurrentVersion } }))
vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const { communityCatalogService, communityCatalogKey, parseCatalog } = await import('@/lib/services/communityCatalogService')

const CATALOG = {
  version: 3,
  communities: [
    { id: 0, name: { fr: 'Jeux vidéo', en: 'Gaming' }, hue: 0 },
    { id: 14, name: { fr: 'Cuisine', en: 'Cooking' }, hue: 11 },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  mockCurrentVersion.mockResolvedValue({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
  mockCatalog.mockResolvedValue(CATALOG)
  mockRedisGet.mockResolvedValue(null)
  mockRedisSet.mockResolvedValue(true)
})

describe('communityCatalogService', () => {
  it('lu en base, gardé 1 h sous une clé par version', async () => {
    expect(await communityCatalogService.current()).toEqual(CATALOG)
    expect(mockRedisGet).toHaveBeenCalledWith('graph:catalog3:3')
    expect(mockRedisSet).toHaveBeenCalledWith('graph:catalog3:3', JSON.stringify(CATALOG), 3600)
  })

  it('en cache pour la version en cours : la base n’est pas lue', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify(CATALOG))
    expect(await communityCatalogService.current()).toEqual(CATALOG)
    expect(mockCatalog).not.toHaveBeenCalled()
  })

  it('une entrée d’une autre version ou illisible : relue en base', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify({ ...CATALOG, version: 2 }))
    await communityCatalogService.current()
    expect(mockCatalog).toHaveBeenCalledTimes(1)
    mockRedisGet.mockResolvedValue('{pas du json')
    await communityCatalogService.current()
    expect(mockCatalog).toHaveBeenCalledTimes(2)
  })

  it('base en panne, Redis en panne, ou aucune communauté : null, jamais d’exception', async () => {
    mockRedisGet.mockRejectedValue(new Error('redis down'))
    mockRedisSet.mockRejectedValue(new Error('redis down'))
    expect(await communityCatalogService.current()).toEqual(CATALOG)

    mockCatalog.mockRejectedValue(new Error('relation "graph.communities" does not exist'))
    expect(await communityCatalogService.current()).toBeNull()

    mockCatalog.mockResolvedValue(null)
    expect(await communityCatalogService.current()).toBeNull()
  })

  it('has : tout numéro de la version, même au-delà de dix ; faux sinon, ou sans catalogue', async () => {
    expect(await communityCatalogService.has(14)).toBe(true)
    expect(await communityCatalogService.has(3)).toBe(false)
    mockCatalog.mockResolvedValue(null)
    expect(await communityCatalogService.has(0)).toBe(false)
  })

  it('parseCatalog : la forme attendue seulement', () => {
    expect(parseCatalog(JSON.stringify(CATALOG))).toEqual(CATALOG)
    expect(parseCatalog(JSON.stringify({ version: 3, communities: [] }))).toBeNull()
    expect(parseCatalog(JSON.stringify({ version: 3, communities: [{ id: 1, name: { fr: 'x' }, hue: 1 }] }))).toBeNull()
    expect(parseCatalog(null)).toBeNull()
    // 083 : la description (nom long) est facultative, mais bien formée si elle est là.
    const described = { version: 3, communities: [{ id: 0, name: { fr: 'Tech', en: 'Tech' }, description: { fr: 'Tech, web et design', en: 'Tech, web and design' }, hue: 2 }] }
    expect(parseCatalog(JSON.stringify(described))).toEqual(described)
    expect(parseCatalog(JSON.stringify({ version: 3, communities: [{ id: 0, name: { fr: 'Tech', en: 'Tech' }, description: { fr: 'x' }, hue: 2 }] }))).toBeNull()
    // Nouvelle clé avec les communautés masquées (159) : un catalogue gardé sous l'ancienne n'est plus relu.
    expect(communityCatalogKey(9)).toBe('graph:catalog3:9')
    // 159 : `hidden` facultatif, une liste de numéros entiers.
    expect(parseCatalog(JSON.stringify({ ...CATALOG, hidden: [13] }))).toEqual({ ...CATALOG, hidden: [13] })
    expect(parseCatalog(JSON.stringify({ ...CATALOG, hidden: ['13'] }))).toBeNull()
    expect(parseCatalog(JSON.stringify({ ...CATALOG, hidden: 13 }))).toBeNull()
  })

  it('hidden : les numéros masqués du catalogue (159) ; aucun sans la liste ou sans catalogue', async () => {
    mockCatalog.mockResolvedValue({ ...CATALOG, hidden: [13] })
    expect([...(await communityCatalogService.hidden())]).toEqual([13])
    expect(await communityCatalogService.has(13)).toBe(false)
    mockCatalog.mockResolvedValue(CATALOG)
    expect((await communityCatalogService.hidden()).size).toBe(0)
    mockCatalog.mockResolvedValue(null)
    expect((await communityCatalogService.hidden()).size).toBe(0)
  })
})
