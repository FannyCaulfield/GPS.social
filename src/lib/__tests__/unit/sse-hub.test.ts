import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SSEEvent } from '@/lib/sse/constants'

/**
 * SSE (V3-09) : un seul abonné Redis par processus, qui distribue aux flux ouverts ; un plafond de
 * flux simultanés par personne, ou par adresse pour un anonyme.
 */
const { createSubscriber, subscribers, auth } = vi.hoisted(() => {
  /** Un faux abonné ioredis : `subscribe`, `on`, et `emit` pour simuler un message publié. */
  type FakeSubscriber = {
    subscribe: ReturnType<typeof vi.fn>
    on(name: string, listener: (...args: unknown[]) => void): FakeSubscriber
    emit(name: string, ...args: unknown[]): void
  }
  const subscribers: Array<{ emitter: FakeSubscriber }> = []
  const createSubscriber = vi.fn(() => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    const emitter: FakeSubscriber = {
      subscribe: vi.fn(async () => 1),
      on(name, listener) {
        listeners.set(name, [...(listeners.get(name) ?? []), listener])
        return emitter
      },
      emit(name, ...args) {
        for (const listener of listeners.get(name) ?? []) listener(...args)
      },
    }
    subscribers.push({ emitter })
    return emitter
  })
  return { createSubscriber, subscribers, auth: vi.fn(async (): Promise<{ user: { id: string } } | null> => null) }
})

vi.mock('@/lib/redis', () => ({ redis: { createSubscriber, get: vi.fn(async () => null), withReadyClient: vi.fn(async () => null) } }))
vi.mock('@/app/auth', () => ({ auth }))

import { GET } from '@/app/api/sse/route'
import { createSseHub, MAX_STREAMS_PER_ANONYMOUS, MAX_STREAMS_PER_PERSON, sseClientKey, sseDeliverable } from '@/lib/sse/hub'

const event = (type: SSEEvent['type'], userId: string | null): SSEEvent => ({ type, data: {}, userId, timestamp: 1 })

describe('le filtre par destinataire (inchangé)', () => {
  it('un événement adressé ne part qu’à sa personne ; le public part à tous', () => {
    expect(sseDeliverable(event('followJob', 'a'), 'a')).toBe(true)
    expect(sseDeliverable(event('followJob', 'a'), 'b')).toBe(false)
    expect(sseDeliverable(event('followJob', null), 'a')).toBe(false)
    expect(sseDeliverable(event('stats:user', null), null)).toBe(false)
    expect(sseDeliverable(event('labels', null), null)).toBe(true)
    expect(sseDeliverable(event('labels', null), 'a')).toBe(true)
  })

  it('un événement interne du worker sans destinataire ne part à personne, anonyme ou connecté', () => {
    const runtime = { type: 'workerRuntime', data: { scope: 'network_sync', error: 'boom' }, userId: null, timestamp: 1 } as unknown as SSEEvent
    expect(sseDeliverable(runtime, null)).toBe(false)
    expect(sseDeliverable(runtime, 'a')).toBe(false)
    expect(sseDeliverable(event('importJob', null), null)).toBe(false)
    expect(sseDeliverable(event('stats:global', null), null)).toBe(true)
  })
})

describe('le registre du processus', () => {
  function fakeSubscriber() {
    return Object.assign(new EventEmitter(), { subscribe: vi.fn(async () => 1) })
  }

  it('un seul abonné Redis pour tous les flux, qui distribue à chacun ce qui lui est destiné', async () => {
    const subscriber = fakeSubscriber()
    const create = vi.fn(() => subscriber)
    const hub = createSseHub(create as never, 'canal')
    const recusA: SSEEvent[] = []
    const recusB: SSEEvent[] = []
    const recusAnonyme: SSEEvent[] = []
    hub.open(sseClientKey('a', '1.1.1.1'), 'a', (e) => recusA.push(e))
    hub.open(sseClientKey('b', '1.1.1.1'), 'b', (e) => recusB.push(e))
    hub.open(sseClientKey(null, '2.2.2.2'), null, (e) => recusAnonyme.push(e))
    await Promise.all([hub.ready(), hub.ready(), hub.ready()])
    expect(create).toHaveBeenCalledTimes(1)
    expect(subscriber.subscribe).toHaveBeenCalledTimes(1)

    subscriber.emit('message', 'canal', JSON.stringify(event('followJob', 'a')))
    subscriber.emit('message', 'canal', JSON.stringify(event('followJob', 'b')))
    subscriber.emit('message', 'canal', JSON.stringify(event('labels', null)))
    subscriber.emit('message', 'canal', '{illisible')
    expect(recusA.map((e) => [e.type, e.userId])).toEqual([['followJob', 'a'], ['labels', null]])
    expect(recusB.map((e) => [e.type, e.userId])).toEqual([['followJob', 'b'], ['labels', null]])
    expect(recusAnonyme.map((e) => e.type)).toEqual(['labels'])
  })

  it(`le ${MAX_STREAMS_PER_ANONYMOUS + 1}e flux d’une adresse anonyme est refusé ; la fermeture libère la place`, () => {
    const hub = createSseHub(fakeSubscriber as never, 'canal')
    const client = sseClientKey(null, '3.3.3.3')
    const ouverts = Array.from({ length: MAX_STREAMS_PER_ANONYMOUS }, () => hub.open(client, null, () => {}))
    expect(ouverts.every(Boolean)).toBe(true)
    expect(hub.open(client, null, () => {})).toBeNull()
    // Une autre adresse n'est pas touchée.
    expect(hub.open(sseClientKey(null, '4.4.4.4'), null, () => {})).not.toBeNull()
    ouverts[0]!.close()
    ouverts[0]!.close() // sans effet au deuxième appel
    expect(hub.size(client.key)).toBe(MAX_STREAMS_PER_ANONYMOUS - 1)
    expect(hub.open(client, null, () => {})).not.toBeNull()
    expect(hub.open(client, null, () => {})).toBeNull()
  })

  it(`une personne connectée : ${MAX_STREAMS_PER_PERSON} flux, tous appareils confondus`, () => {
    const hub = createSseHub(fakeSubscriber as never, 'canal')
    // Deux adresses (téléphone, ordinateur), une seule personne.
    for (let i = 0; i < MAX_STREAMS_PER_PERSON; i += 1) {
      expect(hub.open(sseClientKey('p', i % 2 ? '5.5.5.5' : '6.6.6.6'), 'p', () => {})).not.toBeNull()
    }
    expect(hub.open(sseClientKey('p', '7.7.7.7'), 'p', () => {})).toBeNull()
  })

  it('un abonnement qui échoue est refait au flux suivant', async () => {
    const subscriber = fakeSubscriber()
    subscriber.subscribe.mockRejectedValueOnce(new Error('down'))
    const hub = createSseHub((() => subscriber) as never, 'canal')
    await expect(hub.ready()).rejects.toThrow('down')
    await expect(hub.ready()).resolves.toBeUndefined()
    expect(subscriber.subscribe).toHaveBeenCalledTimes(2)
  })
})

describe('GET /api/sse', () => {
  const decoder = new TextDecoder()

  beforeEach(() => {
    delete (globalThis as { __sseHub?: unknown }).__sseHub
    subscribers.length = 0
    createSubscriber.mockClear()
    auth.mockReset()
    auth.mockResolvedValue(null)
  })

  afterEach(() => {
    delete (globalThis as { __sseHub?: unknown }).__sseHub
  })

  const open = (ip: string) => GET(new Request('https://app.example/api/sse', { headers: { 'x-real-ip': ip } }) as never) as Promise<Response>

  async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string): Promise<string> {
    let text = ''
    while (!text.includes(needle)) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
    return text
  }

  it('deux personnes ne reçoivent que leurs événements, par un seul abonné Redis', async () => {
    auth.mockResolvedValueOnce({ user: { id: 'personne-a' } })
    const a = (await open('10.0.0.1')).body!.getReader()
    auth.mockResolvedValueOnce({ user: { id: 'personne-b' } })
    const b = (await open('10.0.0.2')).body!.getReader()
    await readUntil(a, '"connected"')
    await readUntil(b, '"connected"')
    expect(createSubscriber).toHaveBeenCalledTimes(1)

    const [{ emitter }] = subscribers
    emitter.emit('message', 'sse:graph:updates', JSON.stringify(event('followJob', 'personne-b')))
    emitter.emit('message', 'sse:graph:updates', JSON.stringify(event('followJob', 'personne-a')))
    const recuA = await readUntil(a, 'personne-a')
    const recuB = await readUntil(b, 'personne-b')
    expect(recuA).not.toContain('personne-b')
    expect(recuB).not.toContain('personne-a')
    await a.cancel()
    await b.cancel()
  })

  it(`le ${MAX_STREAMS_PER_ANONYMOUS + 1}e flux anonyme d’une adresse est refusé (429), la fermeture libère la place`, async () => {
    const lecteurs: ReadableStreamDefaultReader<Uint8Array>[] = []
    for (let i = 0; i < MAX_STREAMS_PER_ANONYMOUS; i += 1) {
      const response = await open('10.0.0.9')
      expect(response.headers.get('Content-Type')).toBe('text/event-stream')
      lecteurs.push(response.body!.getReader())
    }
    const refus = (await open('10.0.0.9')) as unknown as { status: number; data: { code: string } }
    expect(refus.status).toBe(429)
    expect(refus.data.code).toBe('ERR_SRV_RATE_LIMITED')

    await lecteurs[0].cancel()
    const apres = await open('10.0.0.9')
    expect(apres.headers.get('Content-Type')).toBe('text/event-stream')
    await apres.body!.cancel()
    for (const lecteur of lecteurs.slice(1)) await lecteur.cancel()
  })
})
