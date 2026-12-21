import { readFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { INDEXED_PATHS, indexedLocale, publicAlternates, robotsRules } from '@/lib/v3/seo'

/**
 * Ce que lisent les moteurs (10/12/2026) : avant, un robots.txt de nginx fermait `/fr/` et `/en/`, c'est-à-dire
 * tout le site — Google montrait « OpenPortability » et « No information is available for this page ».
 */

const before = process.env.NEXTAUTH_URL
afterEach(() => {
  process.env.NEXTAUTH_URL = before
})

/** La règle qui s'applique à une adresse, comme Google : la plus longue l'emporte, Allow à égalité. */
function allowed(rules: { allow?: string[]; disallow: string[] }, url: string): boolean {
  const best = (list: string[] = []) => Math.max(-1, ...list.filter((r) => url.startsWith(r)).map((r) => r.length))
  return best(rules.allow) >= best(rules.disallow)
}

describe('robots.txt', () => {
  it('en prod : les pages sans compte en fr et en ouvertes, l’app, l’onboarding, l’admin, l’API et les autres langues fermés', () => {
    const rules = robotsRules(true)
    for (const url of ['/', '/fr/landing', '/en/landing?via=invitation', '/fr/discover', '/fr/soutenir', '/fr/mentions-legales', '/en/privacy_policy', '/v3/og/landing-fr.png', '/_next/static/x.js', '/api/graph/v3/communities?v=1', '/api/graph/v3/map/tiles?v=1&z=0', '/api/discover/cards']) {
      expect(allowed(rules, url), url).toBe(true)
    }
    for (const url of ['/fr/app', '/fr/app/soutenir', '/en/app/feed', '/fr/onboarding/network', '/fr/admin', '/fr/dev/components', '/es/landing', '/api/op', '/api/auth/session', '/api/search', '/api/graph/v2/x', '/umami']) {
      expect(allowed(rules, url), url).toBe(false)
    }
  })

  it('les routes de lecture de la carte publique sont ouvertes : sans elles, Google voyait /discover en erreur (soft 404)', () => {
    const rules = robotsRules(true)
    expect(rules.allow).toEqual(expect.arrayContaining(['/api/graph/v3/', '/api/discover/']))
    expect(rules.disallow).toContain('/api/')
  })

  it('la beta ferme tout et ne donne pas de sitemap', async () => {
    process.env.NEXTAUTH_URL = 'https://beta.example.org'
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: ['/'] } })
    expect(sitemap()).toEqual([])
  })

  it('la prod donne l’adresse du sitemap', () => {
    process.env.NEXTAUTH_URL = 'https://gps.social'
    expect(robots().sitemap).toBe('https://gps.social/sitemap.xml')
  })

  it('le middleware des langues laisse robots.txt et sitemap.xml à la racine', () => {
    const middleware = readFileSync(path.join(process.cwd(), 'src/middleware.ts'), 'utf8')
    const pattern = middleware.match(/'\/\(\(\?!([^)]*)\)\.\*\)'/)![1]
    expect(pattern.split('|')).toEqual(expect.arrayContaining(['robots.txt', 'sitemap.xml']))
  })
})

describe('sitemap.xml', () => {
  it('chaque page sans compte en fr et en, avec ses deux versions, la landing d’abord', () => {
    process.env.NEXTAUTH_URL = 'https://gps.social'
    const entries = sitemap()
    expect(entries).toHaveLength(INDEXED_PATHS.length * 2)
    expect(entries[0]).toMatchObject({
      url: 'https://gps.social/fr/landing',
      priority: 1,
      alternates: { languages: { fr: 'https://gps.social/fr/landing', en: 'https://gps.social/en/landing' } },
    })
    expect(entries.every((e) => e.url.startsWith('https://gps.social/fr/') || e.url.startsWith('https://gps.social/en/'))).toBe(true)
  })
})

describe('adresse canonique et langues', () => {
  it('fr pour le français, en pour les autres (qui reprennent l’anglais), la racine en x-default', () => {
    expect(indexedLocale('fr')).toBe('fr')
    expect(indexedLocale('es')).toBe('en')
    expect(publicAlternates('/landing', 'es')).toEqual({
      canonical: '/en/landing',
      languages: { fr: '/fr/landing', en: '/en/landing', 'x-default': '/' },
    })
  })
})
