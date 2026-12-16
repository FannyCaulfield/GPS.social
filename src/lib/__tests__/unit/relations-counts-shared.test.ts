import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 193 : les chiffres « Mes relations » calculés une fois par la première page d'À suivre et gardés pour
 * GET /api/stats/relations, demandé en même temps par l'écran. Redis remplacé par une table en mémoire,
 * les repositories par des fonctions simulées.
 */

const store = new Map<string, string>()
let fingerprint: string | null = 'fp'

vi.mock('@/lib/redis', () => ({
  redis: {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value)
      return true
    }),
    setNxEx: vi.fn(async (key: string, value: string) => {
      if (store.has(key)) return false
      store.set(key, value)
      return true
    }),
    del: vi.fn(async (key: string) => store.delete(key)),
  },
}))
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: {
    getJobsFingerprint: vi.fn(async () => {
      if (fingerprint === null) throw new Error('db down')
      return fingerprint
    }),
  },
}))
vi.mock('@/lib/repositories/jobs/pg-follow-jobs-repository', () => ({
  pgFollowJobsRepository: { getStatus: vi.fn(async () => null) },
}))
const mockGetCounts = vi.fn()
vi.mock('@/lib/repositories/network/pg-relations-counts-repository', () => ({
  pgRelationsCountsRepository: { getCounts: mockGetCounts },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const COUNTS = { reconnected: 4, reconnectable: 12 }

beforeEach(() => {
  store.clear()
  fingerprint = 'fp'
  mockGetCounts.mockReset()
  mockGetCounts.mockResolvedValue({ reconnected: 1, reconnectable: 2 })
})

async function service() {
  return (await import('@/lib/services/relationsCountsService')).relationsCountsService
}

describe('relationsCountsService (193)', () => {
  it('la première page garde ses chiffres : GET /api/stats/relations les lit sans calcul', async () => {
    const s = await service()
    const result = await s.withCountsFromToFollow('u1', async () => ({ result: 'page', counts: COUNTS }))
    expect(result).toBe('page')
    expect(await s.getCounts('u1')).toEqual(COUNTS)
    expect(mockGetCounts).not.toHaveBeenCalled()
    expect([...store.keys()].some((key) => key.endsWith(':lock'))).toBe(false)
  })

  it('demandés pendant le calcul de la première page : on attend ses chiffres, pas de second calcul', async () => {
    const s = await service()
    let finish!: () => void
    const gate = new Promise<void>((resolve) => { finish = resolve })
    const page = s.withCountsFromToFollow('u1', async () => {
      await gate
      return { result: 'page', counts: COUNTS }
    })
    // Laisser la page prendre le verrou avant la lecture des chiffres.
    await new Promise((resolve) => setTimeout(resolve, 5))
    const counts = s.getCounts('u1')
    setTimeout(finish, 50)
    expect(await counts).toEqual(COUNTS)
    expect(await page).toBe('page')
    expect(mockGetCounts).not.toHaveBeenCalled()
  })

  it('193 absente (pas de chiffres) : verrou rendu, GET /api/stats/relations calcule comme avant', async () => {
    const s = await service()
    await s.withCountsFromToFollow('u1', async () => ({ result: null, counts: null }))
    expect(await s.getCounts('u1')).toEqual({ reconnected: 1, reconnectable: 2 })
    expect(mockGetCounts).toHaveBeenCalledTimes(1)
  })

  it('la page échoue : verrou rendu, l\'erreur remonte, rien n\'est gardé', async () => {
    const s = await service()
    await expect(s.withCountsFromToFollow('u1', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(store.size).toBe(0)
  })

  it('empreinte illisible : la page passe, rien n\'est gardé ; les chiffres se calculent', async () => {
    fingerprint = null
    const s = await service()
    expect(await s.withCountsFromToFollow('u1', async () => ({ result: 'page', counts: COUNTS }))).toBe('page')
    expect(store.size).toBe(0)
    expect(await s.getCounts('u1')).toEqual({ reconnected: 1, reconnectable: 2 })
  })

  it('calcul des chiffres trop long (57014) : 503 ERR_SRV_UNAVAILABLE', async () => {
    mockGetCounts.mockRejectedValue(Object.assign(new Error('canceling statement'), { code: '57014' }))
    const s = await service()
    await expect(s.getCounts('u1')).rejects.toMatchObject({ status: 503, code: 'ERR_SRV_UNAVAILABLE' })
  })
})
