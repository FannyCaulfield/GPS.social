import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Ma communauté dans le graphe (F6 ; 185, une seule règle) — ce que le repository ENVOIE à la base
 * et ce qu'il fait de la réponse. La base et le logger sont mockés (`TEST_SKIP_DB=1`) ; la règle de
 * `network.member_place` est essayée sur vraie base dans integration/pg-member-place.test.ts.
 */

const mockQueryGraph = vi.fn()
const mockClientQuery = vi.fn()
vi.mock('@/lib/database', () => ({
  queryGraph: mockQueryGraph,
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const { pgViewerCommunityRepository } = await import('@/lib/repositories/graph/pg-viewer-community-repository')

const USER = '7f1c2a4e-1111-4222-8333-444455556666'
const sql = () => String(mockQueryGraph.mock.calls.at(-1)![0])

const placeSql = () => String(mockClientQuery.mock.calls.at(-1)![0])
let placeResult: { rows: any[] } | Error = { rows: [] }

beforeEach(() => {
  mockQueryGraph.mockReset()
  mockClientQuery.mockReset()
  placeResult = { rows: [] }
  mockClientQuery.mockImplementation(async (text: string) => {
    if (String(text).startsWith('SET LOCAL')) return { rows: [] }
    if (placeResult instanceof Error) throw placeResult
    return placeResult
  })
})

describe('pgViewerCommunityRepository.memberPlace (185)', () => {
  it('une lecture de network.member_place, pour la personne donnée, plafonnée à 10 s', async () => {
    placeResult = { rows: [{ source: 'node', community: 6, sub_community: '6.3' }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toEqual({ source: 'node', community: 6, sub: '6.3' })
    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 10000')
    expect(placeSql()).toContain('network.member_place($1::uuid)')
    expect(mockClientQuery.mock.calls.at(-1)![1]).toEqual([USER])
    // Plus de règle en dur dans l'app : ni pont vers X ni table de nœuds.
    expect(placeSql()).not.toMatch(/social_accounts|platform_accounts|graph_nodes_/)
    expect(mockQueryGraph).not.toHaveBeenCalled()
  })

  it('la personne morale inscrite : son nœud, sa sous-communauté', async () => {
    placeResult = { rows: [{ source: 'public_account', community: 2, sub_community: '2.0' }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toEqual({ source: 'public_account', community: 2, sub: '2.0' })
  })

  it('d’après mes abonnements (median) : jamais de sous-communauté', async () => {
    placeResult = { rows: [{ source: 'median', community: 4, sub_community: '4.1' }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toEqual({ source: 'median', community: 4, sub: null })
  })

  it('sous-communauté mal formée ignorée ; source inconnue ou communauté illisible : pas de place', async () => {
    placeResult = { rows: [{ source: 'node', community: '9', sub_community: 'bruit' }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toEqual({ source: 'node', community: 9, sub: null })
    placeResult = { rows: [{ source: 'autre', community: 9, sub_community: null }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toBeNull()
    placeResult = { rows: [{ source: 'node', community: null, sub_community: null }] }
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toBeNull()
  })

  it('aucune ligne : pas de place', async () => {
    expect(await pgViewerCommunityRepository.memberPlace(USER)).toBeNull()
  })

  it('une erreur de la base remonte (185 absente : 42883)', async () => {
    placeResult = Object.assign(new Error('function network.member_place(uuid) does not exist'), { code: '42883' })
    await expect(pgViewerCommunityRepository.memberPlace(USER)).rejects.toThrow('does not exist')
  })
})

describe('pgViewerCommunityRepository.resolveViewerCommunity : la communauté de ma place', () => {
  it('X lié, abonnements, personne morale : la communauté, quelle que soit la source', async () => {
    for (const source of ['node', 'median', 'public_account']) {
      placeResult = { rows: [{ source, community: 6, sub_community: null }] }
      expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(6)
    }
    expect(placeSql()).toContain('network.member_place($1::uuid)')
  })

  it('communauté 0 rendue telle quelle ; valeur en texte (bigint) convertie', async () => {
    placeResult = { rows: [{ source: 'node', community: 0, sub_community: null }] }
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(0)
    placeResult = { rows: [{ source: 'median', community: '9', sub_community: null }] }
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(9)
  })

  it('null sans place', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBeNull()
  })

  it('une erreur de la base remonte', async () => {
    placeResult = new Error('permission denied for function member_place')
    await expect(pgViewerCommunityRepository.resolveViewerCommunity(USER)).rejects.toThrow('permission denied')
  })
})

