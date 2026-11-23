import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La table des jetons range un compte Mastodon par son id ET son instance (160, 161) : le `42` de
 * piaille.fr n'est pas le `42` de mastodon.social. Base simulée : on fige le SQL envoyé, et que
 * chaque paramètre envoyé est lu par la requête (Postgres refuse un paramètre jamais référencé).
 */

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'cle-de-test-factice'

const mockQuery = vi.fn()

vi.mock('../../../database', () => ({ queryNextAuth: (...args: unknown[]) => mockQuery(...args) }))
vi.mock('../../../log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const ROW = { id: 'a1', user_id: 'user-1', provider: 'mastodon', provider_account_id: '42', instance: 'https://piaille.fr', access_token: null, refresh_token: null, id_token: null, expires_at: null }

/** Le plus grand `$n` de la requête doit être le nombre de paramètres envoyés. */
function expectParamsMatch(sql: string, params: unknown[]) {
  const used = [...sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1]))
  expect(Math.max(...used)).toBe(params.length)
  for (let i = 1; i <= params.length; i += 1) expect(used).toContain(i)
}

async function repo() {
  const mod = await import('@/lib/repositories/auth/pg-account-repository')
  return mod
}

describe('jetons Mastodon rangés par instance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('hors Mastodon : une seule requête, clé (provider, provider_account_id, instance), instance jamais écrite', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ...ROW, provider: 'bluesky', instance: '' }] })
    const { pgAccountRepository } = await repo()

    await pgAccountRepository.upsertAccount({ user_id: 'user-1', type: 'oauth', provider: 'bluesky', provider_account_id: 'did:plc:a', access_token: 'x' })

    expect(mockQuery).toHaveBeenCalledTimes(1)
    const [sql, params] = mockQuery.mock.calls[0]
    expect(sql).toContain('ON CONFLICT (provider, provider_account_id, instance)')
    const columns = String(sql).match(/INSERT INTO "next-auth".accounts \(([^)]*)\)/)?.[1] ?? ''
    expect(columns).toContain('provider_account_id')
    expect(columns).not.toContain('instance')
    expectParamsMatch(sql, params)
  })

  it('Mastodon, instance connue, ligne du membre trouvée : mise à jour de CETTE ligne, pas d’insertion', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [ROW] })
    const { pgAccountRepository } = await repo()

    await pgAccountRepository.upsertAccount({ user_id: 'user-1', type: 'oauth', provider: 'mastodon', provider_account_id: '42', instance: 'https://piaille.fr', access_token: 'x', scope: 'read' })

    expect(mockQuery).toHaveBeenCalledTimes(1)
    const [sql, params] = mockQuery.mock.calls[0]
    expect(sql).toMatch(/^\s*UPDATE "next-auth".accounts/)
    expect(sql).toContain("provider = 'mastodon' AND user_id =")
    expect(params.slice(-3)).toEqual(['user-1', '42', 'https://piaille.fr'])
    expectParamsMatch(sql, params)
  })

  it('Mastodon, compte neuf : insertion avec son instance, clé à trois colonnes', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [ROW] })
    const { pgAccountRepository } = await repo()

    await pgAccountRepository.upsertAccount({ user_id: 'user-1', type: 'oauth', provider: 'mastodon', provider_account_id: '42', instance: 'https://piaille.fr', access_token: 'x' })

    expect(mockQuery).toHaveBeenCalledTimes(2)
    const [sql, params] = mockQuery.mock.calls[1]
    expect(sql).toContain('INSERT INTO "next-auth".accounts')
    expect(sql).toContain('ON CONFLICT (provider, provider_account_id, instance)')
    expect(params[params.length - 1]).toBe('https://piaille.fr')
    expectParamsMatch(sql, params)
  })

  it('Mastodon par NextAuth (instance inconnue) : ligne neuve sans instance, complétée ensuite', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ...ROW, instance: '' }] })
    const { pgAccountRepository } = await repo()

    await pgAccountRepository.upsertAccount({ user_id: 'user-1', type: 'oauth', provider: 'mastodon', provider_account_id: '42', access_token: 'x' })
    const [, insertParams] = mockQuery.mock.calls[1]
    expect(insertParams[insertParams.length - 1]).toBe('')

    mockQuery.mockResolvedValueOnce({ rowCount: 1 })
    expect(await pgAccountRepository.setMastodonInstance('user-1', '42', 'https://piaille.fr')).toBe(true)
    const [sql, params] = mockQuery.mock.calls[2]
    expect(sql).toContain("a.instance = ''")
    expect(sql).toContain('NOT EXISTS')
    expect(params).toEqual(['user-1', '42', 'https://piaille.fr'])
  })

  it('le compte est à un autre membre (aucune ligne rendue, ou violation d’unicité) : refus « déjà lié »', async () => {
    const { pgAccountRepository, AccountLinkedToAnotherUserError } = await repo()

    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
    await expect(pgAccountRepository.upsertAccount({ user_id: 'user-2', type: 'oauth', provider: 'mastodon', provider_account_id: '42', instance: 'https://piaille.fr' }))
      .rejects.toBeInstanceOf(AccountLinkedToAnotherUserError)

    // L'ancienne contrainte (avant 161) : le même id sur une autre instance lève 23505.
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
    await expect(pgAccountRepository.upsertAccount({ user_id: 'user-2', type: 'oauth', provider: 'mastodon', provider_account_id: '42', instance: 'https://mastodon.social' }))
      .rejects.toBeInstanceOf(AccountLinkedToAnotherUserError)
  })

  it('getAccount Mastodon avec instance : filtrée par instance', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] })
    const { pgAccountRepository } = await repo()

    await pgAccountRepository.getAccount('mastodon', '42', 'https://piaille.fr')

    const [sql, params] = mockQuery.mock.calls[0]
    expect(sql).toContain('AND instance = $3')
    expect(params).toEqual(['mastodon', '42', 'https://piaille.fr'])
  })
})
