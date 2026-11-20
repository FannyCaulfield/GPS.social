import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DESKTOP_TABS, desktopTabForPath, isDonatePath, tabForPath } from '@/lib/v3/appTabs'
import { desktopMapMode, isDesktopPanelPath, panelOpensOn } from '@/lib/v3/desktop'
import { DONATE_EVENTS, DONATION_PURPOSE, DONATION_URL } from '@/lib/v3/donate'
import { V3_APP_DONATE_PATH } from '@/lib/v3/routes'
import { isUmamiEventName } from '@/lib/v3/umami'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const messages = (locale: 'fr' | 'en') => JSON.parse(read(`messages/${locale}.json`))

/** Le don (10/11 et 13/11 ; état : docs/etat/ETAT_don.md). */
describe('le don : la page, la barre, les Réglages', () => {
  it('la page : /app/soutenir ; sur desktop dans le panneau, la carte seule derrière', () => {
    expect(V3_APP_DONATE_PATH).toBe('/app/soutenir')
    expect(isDesktopPanelPath(V3_APP_DONATE_PATH)).toBe(true)
    expect(panelOpensOn(V3_APP_DONATE_PATH)).toBe(true)
    expect(desktopMapMode(V3_APP_DONATE_PATH)).toBe('plain')
  })

  it('mobile : l’onglet Réglages reste allumé ; desktop : aucune des cinq entrées du haut, « Soutenir » en bas', () => {
    expect(tabForPath(V3_APP_DONATE_PATH)).toBe('settings')
    expect(tabForPath(`/fr${V3_APP_DONATE_PATH}`)).toBe('settings')
    expect(desktopTabForPath(V3_APP_DONATE_PATH)).toBeNull()
    expect(DESKTOP_TABS).toHaveLength(5)
    expect(isDonatePath(V3_APP_DONATE_PATH)).toBe(true)
    expect(isDonatePath(`/en${V3_APP_DONATE_PATH}/`)).toBe(true)
    expect(isDonatePath('/app/settings')).toBe(false)
    expect(isDonatePath(null)).toBe(false)
  })

  it('la Fondation CNRS, fléchée vers l’ISC-PIF : « Autre », puis « ISCPIF » dans « Précisez »', () => {
    expect(DONATION_URL).toBe('https://fondation-cnrs.org/faire-un-don-en-france/#faire-un-don')
    expect(DONATION_PURPOSE).toBe('ISCPIF')
    for (const locale of ['fr', 'en'] as const) {
      const sheet = messages(locale).v3Donate.sheet
      expect(sheet.step1).toContain('<strong>Autre</strong>')
      expect(sheet.step1).toContain('Je donne pour')
      expect(sheet.step2).toContain('Précisez')
      expect(sheet.step2).toContain('<strong>{purpose}</strong>')
    }
  })

  it('Umami : huit noms, déclarés dans la liste fermée', () => {
    expect(Object.values(DONATE_EVENTS)).toEqual([
      'rail_donate_click', 'settings_donate_click', 'donate_sheet_open', 'donate_platform_click', 'donate_sheet_cancel', 'donate_badge_contact_click',
      'donate_close_click', 'donate_close_escape',
    ])
    for (const event of Object.values(DONATE_EVENTS)) expect(isUmamiEventName(event)).toBe(true)
  })

  it('les textes, en français et en anglais', () => {
    for (const locale of ['fr', 'en'] as const) {
      const m = messages(locale)
      for (const key of ['title', 'intro', 'whyTitle', 'why', 'whoTitle', 'who', 'forTitle', 'for1', 'for2', 'for3', 'tax', 'cta', 'ctaHint', 'badgeTitle', 'badge', 'settingsRow']) {
        expect(typeof m.v3Donate[key], `${locale} v3Donate.${key}`).toBe('string')
      }
      expect(m.v3Donate.badge).toContain('<link>')
      expect(typeof m.v3App.nav.donate).toBe('string')
      expect(typeof m.v3Relations.profile.supporter).toBe('string')
      expect(typeof m.v3Relations.profile.supporterLabel).toBe('string')
    }
  })

  it('desktop : une ✕ et Échap ferment la page — la carte seule, comme la Recherche (13/11)', () => {
    const screen = read('src/components/v3/donate/DonateScreen.tsx')
    expect(screen).toContain("onClick={() => close('click')}")
    expect(screen).toContain("close('escape')")
    expect(screen).toContain("aria-label={t('close')}")
    expect(screen).toMatch(/setCollapsed\(true\);\s*router\.push\(V3_APP_COMMUNITY_PATH\)/)
    expect(screen).toContain("event.key !== 'Escape'")
    for (const locale of ['fr', 'en'] as const) expect(typeof messages(locale).v3Donate.close).toBe('string')
  })

  it('la barre, les Réglages, la carte de profil : les points d’entrée sont branchés', () => {
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toContain('href={V3_APP_DONATE_PATH}')
    expect(rail).toContain('trackUmami(DONATE_EVENTS.rail)')
    const rows = read('src/components/v3/settings/SettingsAboutRows.tsx')
    expect(rows.indexOf('V3_APP_DONATE_PATH')).toBeLessThan(rows.indexOf('ABOUT_LINKS.map'))
    expect(rows).toContain('trackUmami(DONATE_EVENTS.settings)')
    const sheet = read('src/components/v3/relations/ProfileSheet.tsx')
    expect(sheet).toContain('{supporter ? <SupporterTag /> : null}')
    // Le badge se lit avec la sous-communauté, sans requête de plus pour une carte qui en a une.
    expect(sheet).toContain('supporter: result.ok && result.data.supporter === true')
  })
})
