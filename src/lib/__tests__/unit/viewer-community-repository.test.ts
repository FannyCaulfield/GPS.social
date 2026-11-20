import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Ma communauté dans le graphe (F6) — ce que le repository ENVOIE à la base et ce qu'il fait de
 * la réponse. `queryGraph` et le logger sont mockés (`TEST_SKIP_DB=1`) ; les trois chemins sont
 * essayés sur vraie base dans integration/pg-viewer-community-repository.test.ts.
 */

const mockQueryGraph = vi.fn()
vi.mock('@/lib/database', () => ({ queryGraph: mockQueryGraph }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const { pgViewerCommunityRepository } = await import('@/lib/repositories/graph/pg-viewer-community-repository')

const USER = '7f1c2a4e-1111-4222-8333-444455556666'
const sql = () => String(mockQueryGraph.mock.calls.at(-1)![0])

beforeEach(() => {
  mockQueryGraph.mockReset()
})

describe('pgViewerCommunityRepository.resolveViewerCommunity', () => {
  it('une requête, pour la personne donnée, par les trois chemins dans l’ordre', async () => {
    mockQueryGraph.mockResolvedValue({ rows: [{ community: 6 }] })
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(6)

    expect(mockQueryGraph).toHaveBeenCalledTimes(1)
    expect(mockQueryGraph.mock.calls[0][1]).toEqual([USER])
    const text = sql()
    const twitter = text.indexOf(`sa.provider = 'twitter'`)
    const bluesky = text.indexOf(`sa.provider = 'bluesky'`)
    const mastodon = text.indexOf(`sa.provider = 'mastodon'`)
    expect(twitter).toBeGreaterThan(-1)
    expect(bluesky).toBeGreaterThan(twitter)
    expect(mastodon).toBeGreaterThan(bluesky)
    // Mastodon : identifiant ET instance.
    expect(text).toContain(`own_pa.platform_instance = COALESCE(sa.instance, '')`)
    expect(text).toMatch(/ORDER BY c\.priority ASC\s+LIMIT 1/)
    // Les identifiants X à 19 chiffres (comptes créés depuis mi-2018) sont acceptés.
    expect(text).toContain(`'^([0-9]{1,18}|[1-8][0-9]{18})$'`)
    // La version en cours du graphe (C6), jamais une table nommée.
    expect(text).toContain('graph.graph_current')
    expect(text).not.toMatch(/graph_nodes_/)
  })

  it('aucune lecture de sub_community', async () => {
    mockQueryGraph.mockResolvedValue({ rows: [] })
    await pgViewerCommunityRepository.resolveViewerCommunity(USER)
    expect(sql()).not.toMatch(/sub_community/i)
  })

  it('null sans pont vers le graphe', async () => {
    mockQueryGraph.mockResolvedValue({ rows: [] })
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBeNull()
  })

  it('communauté 0 rendue telle quelle ; valeur en texte (bigint) convertie', async () => {
    mockQueryGraph.mockResolvedValueOnce({ rows: [{ community: 0 }] })
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(0)
    mockQueryGraph.mockResolvedValueOnce({ rows: [{ community: '9' }] })
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(USER)).toBe(9)
  })

  it('une erreur de la base remonte', async () => {
    mockQueryGraph.mockRejectedValue(new Error('permission denied for view graph_current'))
    await expect(pgViewerCommunityRepository.resolveViewerCommunity(USER)).rejects.toThrow('permission denied')
  })
})

