import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isUmamiEventName } from '@/lib/v3/umami'
import { SettingsActiveSectionContext, SettingsSection } from '@/components/v3/settings/SettingsSection'
import {
  V3_APP_SETTINGS_PATH,
  V3_SETTINGS_ARCHIVE_PATH,
  V3_SETTINGS_CONSENT_PATH,
  V3_SETTINGS_HISTORY_PATH,
  V3_SETTINGS_IDENTITY_PATH,
  V3_SETTINGS_LEGAL_PATH,
  V3_SETTINGS_NEWSLETTERS_PATH,
  V3_SETTINGS_SUPPORT_PATH,
} from '@/lib/v3/routes'
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_NAV_EVENTS,
  SETTINGS_NAV_HISTORY_EVENT,
  SETTINGS_NAV_BOOKMARKS_EVENT,
  isSettingsBookmarksPath,
  SETTINGS_SECTIONS,
  isSettingsHistoryPath,
  settingsPlace,
  settingsSectionFromParam,
  settingsSectionHref,
} from '@/lib/v3/settingsDesktop'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')
const SCREEN = 'src/app/[locale]/(app)/app/settings/SettingsScreen.tsx'
const FRAME = 'src/components/v3/settings/SettingsDesktopFrame.tsx'

/** Les classes de la balise `<section>` rendue. */
function sectionClasses(html: string): string[] {
  const match = html.match(/<section[^>]*class="([^"]*)"/)
  return match ? match[1].split(/\s+/).filter(Boolean) : []
}

/** Une section rendue, avec la section choisie dans le menu (null : hors du cadre desktop). */
function renderSection(props: { navKey?: string; desktopCard?: boolean }, active: string | null): string {
  return renderToStaticMarkup(
    createElement(SettingsActiveSectionContext.Provider, { value: active }, createElement(SettingsSection, { title: 'Mes données', children: 'x', ...props })),
  )
}

describe('DK8 : les sections du menu = celles du mobile (06/11 : A)', () => {
  it('Réseaux et archives, Mes données, Mon compte, puis À propos (10/11), dans l’ordre de la page (06/11)', () => {
    expect(SETTINGS_SECTIONS).toEqual(['networks', 'data', 'account', 'about'])
    const screen = read(SCREEN)
    const order = SETTINGS_SECTIONS.map((section) => screen.indexOf(`<SettingsSection title={t('${section}.title')} {...sectionAnchor('${section}')}>`))
    expect(order.every((index) => index > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Mes archives s'affiche avec Mes réseaux, sous une seule entrée.
    expect(screen).toContain("<SettingsSection title={t('archives.title')} {...sectionAnchor('networks', { anchor: false })}>")
    // Les mêmes textes : le titre d'une entrée est celui de sa section, sauf « Réseaux et archives ».
    const frame = read(FRAME)
    expect(frame).toContain("networks: 'desktopNavNetworks'")
    for (const section of ['data', 'account', 'about']) expect(frame).toContain(`${section}: '${section}.title'`)
    for (const lang of ['fr', 'en']) {
      const messages = JSON.parse(read(`messages/${lang}.json`))
      expect(messages.v3Settings.desktopNavNetworks, lang).toBeTruthy()
    }
  })

  it('« Me déconnecter » en bas du menu : le même geste que la ligne de Mon compte (06/11)', () => {
    const frame = read(FRAME)
    expect(frame).toContain('useSettingsLogout(session?.user?.id)')
    expect(frame).toContain("{t('account.logout')}")
    expect(read(SCREEN)).toContain('useSettingsLogout(account.userId)')
    const hook = read('src/components/v3/settings/useSettingsLogout.ts')
    expect(hook).toContain("trackUmami('settings_logout_click')")
    expect(hook).toContain('clearCacheOnLogout(userId)')
  })

  it('le titre du cadre à la taille de D10 (36px), un token', () => {
    expect(read('src/app/tokens.css')).toContain('--text-desktop-title: 36px;')
    expect(read(FRAME)).toContain('size="desktop"')
  })

  it('l’adresse d’une section : `?section=` ; absente ou inconnue, Mes réseaux', () => {
    expect(settingsSectionHref('account')).toBe(`${V3_APP_SETTINGS_PATH}?section=account`)
    expect(settingsSectionFromParam('data')).toBe('data')
    expect(settingsSectionFromParam(null)).toBe(DEFAULT_SETTINGS_SECTION)
    expect(settingsSectionFromParam('dev')).toBe('networks')
    for (const section of SETTINGS_SECTIONS) expect(settingsSectionHref(section).split('?')[1]).not.toMatch(/--|=.*=/)
  })

  it('Umami : un nom par entrée (06/11), déclaré dans UmamiEvent', () => {
    const umami = read('src/lib/v3/umami.ts')
    for (const section of SETTINGS_SECTIONS) {
      expect(SETTINGS_NAV_EVENTS[section]).toBe(`settings_nav_${section}_click`)
      expect(umami).toContain(`'settings_nav_${section}_click'`)
    }
  })
})

describe('DK8 : un clic n’affiche que sa section (06/11)', () => {
  it('la section choisie s’affiche ; les autres sont cachées au-dessus du seuil seulement', () => {
    expect(sectionClasses(renderSection({ navKey: 'data', desktopCard: true }, 'data'))).not.toContain('desktop:hidden')
    const other = sectionClasses(renderSection({ navKey: 'networks', desktopCard: true }, 'data'))
    expect(other).toContain('desktop:hidden')
    expect(other).not.toContain('hidden')
  })

  it('hors du cadre (sous-page, vitrine) ou sans entrée : rien de caché', () => {
    expect(sectionClasses(renderSection({ navKey: 'networks', desktopCard: true }, null))).not.toContain('desktop:hidden')
    expect(sectionClasses(renderSection({}, 'data'))).toEqual(['flex', 'flex-col'])
  })

  it('le cadre ne choisit une section que sur la page principale ; les Outils de dev suivent Mon compte', () => {
    const frame = read(FRAME)
    expect(frame).toContain('<SettingsActiveSectionContext.Provider value={isMain ? active : null}>')
    expect(read(SCREEN)).toContain("<SettingsSection title={t('dev.title')} {...sectionAnchor('account', { anchor: false })}>")
  })
})

describe('DK8 : où l’on est dans les Réglages', () => {
  it('la page principale', () => {
    expect(settingsPlace(V3_APP_SETTINGS_PATH)).toEqual({ kind: 'main' })
    expect(settingsPlace(`${V3_APP_SETTINGS_PATH}/`)).toEqual({ kind: 'main' })
  })

  it('une sous-page : l’entrée de la section d’où elle s’ouvre reste allumée, son retour y ramène', () => {
    expect(settingsPlace(V3_SETTINGS_CONSENT_PATH)).toEqual({ kind: 'sub', section: 'data' })
    expect(settingsPlace(V3_SETTINGS_SUPPORT_PATH)).toEqual({ kind: 'sub', section: 'data' })
    expect(settingsPlace(V3_SETTINGS_NEWSLETTERS_PATH)).toEqual({ kind: 'sub', section: 'data' })
    expect(settingsPlace(V3_SETTINGS_IDENTITY_PATH)).toEqual({ kind: 'sub', section: 'account' })
    expect(settingsPlace(V3_SETTINGS_ARCHIVE_PATH)).toEqual({ kind: 'sub', section: 'networks' })
    expect(settingsPlace(V3_SETTINGS_LEGAL_PATH)).toEqual({ kind: 'sub', section: 'about' })
    expect(settingsPlace(`${V3_APP_SETTINGS_PATH}/inconnue`)).toEqual({ kind: 'sub', section: null })
    // Le retour : la section au-dessus du seuil seulement (sous le seuil et au rendu serveur, l'adresse d'avant).
    expect(read('src/components/v3/settings/SettingsSubHeader.tsx')).toContain(
      'backHref === V3_APP_SETTINGS_PATH && isDesktop && section ? settingsSectionHref(section) : backHref',
    )
  })

  it('hors des Réglages : rien (et pas l’ancienne page /settings)', () => {
    expect(settingsPlace('/settings')).toBeNull()
    expect(settingsPlace(`${V3_APP_SETTINGS_PATH}x`)).toBeNull()
  })
})

describe('DK8 : mobile inchangé sous le seuil', () => {
  it('une section en carte : seulement des classes `desktop:` en plus', () => {
    const added = sectionClasses(renderSection({ navKey: 'data', desktopCard: true }, 'networks')).filter((name) => !['flex', 'flex-col'].includes(name))
    expect(added.length).toBeGreaterThan(0)
    expect(added.every((name) => name.startsWith('desktop:'))).toBe(true)
  })

  it('le cadre n’ajoute rien en dessous : ses boîtes en `display: contents`, le titre et le menu cachés', () => {
    const frame = read(FRAME)
    expect(frame).toContain('className="contents desktop:mx-auto desktop:grid')
    expect(frame).toContain('className="contents desktop:flex desktop:w-full')
    expect(frame).toMatch(/<header className="hidden [^"]*desktop:flex"/)
    expect(frame).toMatch(/<nav [^>]*className="hidden [^"]*desktop:block/)
  })

  it('la page principale : son en-tête et sa liste d’avant', () => {
    const screen = read(SCREEN)
    expect(screen).toContain('<header className="flex items-center justify-between gap-4 px-6 py-4 desktop:hidden">')
    // La ligne de l'avis des beta testeurs (13/11) en tête : rien hors de la beta (`NEXT_PUBLIC_BETA_SURVEY`).
    expect(screen).toMatch(/<div className="flex flex-col gap-6">\n(\s*\{\/\*[^*]*\*\/\}\n\s*<SurveySettingsRow \/>\n)?\s*<SettingsSection/)
  })

  it('`<main>` ne s’élargit qu’au-dessus du seuil, et le layout des Réglages pose le cadre', () => {
    expect(read('src/components/v3/AppScrollShell.tsx')).toContain('max-w-[var(--v3-panel-column,412px)] has-[[data-map-full-width]]:max-w-none desktop:has-[[data-desktop-wide]]:max-w-none')
    expect(read('src/app/[locale]/(app)/app/settings/layout.tsx')).toContain('<SettingsDesktopFrame>{children}</SettingsDesktopFrame>')
  })

  it('aucune autre largeur : ni `sm:`, ni `md:`, ni `lg:`, ni `xl:`', () => {
    for (const file of [FRAME, SCREEN, 'src/components/v3/settings/SettingsSection.tsx', 'src/components/v3/settings/SettingsSubHeader.tsx']) {
      expect(read(file), file).not.toMatch(/\b(sm|md|lg|xl|2xl):[a-z-[]/)
    }
  })
})

describe('« Votre historique » dans le menu de gauche (13/11)', () => {
  it('la sous-page est reconnue, avec ou sans barre finale ; pas une autre', () => {
    expect(isSettingsHistoryPath(V3_SETTINGS_HISTORY_PATH)).toBe(true)
    expect(isSettingsHistoryPath(`${V3_SETTINGS_HISTORY_PATH}/`)).toBe(true)
    expect(isSettingsHistoryPath(V3_APP_SETTINGS_PATH)).toBe(false)
    expect(isSettingsHistoryPath(`${V3_SETTINGS_HISTORY_PATH}x`)).toBe(false)
    expect(settingsPlace(V3_SETTINGS_HISTORY_PATH)).toEqual({ kind: 'sub', section: 'data' })
  })

  it('l’entrée suit « Mes données », sous son nom de la ligne, avec son événement', () => {
    const frame = read(FRAME)
    expect(frame).toContain("section === 'data' ? [item, historyItem, bookmarksItem] : [item]")
    expect(frame).toContain("t('data.history')")
    expect(SETTINGS_NAV_HISTORY_EVENT).toBe('settings_nav_history_click')
    expect(isUmamiEventName(SETTINGS_NAV_HISTORY_EVENT)).toBe(true)
  })
})

describe('« Mes signets » dans le menu de gauche (26/11)', () => {
  it('sous « Mon historique », allumée sur sa page, avec son événement', () => {
    const frame = read(FRAME)
    expect(frame).toContain("t('data.bookmarks')")
    expect(SETTINGS_NAV_BOOKMARKS_EVENT).toBe('settings_nav_bookmarks_click')
    expect(isUmamiEventName(SETTINGS_NAV_BOOKMARKS_EVENT)).toBe(true)
    expect(isSettingsBookmarksPath('/app/settings/bookmarks')).toBe(true)
    expect(isSettingsBookmarksPath('/app/settings/history')).toBe(false)
    expect(settingsPlace('/app/settings/bookmarks')).toEqual({ kind: 'sub', section: 'data' })
  })
})
