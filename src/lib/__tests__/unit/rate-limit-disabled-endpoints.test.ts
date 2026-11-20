import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, isRateLimitDisabled, resetRateLimit } from '@/lib/validation/rate-limit'

/**
 * RATE_LIMIT_DISABLED_ENDPOINTS coupe la limite des seules routes nommées, le temps d'une campagne
 * e2e ; absente, rien ne change.
 */
describe('RATE_LIMIT_DISABLED_ENDPOINTS', () => {
  afterEach(async () => {
    vi.unstubAllEnvs()
    await resetRateLimit('/api/stats/relations', 'user-a')
    await resetRateLimit('/api/follow-jobs', 'user-a')
  })

  it('absente : la limite de la route s’applique (60 / 5 min pour /api/stats/relations)', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED_ENDPOINTS', '')
    let last = await checkRateLimit('/api/stats/relations', 'user-a')
    for (let i = 1; i < 61; i++) last = await checkRateLimit('/api/stats/relations', 'user-a')
    expect(last.allowed).toBe(false)
  })

  it('nommée : la route n’est jamais limitée', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED_ENDPOINTS', '/api/my_network, /api/stats/relations')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let i = 0; i < 200; i++) expect((await checkRateLimit('/api/stats/relations', 'user-a')).allowed).toBe(true)
  })

  it('une route non nommée garde sa limite', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED_ENDPOINTS', '/api/my_network')
    expect(isRateLimitDisabled('/api/follow-jobs')).toBe(false)
    let last = await checkRateLimit('/api/follow-jobs', 'user-a')
    for (let i = 1; i < 61; i++) last = await checkRateLimit('/api/follow-jobs', 'user-a')
    expect(last.allowed).toBe(false)
  })

  it('correspondance exacte : un préfixe ne suffit pas', () => {
    vi.stubEnv('RATE_LIMIT_DISABLED_ENDPOINTS', '/api/stats')
    expect(isRateLimitDisabled('/api/stats/relations')).toBe(false)
  })
})
