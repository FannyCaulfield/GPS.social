import { redis } from '@/lib/redis'

/**
 * Une valeur commune à tout le monde, gardée dans Redis et calculée UNE fois quand elle manque, quel que
 * soit le nombre de lectures en même temps (test de charge du 14/12 : à l'expiration d'une clé commune,
 * chaque lecture en cours relançait le même calcul — la base, ou le service feed de l'ISCPIF).
 *
 * - Dans ce processus : une seule promesse par clé.
 * - Entre processus : un verrou Redis (`<clé>:lock`, SET NX EX). Qui ne l'a pas attend la valeur en
 *   sondant Redis, reprend le verrou s'il se libère sans valeur (calcul en échec ailleurs), et
 *   abandonne au bout de `waitMs` (`SharedCacheBusyError`) : l'appelant le traite comme une lecture en
 *   échec.
 * - Redis injoignable : le calcul est fait directement, comme sans cache.
 *
 * `compute` rend la chaîne à garder ; une exception n'est jamais gardée et libère le verrou. La durée peut
 * dépendre de la valeur calculée (une fonction de la chaîne).
 */
export type SharedCacheOptions = {
  /** Durée du verrou : plus longue que le calcul le plus lent (son délai). */
  lockSeconds: number
  /** Attente au plus d'une lecture qui n'a pas le verrou. */
  waitMs: number
  pollMs?: number
}

export class SharedCacheBusyError extends Error {
  constructor(key: string) {
    super(`Shared cache value not ready: ${key}`)
    this.name = 'SharedCacheBusyError'
  }
}

const inFlight = new Map<string, Promise<string>>()

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Le client Redis attrape déjà ses erreurs ; une panne qui passerait quand même vaut « rien en cache ». */
async function attempt<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run()
  } catch {
    return fallback
  }
}

export type SharedCacheTtl = number | ((value: string) => number)

async function fill(key: string, ttlSeconds: SharedCacheTtl, compute: () => Promise<string>, options: SharedCacheOptions): Promise<string> {
  const lockKey = `${key}:lock`
  const deadline = Date.now() + options.waitMs
  for (;;) {
    const lock = await attempt(() => redis.setNxEx(lockKey, '1', options.lockSeconds), null)
    if (lock !== false) {
      // Verrou pris (true) ou Redis injoignable (null) : on calcule.
      try {
        const value = await compute()
        const ttl = typeof ttlSeconds === 'function' ? ttlSeconds(value) : ttlSeconds
        await attempt(() => redis.set(key, value, ttl), false)
        return value
      } finally {
        if (lock === true) await attempt(() => redis.del(lockKey), false)
      }
    }
    if (Date.now() >= deadline) throw new SharedCacheBusyError(key)
    await sleep(options.pollMs ?? 100)
    const value = await attempt(() => redis.get(key), null)
    if (value != null) return value
  }
}

export async function readShared(
  key: string,
  ttlSeconds: SharedCacheTtl,
  compute: () => Promise<string>,
  options: SharedCacheOptions,
): Promise<string> {
  const cached = await attempt(() => redis.get(key), null)
  if (cached != null) return cached

  const running = inFlight.get(key)
  if (running) return running

  const run = fill(key, ttlSeconds, compute, options)
  inFlight.set(key, run)
  try {
    return await run
  } finally {
    if (inFlight.get(key) === run) inFlight.delete(key)
  }
}
