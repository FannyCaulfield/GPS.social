import { afterEach, describe, expect, it, vi } from 'vitest'
import { devPagesEnabled } from '@/lib/v3/devPages'

/** V3-15 : les pages de travail sont fermées par défaut. */
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('devPagesEnabled', () => {
  it('build de production sans DEV_PAGES : fermées', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DEV_PAGES', '')
    expect(devPagesEnabled()).toBe(false)
  })

  it('DEV_PAGES=off ou toute autre valeur que on : fermées', () => {
    vi.stubEnv('NODE_ENV', 'production')
    for (const value of ['off', 'true', '1', 'ON']) {
      vi.stubEnv('DEV_PAGES', value)
      expect(devPagesEnabled()).toBe(false)
    }
  })

  it('DEV_PAGES=on : ouvertes', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DEV_PAGES', 'on')
    expect(devPagesEnabled()).toBe(true)
  })

  it('next dev sur le poste : ouvertes', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DEV_PAGES', '')
    expect(devPagesEnabled()).toBe(true)
  })
})
