import { describe, expect, it, vi } from 'vitest'

/**
 * Le plafond de network.search_accounts_page par liste (Recherche v3, 14/10/2026) :
 * « Lié » attend jusqu'à 30 s (premier appel à froid d'un très gros compte), les autres listes 5 s. Base et logger mockés.
 */
const mockQuery = vi.fn()

vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  transactionNetwork: async (run: (client: any) => Promise<any>) => run({ query: mockQuery }),
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

describe('plafond de la recherche par liste', () => {
  it('« Lié » : 30 s ; Tous, Pertinent, Populaire : 5 s', async () => {
    const { pgSearchRepository, SEARCH_LINKED_TIMEOUT_MS, SEARCH_ACCOUNTS_TIMEOUT_MS } = await import('@/lib/repositories/network/pg-search-repository')
    expect(SEARCH_LINKED_TIMEOUT_MS).toBe(30_000)
    expect(SEARCH_ACCOUNTS_TIMEOUT_MS).toBe(5_000)
    for (const [list, timeout] of [['linked', 30_000], ['all', 5_000], ['relevant', 5_000], ['popular', 5_000]] as const) {
      mockQuery.mockReset()
      mockQuery.mockResolvedValue({ rows: [] })
      await pgSearchRepository.searchAccounts('user-1', list, null, 20, null, null)
      expect(mockQuery.mock.calls[0][0]).toBe(`SET LOCAL statement_timeout = ${timeout}`)
    }
  })

  it('la carte d’une personne garde 5 s', async () => {
    const { pgSearchRepository } = await import('@/lib/repositories/network/pg-search-repository')
    mockQuery.mockReset()
    mockQuery.mockResolvedValue({ rows: [] })
    await pgSearchRepository.searchAccountCard('user-1', 'i:00000000-0000-4000-8000-000000000001')
    expect(mockQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 5000')
  })
})
