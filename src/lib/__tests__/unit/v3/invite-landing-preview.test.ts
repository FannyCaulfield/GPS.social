import { readFileSync } from 'fs'
import path from 'path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

/**
 * L'aperçu d'un lien vers la landing (10/12/2026) : X, LinkedIn, Mastodon montrent ce que disent ses balises
 * (`og:*`, `twitter:*`). LinkedIn ne prend que l'adresse : sans ces balises, ni texte ni image.
 */

const messages = { fr: JSON.parse(readFileSync(path.join(process.cwd(), 'messages/fr.json'), 'utf8')).landing }
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'fr',
  getTranslations: async () => (key: string) => messages.fr[key],
}))
vi.mock('../../../../app/[locale]/(onboarding-v3)/(entry)/landing/LandingScreen', () => ({ LandingScreen: () => null }))

const { generateMetadata } = await import('@/app/[locale]/(onboarding-v3)/(entry)/landing/page')

describe('les balises d’aperçu de la landing', () => {
  it('titre, description, image fixe par langue, grande carte pour X, adresse absolue', async () => {
    process.env.NEXTAUTH_URL = 'https://gps.social'
    const metadata = await generateMetadata()
    expect(String(metadata.metadataBase)).toBe('https://gps.social/')
    expect(metadata.openGraph).toMatchObject({ title: messages.fr.ogTitle, description: messages.fr.ogDescription, url: '/fr/landing', siteName: 'GPS.social' })
    expect((metadata.openGraph?.images as { url: string; width: number; height: number }[])[0]).toMatchObject({ url: '/v3/og/landing-fr.png', width: 1200, height: 630 })
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title: messages.fr.ogTitle })
    // L'adresse canonique et ses versions fr / en (10/12, src/lib/v3/seo.ts).
    expect(metadata.alternates).toMatchObject({ canonical: '/fr/landing', languages: { fr: '/fr/landing', en: '/en/landing' } })
  })

  it('les deux images existent, en 1200 × 630', async () => {
    for (const lang of ['fr', 'en']) {
      const meta = await sharp(path.join(process.cwd(), `public/v3/og/landing-${lang}.png`)).metadata()
      expect([meta.width, meta.height, meta.format]).toEqual([1200, 630, 'png'])
    }
  })

  it('le middleware des langues ne les redirige pas (sinon /<langue>/v3/og/… : 404)', () => {
    const middleware = readFileSync(path.join(process.cwd(), 'src/middleware.ts'), 'utf8')
    const pattern = middleware.match(/'\/\(\(\?!([^)]*)\)\.\*\)'/)![1]
    expect(pattern.split('|')).toContain('v3/og/')
  })
})
