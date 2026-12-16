/**
 * Une valeur gardée quelques secondes dans la mémoire du processus (charge, piste 15, 16/12/2026) : la
 * version du graphe, son catalogue déjà lu et vérifié, l'empreinte des jobs d'un membre — relus en Redis
 * ou en base plusieurs fois par page, et autant de fois par processus qu'il y a de requêtes. Chaque
 * processus a sa copie (douze en prod) : une valeur changée ailleurs s'y voit au plus `ttlMs` plus tard.
 *
 * - `get(key, load)` : la valeur gardée si elle a moins de `ttlMs`, sinon `load()` (gardée si elle n'est
 *   pas `undefined`). Deux lectures en même temps d'une clé absente partagent le même `load()`.
 * - Une erreur de `load()` n'est pas gardée ; une lecture partie avant un `delete` ou un `clear` non plus.
 * - `maxEntries` : au-delà, les plus anciennes entrées partent (une par membre : la mémoire reste bornée).
 * - Sous Vitest (`NODE_ENV=test`), rien n'est gardé, sauf `enabled: true` : les tests de service voient
 *   chacun leurs propres valeurs, comme avant.
 */
export type ProcessMemo<T> = {
  get(key: string, load: () => Promise<T>): Promise<T>
  delete(key: string): void
  clear(): void
  readonly size: number
}

export function processMemo<T>({
  ttlMs,
  maxEntries = 10_000,
  enabled = process.env.NODE_ENV !== 'test',
  now = () => Date.now(),
}: {
  ttlMs: number
  maxEntries?: number
  enabled?: boolean
  now?: () => number
}): ProcessMemo<T> {
  const values = new Map<string, { value: T; until: number }>()
  const pending = new Map<string, Promise<T>>()
  // Change à chaque `delete` / `clear` : une lecture partie avant ne garde pas une valeur périmée.
  let epoch = 0

  function keep(key: string, value: T): void {
    values.delete(key)
    values.set(key, { value, until: now() + ttlMs })
    if (values.size <= maxEntries) return
    const time = now()
    for (const [k, entry] of values) {
      if (values.size <= maxEntries) break
      // Les expirées d'abord, puis les plus anciennes (ordre d'insertion).
      if (entry.until <= time || values.size > maxEntries) values.delete(k)
    }
  }

  return {
    async get(key, load) {
      if (!enabled) return load()
      const entry = values.get(key)
      if (entry && entry.until > now()) return entry.value
      const running = pending.get(key)
      if (running) return running
      const startedAt = epoch
      let promise: Promise<T> | null = null
      promise = (async () => {
        try {
          // Différé d'une micro-tâche : même un `load` qui lève tout de suite passe par le `finally` ci-dessous
          // après l'enregistrement de la lecture en cours.
          const value = await Promise.resolve().then(load)
          if (value !== undefined && startedAt === epoch) keep(key, value)
          return value
        } finally {
          // Pas celle d'une lecture repartie après un `delete`.
          if (pending.get(key) === promise) pending.delete(key)
        }
      })()
      pending.set(key, promise)
      return promise
    },
    delete(key) {
      epoch += 1
      values.delete(key)
      pending.delete(key)
    },
    clear() {
      epoch += 1
      values.clear()
      pending.clear()
    },
    get size() {
      return values.size
    },
  }
}
