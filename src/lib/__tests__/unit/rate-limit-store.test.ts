import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le store des limites de débit (V3-08, reste de M7) : des compteurs Redis par fenêtre, repli sur une
 * mémoire plafonnée quand Redis n'est pas prêt.
 */
const { withReadyClient, redisReady, commands } = vi.hoisted(() => {
  const counters = new Map<string, number>()
  const commands: string[][] = []
  const client = {
    multi() {
      const queued: string[][] = []
      const chain = {
        incr(key: string) { queued.push(['incr', key]); return chain },
        pexpire(key: string, ms: number) { queued.push(['pexpire', key, String(ms)]); return chain },
        async exec() {
          commands.push(...queued)
          const key = queued[0][1]
          const count = (counters.get(key) ?? 0) + 1
          counters.set(key, count)
          return [[null, count], [null, 1]]
        },
      }
      return chain
    },
    async del(key: string) { commands.push(['del', key]); counters.delete(key); return 1 },
  }
  const redisReady = async (run: (c: typeof client) => Promise<unknown>) => run(client)
  const withReadyClient = vi.fn(redisReady)
  return { withReadyClient, redisReady, commands }
})

vi.mock('@/lib/redis', () => ({ redis: { withReadyClient } }))

import { checkRateLimit, MEMORY_STORE_MAX_KEYS, RATE_LIMIT_CONFIGS, resetRateLimit } from '@/lib/validation/rate-limit'

beforeEach(() => {
  commands.length = 0
  withReadyClient.mockReset()
  withReadyClient.mockImplementation(redisReady)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('limites de débit dans Redis', () => {
  it('compte par fenêtre sous rate:<endpoint>:<id>:<n° de fenêtre>, INCR puis PEXPIRE', async () => {
    vi.useFakeTimers({ now: 10 * 300_000 + 1_000 })
    const result = await checkRateLimit('/api/follow-jobs', 'redis-a')
    expect(result.allowed).toBe(true)
    expect(result.remaining).toBe(RATE_LIMIT_CONFIGS['/api/follow-jobs'].maxRequests - 1)
    expect(result.resetTime).toBe(11 * 300_000)
    expect(commands).toEqual([
      ['incr', 'rate:/api/follow-jobs:redis-a:10'],
      ['pexpire', 'rate:/api/follow-jobs:redis-a:10', '300000'],
    ])
  })

  it('refuse au-delà du plafond, avec Retry-After jusqu’à la fin de la fenêtre ; une autre personne passe', async () => {
    vi.useFakeTimers({ now: 20 * 300_000 + 60_000 })
    const { maxRequests } = RATE_LIMIT_CONFIGS['/api/follow-jobs']
    for (let i = 0; i < maxRequests; i += 1) expect((await checkRateLimit('/api/follow-jobs', 'redis-b')).allowed).toBe(true)
    const refus = await checkRateLimit('/api/follow-jobs', 'redis-b')
    expect(refus.allowed).toBe(false)
    expect(refus.retryAfter).toBe(240)
    expect((await checkRateLimit('/api/follow-jobs', 'redis-b-autre')).allowed).toBe(true)
    // La fenêtre suivante repart de zéro.
    vi.setSystemTime(21 * 300_000)
    expect((await checkRateLimit('/api/follow-jobs', 'redis-b')).allowed).toBe(true)
  })

  it('ne touche jamais les clés rate:bluesky:* du worker', async () => {
    await checkRateLimit('/api/follow-jobs', 'bluesky')
    expect(commands.every(([, key]) => key.startsWith('rate:/api/'))).toBe(true)
  })

  it('resetRateLimit efface la clé de la fenêtre en cours', async () => {
    vi.useFakeTimers({ now: 30 * 300_000 })
    await checkRateLimit('/api/follow-jobs', 'redis-c')
    await resetRateLimit('/api/follow-jobs', 'redis-c')
    expect(commands.at(-1)).toEqual(['del', 'rate:/api/follow-jobs:redis-c:30'])
  })
})

describe('repli sur la mémoire', () => {
  it('Redis pas prêt : la limite tient quand même, en mémoire', async () => {
    withReadyClient.mockResolvedValue(null)
    const { maxRequests } = RATE_LIMIT_CONFIGS['/api/stats/relations']
    for (let i = 0; i < maxRequests; i += 1) expect((await checkRateLimit('/api/stats/relations', 'mem-a')).allowed).toBe(true)
    expect((await checkRateLimit('/api/stats/relations', 'mem-a')).allowed).toBe(false)
  })

  it(`une adresse forgée par requête ne fait pas grossir la mémoire au-delà de ${MEMORY_STORE_MAX_KEYS} clés`, async () => {
    withReadyClient.mockResolvedValue(null)
    // Une personne déjà au plafond, avant le flot.
    const { maxRequests } = RATE_LIMIT_CONFIGS['/api/sse']
    for (let i = 0; i < maxRequests; i += 1) await checkRateLimit('/api/sse', 'mem-premiere')
    for (let i = 0; i < MEMORY_STORE_MAX_KEYS + 50; i += 1) await checkRateLimit('/api/sse', `forgee-${i}`)
    // Les plus anciennes sont parties : la première repart d'une fenêtre neuve.
    expect((await checkRateLimit('/api/sse', 'mem-premiere')).allowed).toBe(true)
    // Les plus récentes sont toujours comptées.
    for (let i = 1; i < maxRequests; i += 1) await checkRateLimit('/api/sse', `forgee-${MEMORY_STORE_MAX_KEYS + 49}`)
    expect((await checkRateLimit('/api/sse', `forgee-${MEMORY_STORE_MAX_KEYS + 49}`)).allowed).toBe(false)
  })
})
