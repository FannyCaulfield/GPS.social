import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * registerInstance : enregistrement de l'application OAuth d'une instance Fediverse.
 * Base simulée (queryInstances) : on fige la requête (DO NOTHING, pas DO UPDATE qui exige le droit
 * UPDATE absent du rôle applicatif 037) et l'absence de secret dans les journaux.
 */
const mockQuery = vi.fn()
const mockLogError = vi.fn()

vi.mock('@/lib/database', () => ({ queryInstances: mockQuery }))
vi.mock('@/lib/log_utils', () => ({ default: { logError: mockLogError, logWarning: vi.fn(), logInfo: vi.fn() } }))

const INPUT = {
  host: 'Pixelfed.Social',
  instance_type: 'pixelfed',
  client_id: '2035340',
  client_secret: 'secret-a-ne-jamais-journaliser',
  scopes: ['read'],
}

async function repo() {
  const { pgFediverseInstanceRepository } = await import('@/lib/repositories/instances/pg-fediverse-instance-repository')
  return pgFediverseInstanceRepository
}

describe('pgFediverseInstanceRepository.registerInstance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('INSERT … ON CONFLICT (host) DO NOTHING, jamais DO UPDATE', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'i1', host: 'pixelfed.social' }] })
    const row = await (await repo()).registerInstance(INPUT)

    expect(row).toEqual({ id: 'i1', host: 'pixelfed.social' })
    const [sql, params] = mockQuery.mock.calls[0]
    expect(sql).toMatch(/ON CONFLICT \(host\) DO NOTHING/)
    expect(sql).not.toMatch(/DO UPDATE/)
    expect(params[0]).toBe('pixelfed.social')
  })

  it('conflit (enregistrée entre-temps) : rend la ligne existante', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 'premiere', host: 'pixelfed.social' }] })
    const row = await (await repo()).registerInstance(INPUT)

    expect(row.id).toBe('premiere')
    expect(mockQuery.mock.calls[1][0]).toMatch(/SELECT \* FROM instances\.fediverse_instances WHERE host = \$1/)
  })

  it('en erreur, ne journalise ni client_secret ni client_id', async () => {
    mockQuery.mockRejectedValueOnce(Object.assign(new Error('permission denied for table fediverse_instances'), { code: '42501' }))
    await expect((await repo()).registerInstance(INPUT)).rejects.toThrow('permission denied')

    const journal = JSON.stringify(mockLogError.mock.calls)
    expect(journal).not.toContain('secret-a-ne-jamais-journaliser')
    expect(journal).not.toContain('2035340')
    expect(journal).toContain('pixelfed.social')
  })
})
