import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * readShared (14/12) : une valeur commune calculée une fois quand elle manque, quel que soit le nombre
 * de lectures en même temps. Redis remplacé par une table en mémoire (get, set, setNxEx, del).
 */

const store = new Map<string, string>()
let redisDown = false

vi.mock('@/lib/redis', () => ({
  redis: {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value)
      return true
    }),
    setNxEx: vi.fn(async (key: string, value: string) => {
      if (redisDown) return null
      if (store.has(key)) return false
      store.set(key, value)
      return true
    }),
    del: vi.fn(async (key: string) => store.delete(key)),
  },
}))

const OPTIONS = { lockSeconds: 30, waitMs: 300, pollMs: 10 }

beforeEach(() => {
  store.clear()
  redisDown = false
})

describe('readShared', () => {
  it('une durée qui dépend de la valeur calculée', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    const { redis } = await import('@/lib/redis')
    await readShared('t', (value) => (value === 'court' ? 300 : 86400), async () => 'court', OPTIONS)
    expect(redis.set).toHaveBeenCalledWith('t', 'court', 300)
  })

  it('en cache : rendue telle quelle, sans calcul', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    store.set('k', 'v')
    const compute = vi.fn(async () => 'x')
    expect(await readShared('k', 60, compute, OPTIONS)).toBe('v')
    expect(compute).not.toHaveBeenCalled()
  })

  it('des lectures en même temps : un seul calcul, gardé, verrou rendu', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    let release!: (value: string) => void
    const compute = vi.fn(() => new Promise<string>((resolve) => { release = resolve }))
    const reads = Promise.all([1, 2, 3].map(() => readShared('k', 60, compute, OPTIONS)))
    await vi.waitFor(() => expect(compute).toHaveBeenCalled())
    release('v')
    expect(await reads).toEqual(['v', 'v', 'v'])
    expect(compute).toHaveBeenCalledTimes(1)
    expect(store.get('k')).toBe('v')
    expect(store.has('k:lock')).toBe(false)
  })

  it('verrou pris ailleurs : attend la valeur de l’autre processus, sans calculer', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    store.set('k:lock', '1')
    setTimeout(() => store.set('k', 'ailleurs'), 30)
    const compute = vi.fn(async () => 'ici')
    expect(await readShared('k', 60, compute, OPTIONS)).toBe('ailleurs')
    expect(compute).not.toHaveBeenCalled()
  })

  it('verrou rendu ailleurs sans valeur (calcul en échec) : reprend le verrou et calcule', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    store.set('k:lock', '1')
    setTimeout(() => store.delete('k:lock'), 30)
    expect(await readShared('k', 60, async () => 'ici', OPTIONS)).toBe('ici')
  })

  it('verrou tenu au-delà de l’attente : échec, l’appelant masque son bloc', async () => {
    const { readShared, SharedCacheBusyError } = await import('@/lib/sharedCache')
    store.set('k:lock', '1')
    await expect(readShared('k', 60, async () => 'ici', OPTIONS)).rejects.toBeInstanceOf(SharedCacheBusyError)
  })

  it('calcul en échec : rien de gardé, verrou rendu, la lecture suivante recalcule', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    await expect(readShared('k', 60, async () => { throw new Error('base') }, OPTIONS)).rejects.toThrow('base')
    expect(store.has('k')).toBe(false)
    expect(store.has('k:lock')).toBe(false)
    expect(await readShared('k', 60, async () => 'v', OPTIONS)).toBe('v')
  })

  it('Redis injoignable : calcul direct', async () => {
    const { readShared } = await import('@/lib/sharedCache')
    redisDown = true
    expect(await readShared('k', 60, async () => 'v', OPTIONS)).toBe('v')
  })
})
