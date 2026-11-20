import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sameOriginRedirect } from '@/lib/auth/same-origin-redirect'
import {
  MASTODON_INSTANCE_COOKIE,
  mastodonInstanceSetCookie,
  readMastodonInstance,
  signMastodonInstance,
} from '@/lib/auth/mastodon-instance-cookie'

const BASE = 'https://app.example'

describe('sameOriginRedirect (callback redirect de NextAuth)', () => {
  it.each([
    ['https://app.example/fr/app', 'https://app.example/fr/app'],
    ['/fr/onboarding/upload?network=mastodon', 'https://app.example/fr/onboarding/upload?network=mastodon'],
    ['https://app.example', 'https://app.example/'],
  ])('même origine : %s', (url, attendu) => {
    expect(sameOriginRedirect(url, BASE)).toBe(attendu)
  })

  it.each([
    ['https://app.example.autre.test/x'],
    ['https://app.example@autre.test/x'],
    ['//autre.test/x'],
    ['http://app.example/x'],
    ['https://app.example:8443/x'],
    ['javascript:alert(1)'],
  ])('autre origine → la base : %s', (url) => {
    expect(sameOriginRedirect(url, BASE)).toBe(BASE)
  })
})

describe('cookie signé de l’instance Mastodon', () => {
  const secretAvant = process.env.NEXTAUTH_SECRET
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = 'secret-de-test'
  })
  afterEach(() => {
    process.env.NEXTAUTH_SECRET = secretAvant
  })

  it('relit l’hôte signé', () => {
    expect(readMastodonInstance(signMastodonInstance('piaille.fr'))).toBe('piaille.fr')
  })

  it('refuse un hôte remplacé', () => {
    const [, exp, sig] = signMastodonInstance('piaille.fr').split('~')
    expect(readMastodonInstance(`autre.example~${exp}~${sig}`)).toBeNull()
  })

  it('refuse une expiration repoussée', () => {
    const [host, exp, sig] = signMastodonInstance('piaille.fr').split('~')
    expect(readMastodonInstance(`${host}~${Number(exp) + 1}~${sig}`)).toBeNull()
  })

  it('refuse un cookie expiré', () => {
    const valeur = signMastodonInstance('piaille.fr', Date.now() - 16 * 60 * 1000)
    expect(readMastodonInstance(valeur)).toBeNull()
  })

  it('refuse une signature d’un autre secret', () => {
    const valeur = signMastodonInstance('piaille.fr')
    process.env.NEXTAUTH_SECRET = 'autre-secret'
    expect(readMastodonInstance(valeur)).toBeNull()
  })

  it.each([[undefined], [''], ['piaille.fr'], ['a~b~c~d'], ['piaille.fr~pas-un-nombre~00']])('refuse %s', (valeur) => {
    expect(readMastodonInstance(valeur as string | undefined)).toBeNull()
  })

  it('en-tête Set-Cookie : HttpOnly, Lax, limité à /api/auth, Secure en https', () => {
    const entete = mastodonInstanceSetCookie('piaille.fr', true)
    expect(entete.startsWith(`${MASTODON_INSTANCE_COOKIE}=piaille.fr~`)).toBe(true)
    expect(entete).toContain('HttpOnly')
    expect(entete).toContain('SameSite=Lax')
    expect(entete).toContain('Path=/api/auth')
    expect(entete).toContain('Secure')
    expect(mastodonInstanceSetCookie('piaille.fr', false)).not.toContain('Secure')
  })
})
