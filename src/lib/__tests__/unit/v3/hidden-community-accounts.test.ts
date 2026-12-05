import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Une communauté masquée (159) : depuis le 05/12 (Fanny), ses comptes ne sont plus des points de la
 * carte, ni des noms, ni des comptes du « @ », ni des places allumées par le feed ou la recherche, ni
 * des résultats de /discover (recherche, carte de profil). Ils restent dans Relations et dans « Mes
 * abonnements » ; la recherche de l'app garde mes relations. Repository, catalogue, Redis et identités
 * mockés : ce qui est vérifié ici, c'est le filtre des services. Le filtre des points (fond, tuiles) est
 * dans le SQL : `graph-map-network.test.ts`.
 */

const HIDDEN = 13
const mockHidden = vi.fn()
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { hidden: mockHidden } }))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(async () => null), set: vi.fn(async () => true) } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/services/memberIdentityService', () => ({ memberIdentitiesByIdentityOf: vi.fn(async () => new Map()) }))

const VERSION = { id: 7, calculatedAt: '2026-10-18T00:00:00.000Z' }
const repo = {
  currentVersion: vi.fn(async () => VERSION),
  names: vi.fn(),
  screenAccounts: vi.fn(),
  feedAuthors: vi.fn(),
  account: vi.fn(),
}
vi.mock('@/lib/repositories/graph/pg-graph-map-repository', () => ({ pgGraphMapRepository: repo }))
const discoverRepo = { search: vi.fn(), profile: vi.fn() }
vi.mock('@/lib/repositories/graph/pg-discover-repository', () => ({
  pgDiscoverRepository: discoverRepo,
  PG_INVALID_PARAMETER_VALUE: '22023',
  PG_UNDEFINED_FUNCTION: '42883',
}))

const { graphMapService } = await import('@/lib/services/graphMapService')
const { discoverService } = await import('@/lib/services/discoverService')

const VERSION_ROW = { id: 7, calculated_at: '2026-10-18T00:00:00.000Z' }

beforeEach(() => {
  vi.clearAllMocks()
  mockHidden.mockResolvedValue(new Set([HIDDEN]))
})

describe('la carte de l’app', () => {
  it('les noms : sans ceux d’une communauté masquée, après Redis', async () => {
    repo.names.mockResolvedValue({
      version: VERSION,
      names: [
        { key: 'x:1', name: 'Le Monde', x: 0.1, y: 0.1, community: 2 },
        { key: 'x:2', name: 'Caché', x: 0.2, y: 0.2, community: HIDDEN },
      ],
    })
    const response = await graphMapService.names()
    expect(response?.names.map((n) => n.key)).toEqual(['x:1'])
    // sans communauté masquée (ou catalogue illisible) : tout
    mockHidden.mockRejectedValue(new Error('redis down'))
    expect((await graphMapService.names())?.names).toHaveLength(2)
  })

  it('le « @ » : sans eux ; `total` perd ceux qui étaient rendus', async () => {
    const account = (id: string, community: number | null) => ({
      key: `i:${id}`, identityId: id, name: id, handle: id, handleNetwork: 'bluesky', avatarUrl: null,
      community, x: 0.5, y: 0.5, picked: 'top',
    })
    repo.screenAccounts.mockResolvedValue({
      version: VERSION,
      accounts: [account('a', 2), account('b', HIDDEN), account('c', null)],
      total: 40,
    })
    const response = await graphMapService.screen('u', { minX: 0, maxX: 1, minY: 0, maxY: 1 })
    expect(response?.accounts.map((a) => a.identityId)).toEqual(['a', 'c'])
    expect(response?.total).toBe(39)
  })

  it('« Voir sur la carte » : pas de place pour un compte d’une communauté masquée', async () => {
    repo.account.mockResolvedValue({ version: VERSION, account: { key: 'x:2', name: 'Caché', x: 0.2, y: 0.2, community: HIDDEN } })
    expect(await graphMapService.account('x:2')).toBeNull()
    repo.account.mockResolvedValue({ version: VERSION, account: { key: 'x:1', name: 'Le Monde', x: 0.1, y: 0.1, community: 2 } })
    expect((await graphMapService.account('x:1'))?.account.key).toBe('x:1')
  })

  it('les places du feed et de la recherche : sans eux (le post et la ligne restent ailleurs)', async () => {
    repo.feedAuthors.mockResolvedValue({
      version: VERSION,
      rows: [
        { ...VERSION_ROW, author_key: 'x:1', x: 0.1, y: 0.1, community: 2, sub_community: null },
        { ...VERSION_ROW, author_key: 'x:2', x: 0.2, y: 0.2, community: HIDDEN, sub_community: null },
      ],
    })
    const positions = await graphMapService.searchAccounts('u', ['x:1', 'x:2'])
    expect(Object.keys(positions?.authors ?? {})).toEqual(['x:1'])
    expect(positions?.authors['x:1']).toEqual({ x: 0.1, y: 0.1, community: 2, sub: null })
  })
})

describe('/discover, sans compte', () => {
  it('la recherche : les candidats d’une communauté masquée sont retirés avant le tri', async () => {
    discoverRepo.search.mockResolvedValue([
      { key: 'x:2', name: 'A', handle: null, handleNetwork: null, avatarUrl: null, community: HIDDEN },
      { key: 'x:1', name: 'Le Monde', handle: null, handleNetwork: null, avatarUrl: null, community: 2 },
    ])
    expect((await discoverService.search('abc')).map((a) => a.key)).toEqual(['x:1'])
  })

  it('la carte de profil : la même réponse qu’une clé inconnue', async () => {
    discoverRepo.profile.mockResolvedValue({ key: 'x:2', name: 'Caché', avatarUrl: null, community: HIDDEN, sub: null, networks: [] })
    expect(await discoverService.profile('x:2')).toBeNull()
    discoverRepo.profile.mockResolvedValue({ key: 'x:1', name: 'Le Monde', avatarUrl: null, community: 2, sub: null, networks: [] })
    expect((await discoverService.profile('x:1'))?.key).toBe('x:1')
  })
})
