import { describe, expect, it, vi } from 'vitest'

// Redis absent : les compteurs se font dans la mémoire du processus.
vi.mock('@/lib/redis', () => ({ redis: { withReadyClient: vi.fn(async () => { throw new Error('no redis') }) } }))

import { SUPPORT_MAIL_ENDPOINT, supportMailKey, supportSiteLabel } from '@/lib/supportMail'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

describe('supportMailKey', () => {
  it('ne contient pas l’adresse en clair', () => {
    const key = supportMailKey('test@test.com')
    expect(key).not.toContain('test')
    expect(key).toMatch(/^[0-9a-f]{32}$/)
  })

  it('ignore la casse et les espaces de bord', () => {
    expect(supportMailKey('  Test@Test.COM ')).toBe(supportMailKey('test@test.com'))
  })

  it('distingue deux adresses', () => {
    expect(supportMailKey('a@example.org')).not.toBe(supportMailKey('b@example.org'))
  })
})

describe('supportSiteLabel', () => {
  it('rend l’hôte de NEXTAUTH_URL', () => {
    expect(supportSiteLabel('https://gps.social')).toBe('gps.social')
    expect(supportSiteLabel('https://beta.example.org/')).toBe('beta.example.org')
  })

  it('null sans adresse ou avec une adresse illisible', () => {
    expect(supportSiteLabel(undefined)).toBeNull()
    expect(supportSiteLabel('')).toBeNull()
    expect(supportSiteLabel('pas une url')).toBeNull()
  })
})

describe('plafond des mails du support par adresse', () => {
  it('est déclaré : 5 par jour', () => {
    expect(RATE_LIMIT_CONFIGS[SUPPORT_MAIL_ENDPOINT]).toMatchObject({
      windowMs: 24 * 60 * 60 * 1000,
      maxRequests: 5,
    })
  })

  it('refuse le 6e envoi de la même adresse, même en changeant de casse, pas une autre adresse', async () => {
    const key = supportMailKey('plafond@test.com')
    for (let i = 0; i < 5; i++) {
      expect((await checkRateLimit(SUPPORT_MAIL_ENDPOINT, key)).allowed).toBe(true)
    }
    expect((await checkRateLimit(SUPPORT_MAIL_ENDPOINT, supportMailKey('PLAFOND@test.com'))).allowed).toBe(false)
    expect((await checkRateLimit(SUPPORT_MAIL_ENDPOINT, supportMailKey('autre@test.com'))).allowed).toBe(true)
  })
})
