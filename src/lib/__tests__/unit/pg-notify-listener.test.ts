import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * L'écouteur pg-notify se reconnecte tant qu'il n'est pas arrêté (29/10/2026) : avant, un seul
 * nouvel essai partait 5 s après une erreur, et un échec de cet essai laissait l'app sans écouteur
 * jusqu'à son redémarrage (plus aucun retrait du consentement feed ne partait). `pg` est mocké.
 */

const clients: FakeClient[] = []
let connectFailures = 0

class FakeClient extends EventEmitter {
  ended = false
  constructor() {
    super()
    clients.push(this)
  }
  async connect() {
    if (connectFailures > 0) {
      connectFailures--
      throw new Error('ECONNREFUSED')
    }
  }
  async query() {
    return { rows: [] }
  }
  async end() {
    this.ended = true
    this.emit('end')
  }
}

vi.mock('pg', () => ({ Client: FakeClient }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/pg-notify/dispatcher', () => ({ dispatchPgNotification: vi.fn() }))

const listener = await import('@/lib/pg-notify/listener')

beforeEach(async () => {
  vi.useFakeTimers()
  clients.length = 0
  connectFailures = 0
  await listener.stopPgNotifyListener()
})

afterEach(async () => {
  await listener.stopPgNotifyListener()
  vi.useRealTimers()
})

describe('reconnexion de l’écouteur pg-notify', () => {
  it('l’attente double à chaque essai, jusqu’à 60 s', () => {
    expect([0, 1, 2, 3, 4, 5].map(listener.reconnectDelayMs)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
  })

  it('un démarrage raté est réessayé jusqu’à réussir', async () => {
    connectFailures = 2
    expect(await listener.startPgNotifyListener()).toBe(false)
    expect(listener.isPgNotifyListenerRunning()).toBe(false)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(listener.isPgNotifyListenerRunning()).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(listener.isPgNotifyListenerRunning()).toBe(true)
    expect(clients).toHaveLength(3)
  })

  it('une erreur de connexion, puis un premier essai raté : l’écouteur revient quand même', async () => {
    expect(await listener.startPgNotifyListener()).toBe(true)
    connectFailures = 1
    clients[0].emit('error', new Error('terminating connection'))
    expect(listener.isPgNotifyListenerRunning()).toBe(false)

    await vi.advanceTimersByTimeAsync(5_000) // essai raté
    expect(listener.isPgNotifyListenerRunning()).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(listener.isPgNotifyListenerRunning()).toBe(true)
  })

  it('une connexion fermée sans erreur est reprise aussi', async () => {
    await listener.startPgNotifyListener()
    clients[0].emit('end')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(listener.isPgNotifyListenerRunning()).toBe(true)
    expect(clients).toHaveLength(2)
  })

  it('arrêté volontairement : aucun nouvel essai', async () => {
    connectFailures = 5
    await listener.startPgNotifyListener()
    await listener.stopPgNotifyListener()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(clients).toHaveLength(1)
  })
})
