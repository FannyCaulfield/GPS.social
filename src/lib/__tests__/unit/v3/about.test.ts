import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ABOUT_EVENTS, ABOUT_LINKS, ABOUT_TARGETS, PUBLIC_LINK_EVENTS, PUBLIC_LINK_TARGETS, PUBLIC_LINKS, SOURCE_CODE_URL } from '@/lib/v3/about'
import { PRIVACY_POLICY_PATH, PUBLIC_DONATE_PATH, PUBLIC_HOWTO_PATH, PUBLIC_LEGAL_PATH, V3_SETTINGS_CHANGELOG_PATH, V3_SETTINGS_LEGAL_PATH } from '@/lib/v3/routes'
import { isUmamiEventName } from '@/lib/v3/umami'
import { SETTINGS_NAV_EVENTS, SETTINGS_SECTIONS, settingsPlace } from '@/lib/v3/settingsDesktop'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')
const RAIL = 'src/components/v3/DesktopRail.tsx'
const RAIL_ABOUT = 'src/components/v3/about/DesktopRailAbout.tsx'
const CARD = 'src/components/v3/about/AboutRailCard.tsx'
const ROWS = 'src/components/v3/settings/SettingsAboutRows.tsx'
const SCREEN = 'src/app/[locale]/(app)/app/settings/SettingsScreen.tsx'
// Réglages › Mentions légales (l'en-tête des sous-pages) et son contenu, partagé avec la page publique
// (26/11) et l'aperçu de /admin/textes.
const LEGAL_SCREEN = 'src/app/[locale]/(app)/app/settings/legal/LegalScreen.tsx'
const LEGAL = 'src/components/v3/about/LegalSections.tsx'
const PUBLIC_LINKS_FILE = 'src/components/v3/about/PublicLinks.tsx'

describe('« À propos » (10/11) : un contenu, deux emballages', () => {
  it('cinq liens, dans cet ordre ; confidentialité et code source dans un nouvel onglet', () => {
    expect(ABOUT_LINKS).toEqual(['privacy', 'legal', 'source', 'changelog', 'contact'])
    expect(ABOUT_TARGETS.privacy).toEqual({ kind: 'newTab', href: PRIVACY_POLICY_PATH })
    expect(ABOUT_TARGETS.legal).toEqual({ kind: 'page', href: V3_SETTINGS_LEGAL_PATH })
    expect(ABOUT_TARGETS.source).toEqual({ kind: 'newTab', href: SOURCE_CODE_URL })
    expect(ABOUT_TARGETS.changelog).toEqual({ kind: 'page', href: V3_SETTINGS_CHANGELOG_PATH })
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
    expect(settingsPlace(V3_SETTINGS_CHANGELOG_PATH)).toEqual({ kind: 'sub', section: 'about' })
    expect(read(LEGAL_SCREEN)).toContain('<SettingsSubHeader')
    expect(read(LEGAL_SCREEN)).toContain('<LegalSections />')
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
      for (const key of ['title', 'intro', 'hostTitle', 'host', 'teamTitle', 'team', 'devTitle', 'lead', 'contact', 'data', 'source', 'credits']) expect(messages.v3Settings.legalPage[key], `${lang} ${key}`).toBeTruthy()
      // L'attribution exigée par la licence GeoLite2.
      expect(messages.v3Settings.legalPage.credits).toMatch(/GeoLite2/)
      expect(messages.v3Settings.legalPage.credits).toMatch(/MaxMind/)
      // Le nom de la développeuse, lien vers sa page GitHub.
      expect(messages.v3Settings.legalPage.lead).toMatch(/<link>[^<]+<\/link>/)
    }
  })

  it('Développement : le nom de la développeuse mène à sa page GitHub ; la ligne Design attend le nom du designer', () => {
    expect(read(LEGAL)).toContain("t.rich('lead', { link: external(DEVELOPER_URL, NAME_LINK_CLASSES) })")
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
    // Le consultant en sécurité (26/11) : en bleu, comme le designer.
    expect(read(LEGAL)).toContain("const SECURITY_CONSULTANT = { name: 'Gregory Fabre', url: 'https://granite.host/' };")
    expect(read(LEGAL)).toContain("t.rich('security', { name: SECURITY_CONSULTANT.name, link: external(SECURITY_CONSULTANT.url) })")
    for (const lang of ['fr', 'en']) expect(JSON.parse(read(`messages/${lang}.json`)).v3Settings.legalPage.security, lang).toMatch(/<link>\{name\}<\/link>/)
  })

  it('aucun chemin en dur, aucune autre largeur que le seuil desktop', () => {
    for (const file of [RAIL_ABOUT, CARD, ROWS, LEGAL, LEGAL_SCREEN, PUBLIC_LINKS_FILE, 'src/components/v3/about/AboutHosting.tsx', 'src/components/v3/about/PublicPage.tsx']) {
      const source = read(file)
      expect(source, file).not.toMatch(/['"`]\/(app|onboarding|privacy_policy)\b/)
      expect(source, file).not.toMatch(/\b(sm|md|lg|xl|2xl):[a-z-[]/)
    }
  })
})

describe('Les pages sans compte (26/11) : Soutenir, Mentions légales, Confidentialité', () => {
  it('deux adresses publiques, hors des layouts connectés, au dessin de la politique de confidentialité', () => {
    expect(PUBLIC_DONATE_PATH).toBe('/soutenir')
    expect(PUBLIC_LEGAL_PATH).toBe('/mentions-legales')
    for (const page of ['src/app/[locale]/soutenir/page.tsx', 'src/app/[locale]/mentions-legales/page.tsx', 'src/app/[locale]/privacy_policy/page.tsx']) {
      const source = read(page)
      expect(source, page).toContain('<PublicPageRoot>')
      expect(source, page).toContain('backToAppPath(Boolean(session?.user))')
      expect(source, page).not.toContain('requireAuth')
    }
    expect(read('src/app/[locale]/privacy_policy/PrivacyPolicyContent.tsx')).toContain('<PublicPageFrame')
  })

  it('un seul contenu : la page publique et les Réglages rendent LegalSections ; « Soutenir » rend DonateScreen sans ses en-têtes', () => {
    expect(read('src/app/[locale]/mentions-legales/page.tsx')).toContain('<LegalSections size="field" />')
    expect(read(LEGAL_SCREEN)).toContain('<LegalSections />')
    expect(read('src/app/[locale]/soutenir/page.tsx')).toContain('<DonateScreen variant="public" />')
    const donate = read('src/components/v3/donate/DonateScreen.tsx')
    expect(donate).toContain("const inApp = variant === 'app';")
    expect(donate).toContain('if (!isDesktop || !inApp) return;')
  })

  it('le texte de Fanny (26/11) : Orsay remplace la rue Nationale ; les rubriques du 10/11 restent après lui', () => {
    for (const lang of ['fr', 'en']) {
      const page = JSON.parse(read(`messages/${lang}.json`)).v3Settings.legalPage
      expect(page.host, lang).toContain('91400 Orsay')
      expect(JSON.stringify(page), lang).not.toMatch(/rue Nationale/i)
      expect(page.team, lang).toContain('David Chavalarias')
      expect(page.designWithLink, lang).toMatch(/UI\/UX/)
    }
    const fr = JSON.parse(read('messages/fr.json')).v3Settings.legalPage
    expect(fr.intro).toBe('GPS.social est un projet de l’Institut des Systèmes Complexes de Paris Île-de-France, laboratoire CNRS.')
    expect(fr.hostTitle).toBe('Hébergement (serveur)')
    expect(fr.teamTitle).toBe('Équipe')
    expect(fr.devTitle).toBe('Développement')
    const source = read(LEGAL)
    const order = ["t('intro')", "t('hostTitle')", "t('teamTitle')", "t('devTitle')", "t('contactTitle')", "t('dataTitle')", "t('sourceTitle')", "t('creditsTitle')"]
    // L'éditeur et le directeur de la publication sont retirés (Fanny, 26/11).
    expect(source).not.toMatch(/publisher|director/)
    for (const lang of ['fr', 'en']) {
      const page = JSON.parse(read(`messages/${lang}.json`)).v3Settings.legalPage
      for (const key of ['publisherTitle', 'publisher', 'publisherAddress', 'directorTitle', 'director']) expect(page[key], `${lang} ${key}`).toBeUndefined()
    }
    const at = order.map((key) => source.indexOf(key))
    expect(at.every((index) => index > 0), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('quatre liens côte à côte, dans cet ordre (« Comment ça marche » le 10/12) ; un nom Umami par lien et par page d’origine', () => {
    expect(PUBLIC_LINKS).toEqual(['howto', 'donate', 'privacy', 'legal'])
    expect(PUBLIC_LINK_TARGETS).toEqual({ howto: PUBLIC_HOWTO_PATH, donate: PUBLIC_DONATE_PATH, privacy: PRIVACY_POLICY_PATH, legal: PUBLIC_LEGAL_PATH })
    for (const from of ['landing', 'discover'] as const) {
      for (const link of PUBLIC_LINKS) {
        expect(PUBLIC_LINK_EVENTS[from][link]).toBe(`${from}_${link}_click`)
        expect(isUmamiEventName(PUBLIC_LINK_EVENTS[from][link])).toBe(true)
      }
    }
    expect(read('src/app/[locale]/(onboarding-v3)/(entry)/landing/LandingScreen.tsx')).toContain('<PublicLinks from="landing"')
    expect(read('src/app/[locale]/(onboarding-v3)/(entry)/landing/LandingScreen.tsx')).not.toContain('PRIVACY_POLICY_PATH')
    // /discover : dans un nouvel onglet (la carte reste où elle est), mobile et desktop.
    expect(read('src/components/v3/discover/DiscoverScreen.tsx').match(/<PublicLinks from="discover" newTab/g)).toHaveLength(2)
    for (const lang of ['fr', 'en']) {
      const links = JSON.parse(read(`messages/${lang}.json`)).landing.links
      for (const key of ['label', ...PUBLIC_LINKS]) expect(links[key], `${lang} ${key}`).toBeTruthy()
    }
  })
})
