import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/auth/mastodon — la liste des instances connues (écran de saisie de l'instance).
 *
 * Avant : seule erreur possible, 500. Ici : Redis en panne est absorbé par le repli base ;
 * base injoignable = 503 (la liste est indisponible, pas cassée) ; le reste = 500.
 * Entièrement mocké. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockGetAllInstances = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any) => Promise<any>) => {
    return async (request: any, data: any) => handler(request, data)
  },
}))

vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet, set: mockRedisSet } }))

vi.mock('@/lib/repositories/auth/pg-mastodon-instance-repository', () => ({
  pgMastodonInstanceRepository: { getAllInstances: mockGetAllInstances },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

async function appeler() {
  const { GET } = await import('@/app/api/auth/mastodon/route')
  return (GET as any)({}, {})
}

describe('GET /api/auth/mastodon', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue('OK')
    mockGetAllInstances.mockResolvedValue([{ instance: 'piaille.fr' }, { instance: 'mastodon.social' }])
  })

  it('sert le cache Redis quand il existe, sans toucher la base', async () => {
    mockRedisGet.mockResolvedValue(JSON.stringify(['piaille.fr']))
    const res = await appeler()
    expect(res.data).toEqual({ instances: ['piaille.fr'] })
    expect(mockGetAllInstances).not.toHaveBeenCalled()
  })

  it('lit la base et remplit le cache quand Redis est vide', async () => {
    const res = await appeler()
    expect(res.data).toEqual({ instances: ['piaille.fr', 'mastodon.social'] })
    expect(mockRedisSet).toHaveBeenCalledWith('mastodon:instances', JSON.stringify(['piaille.fr', 'mastodon.social']))
  })

  it('Redis en panne : repli sur la base, réponse normale', async () => {
    mockRedisGet.mockRejectedValue(new Error('ECONNREFUSED'))
    mockRedisSet.mockRejectedValue(new Error('ECONNREFUSED'))
    const res = await appeler()
    expect(res.status).toBeUndefined()
    expect(res.data.instances).toHaveLength(2)
  })

  it('503 ERR_SRV_UNAVAILABLE quand Redis ET la base manquent', async () => {
    mockRedisGet.mockRejectedValue(new Error('ECONNREFUSED'))
    mockGetAllInstances.mockRejectedValue(new Error('Connection terminated unexpectedly'))
    const res = await appeler()
    expect(res.status).toBe(503)
    expect(res.data).toEqual({ error: 'Failed to fetch instances', code: 'ERR_SRV_UNAVAILABLE' })
  })
})
