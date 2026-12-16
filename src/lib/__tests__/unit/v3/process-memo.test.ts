import { describe, expect, it, vi } from 'vitest'
import { processMemo } from '@/lib/processMemo'

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('processMemo (charge, piste 15)', () => {
  it('garde une valeur ttlMs, puis la relit', async () => {
    let time = 0
    const memo = processMemo<number>({ ttlMs: 100, enabled: true, now: () => time })
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2)
    expect(await memo.get('k', load)).toBe(1)
    time = 99
    expect(await memo.get('k', load)).toBe(1)
    time = 100
    expect(await memo.get('k', load)).toBe(2)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('partage une lecture en cours', async () => {
    const memo = processMemo<string>({ ttlMs: 1000, enabled: true })
    let resolve!: (value: string) => void
    const load = vi.fn(() => new Promise<string>((r) => (resolve = r)))
    const a = memo.get('k', load)
    const b = memo.get('k', load)
    await tick()
    resolve('v')
    expect(await a).toBe('v')
    expect(await b).toBe('v')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('ne garde ni une erreur ni undefined', async () => {
    const memo = processMemo<string | undefined>({ ttlMs: 1000, enabled: true })
    await expect(memo.get('k', () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(await memo.get('k', async () => undefined)).toBeUndefined()
    expect(memo.size).toBe(0)
    expect(await memo.get('k', async () => 'ok')).toBe('ok')
    expect(memo.size).toBe(1)
  })

  it('delete oublie la valeur et une lecture partie avant', async () => {
    const memo = processMemo<string>({ ttlMs: 1000, enabled: true })
    let resolve!: (value: string) => void
    const first = memo.get('k', () => new Promise<string>((r) => (resolve = r)))
    memo.delete('k')
    await tick()
    resolve('ancienne')
    expect(await first).toBe('ancienne')
    expect(await memo.get('k', async () => 'nouvelle')).toBe('nouvelle')
  })

  it('reste sous maxEntries', async () => {
    const memo = processMemo<number>({ ttlMs: 1000, maxEntries: 2, enabled: true })
    for (const key of ['a', 'b', 'c']) await memo.get(key, async () => 1)
    expect(memo.size).toBe(2)
    const load = vi.fn(async () => 2)
    expect(await memo.get('a', load)).toBe(2)
  })

  it('ne garde rien sous les tests par défaut', async () => {
    const memo = processMemo<number>({ ttlMs: 1000 })
    const load = vi.fn(async () => 1)
    await memo.get('k', load)
    await memo.get('k', load)
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('processMemo, load qui lève tout de suite', () => {
  it('ne reste pas bloqué sur l’échec', async () => {
    const memo = processMemo<string>({ ttlMs: 1000, enabled: true })
    await expect(memo.get('k', () => { throw new Error('sync') })).rejects.toThrow('sync')
    expect(await memo.get('k', async () => 'ok')).toBe('ok')
  })
})
