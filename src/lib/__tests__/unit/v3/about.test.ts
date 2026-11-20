import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ABOUT_EVENTS, ABOUT_LINKS, ABOUT_TARGETS, SOURCE_CODE_URL } from '@/lib/v3/about'
import { PRIVACY_POLICY_PATH, V3_SETTINGS_LEGAL_PATH } from '@/lib/v3/routes'
import { SETTINGS_NAV_EVENTS, SETTINGS_SECTIONS, settingsPlace } from '@/lib/v3/settingsDesktop'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const RAIL = 'src/components/v3/DesktopRail.tsx'
const RAIL_ABOUT = 'src/components/v3/about/DesktopRailAbout.tsx'
const CARD = 'src/components/v3/about/AboutRailCard.tsx'
const ROWS = 'src/components/v3/settings/SettingsAboutRows.tsx'
const SCREEN = 'src/app/[locale]/(app)/app/settings/SettingsScreen.tsx'
// Le contenu de la page Mentions légales (la page l'affiche, l'aperçu de /admin/textes aussi).
const LEGAL = 'src/app/[locale]/(app)/app/settings/legal/LegalScreen.tsx'

describe('« À propos » (10/11) : un contenu, deux emballages', () => {
  it('quatre liens, dans cet ordre ; confidentialité et code source dans un nouvel onglet', () => {
    expect(ABOUT_LINKS).toEqual(['privacy', 'legal', 'source', 'contact'])
    expect(ABOUT_TARGETS.privacy).toEqual({ kind: 'newTab', href: PRIVACY_POLICY_PATH })
    expect(ABOUT_TARGETS.legal).toEqual({ kind: 'page', href: V3_SETTINGS_LEGAL_PATH })
    expect(ABOUT_TARGETS.source).toEqual({ kind: 'newTab', href: SOURCE_CODE_URL })
    expect(ABOUT_TARGETS.contact).toEqual({ kind: 'contact' })
  })

  it('la barre desktop : « À propos » en bas, de la forme des autres entrées', () => {
    const rail = read(RAIL)
    expect(rail).toContain('<DesktopRailAbout entryClassName={railEntryClasses} />')
    expect(rail).toContain('className={railEntryClasses(isActive)}')
    // En bas : « Soutenir » (le don, 13/11) puis « À propos », sous un filet (esquisse F1).
    expect(rail).toMatch(/<div className="mt-auto[^"]*">[\s\S]*href=\{V3_APP_DONATE_PATH\}[\s\S]*<DesktopRailAbout/)
  })

  it('la carte : en portail (rien de fixe sous le flou de la barre), fermée par Échap, un clic ailleurs, une autre page', () => {
    const source = read(RAIL_ABOUT)
    expect(source).toContain('createPortal(')
    expect(source).toContain('document.body')
    expect(source).toContain("window.addEventListener('keydown', onKey, true)")
    expect(source).toContain('event.stopPropagation()')
    expect(source).toContain("document.addEventListener('pointerdown', onPointerDown, true)")
    expect(source).toMatch(/useEffect\(\(\) => \{\s*setOpen\(false\);\s*\}, \[pathname\]\)/)
    expect(source).toContain('aria-expanded={open}')
    // Le thème suit la carte dans son portail (sinon le clair, même en dark : vu par 10/11).
    expect(source).toContain("closest('[data-theme]')")
    expect(source).toContain('<div data-theme={theme ?? undefined} className="fixed')
  })

  it('les Réglages : la section en dernier, mobile et desktop ; Mentions légales est sa sous-page', () => {
    expect(SETTINGS_SECTIONS.at(-1)).toBe('about')
    const screen = read(SCREEN)
    expect(screen).toContain("<SettingsSection title={t('about.title')} {...sectionAnchor('about')}>\n          <SettingsAboutRows />")
    expect(screen.indexOf("sectionAnchor('about')")).toBeGreaterThan(screen.indexOf("<SettingsSection title={t('dev.title')}"))
    expect(settingsPlace(V3_SETTINGS_LEGAL_PATH)).toEqual({ kind: 'sub', section: 'about' })
    expect(read(LEGAL)).toContain('<SettingsSubHeader')
  })
})

describe('« À propos » : Umami (10/11)', () => {
  it('un nom par lien et par endroit, déclarés dans UmamiEvent', () => {
    const umami = read('src/lib/v3/umami.ts')
    const names = ['rail_about_click', SETTINGS_NAV_EVENTS.about]
    for (const place of ['rail', 'settings'] as const) {
      for (const link of ABOUT_LINKS) {
        expect(ABOUT_EVENTS[place][link]).toBe(`${place}_about_${link}_click`)
        names.push(ABOUT_EVENTS[place][link])
      }
    }
    for (const name of names) expect(umami).toContain(`'${name}'`)
  })

  it('la carte et la section les envoient ; « Contacter l’équipe » compte aussi support_open', () => {
    expect(read(RAIL_ABOUT)).toContain("trackUmami('rail_about_click')")
    expect(read(CARD)).toContain('trackUmami(ABOUT_EVENTS.rail[link])')
    expect(read(ROWS)).toContain('trackUmami(ABOUT_EVENTS.settings[link])')
    for (const file of [RAIL_ABOUT, ROWS]) expect(read(file)).toContain("trackUmami('support_open')")
  })
})

describe('La SupportSheet selon d’où elle s’ouvre (10/11)', () => {
  it('erreur (défaut), carte « À propos » de la barre, Réglages et Mentions légales', () => {
    expect(read('src/components/v3/SupportSheet.tsx')).toContain("origin = 'error'")
    expect(read(RAIL_ABOUT)).toContain('origin="about"')
    expect(read(ROWS)).toContain('origin="contact"')
    expect(read('src/components/v3/settings/LegalContactLink.tsx')).toContain('origin="contact"')
    expect(read(LEGAL)).toContain("t.rich('contact', { link: (chunks) => <LegalContactLink")
    for (const lang of ['fr', 'en']) {
      const support = JSON.parse(read(`messages/${lang}.json`)).v3Support
      for (const key of ['titleTeam', 'introAbout', 'introContact', 'messagePlaceholderAbout', 'messagePlaceholderContact']) expect(support[key], `${lang} ${key}`).toBeTruthy()
      expect(support.introAbout).not.toBe(support.intro)
      expect(support.introContact).not.toBe(support.intro)
    }
  })
})

describe('« À propos » : textes et règles du v3', () => {
  it('les clés existent en fr et en en', () => {
    for (const lang of ['fr', 'en']) {
      const messages = JSON.parse(read(`messages/${lang}.json`))
      for (const key of ['rail', 'title', 'hosting', 'hostShort', 'footer', 'newTab']) expect(messages.v3About[key], `${lang} ${key}`).toBeTruthy()
      for (const link of ABOUT_LINKS) expect(messages.v3About.links[link], `${lang} ${link}`).toBeTruthy()
      expect(messages.v3Settings.about.title, lang).toBeTruthy()
      for (const key of ['title', 'publisher', 'director', 'host', 'team', 'contact', 'data', 'source', 'credits']) expect(messages.v3Settings.legalPage[key], `${lang} ${key}`).toBeTruthy()
      // L'attribution exigée par la licence GeoLite2.
      expect(messages.v3Settings.legalPage.credits).toMatch(/GeoLite2/)
      expect(messages.v3Settings.legalPage.credits).toMatch(/MaxMind/)
      // Le nom de la développeuse, lien vers sa page GitHub.
      expect(messages.v3Settings.legalPage.team).toMatch(/<link>[^<]+<\/link>/)
    }
  })

  it('Équipe : le nom de la développeuse mène à sa page GitHub ; la ligne Design attend le nom du designer', () => {
    expect(read(LEGAL)).toContain("t.rich('team', { link: external(DEVELOPER_URL, NAME_LINK_CLASSES) })")
    expect(read(LEGAL)).toContain('...(DESIGNER\n')
    expect(read(LEGAL)).toContain("{ name: 'David Cadusseau', url: 'http://www.kaduma.net/' }")
    // Bleu (le lien de l'app) ; seul le nom de la développeuse est en rose (10/11).
    expect(read(LEGAL)).toContain('link: external(DESIGNER.url) })')
    expect(read(LEGAL).match(/NAME_LINK_CLASSES\)/g)).toHaveLength(1)
    for (const lang of ['fr', 'en']) {
      const page = JSON.parse(read(`messages/${lang}.json`)).v3Settings.legalPage
      expect(page.design, lang).toContain('{name}')
      expect(page.designWithLink, lang).toMatch(/<link>\{name\}<\/link>/)
    }
    expect(read(LEGAL)).toContain("const DEVELOPER_URL = 'https://github.com/FannyCaulfield';")
  })

  it('aucun chemin en dur, aucune autre largeur que le seuil desktop', () => {
    for (const file of [RAIL_ABOUT, CARD, ROWS, LEGAL, 'src/components/v3/about/AboutHosting.tsx']) {
      const source = read(file)
      expect(source, file).not.toMatch(/['"`]\/(app|onboarding|privacy_policy)\b/)
      expect(source, file).not.toMatch(/\b(sm|md|lg|xl|2xl):[a-z-[]/)
    }
  })
})
