import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingsSection } from '@/components/v3/settings/SettingsSection'
import { V3_APP_SETTINGS_PATH } from '@/lib/v3/routes'
import { SETTINGS_SECTIONS, settingsSectionAnchorId, settingsSectionFromParam, settingsSectionLink } from '@/lib/v3/settingsDesktop'

/**
 * La prise de la bande des chiffres de Relations (16/11) : elle mène à « Mes
 * données », où est la Reconnexion automatique, et dit l'état au survol (desktop).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('La prise de Relations mène à « Mes données » (16/11)', () => {
  it('le lien : la section affichée sur desktop (`?section=`), l’ancre pour le défilement sur mobile', () => {
    expect(settingsSectionLink('data')).toBe(`${V3_APP_SETTINGS_PATH}?section=data#settings-data`)
    const query = new URL(settingsSectionLink('data'), 'https://x.test').searchParams.get('section')
    expect(settingsSectionFromParam(query)).toBe('data')
    // Un `id` sans caractère à échapper, un par entrée.
    expect(new Set(SETTINGS_SECTIONS.map(settingsSectionAnchorId)).size).toBe(SETTINGS_SECTIONS.length)
    for (const section of SETTINGS_SECTIONS) expect(settingsSectionAnchorId(section)).toMatch(/^[a-z][a-z-]*$/)
  })

  it('Relations passe ce lien à la prise ; le clic garde `relations_settings_click`', () => {
    const screen = read('src/app/[locale]/(app)/app/network/RelationsScreen.tsx')
    expect(screen).toContain("settingsHref={settingsSectionLink('data')}")
    expect(screen).toContain("onSettingsClick={() => trackUmami('relations_settings_click')}")
  })

  it('la section porte l’ancre (une seule fois par entrée : Mes archives et les Outils de dev n’en ont pas)', () => {
    const html = renderToStaticMarkup(createElement(SettingsSection, { title: 'Mes données', navKey: 'data', anchorId: settingsSectionAnchorId('data'), children: 'x' }))
    expect(html).toContain('id="settings-data"')
    expect(html).toContain('scroll-mt-4')
    const settings = read('src/app/[locale]/(app)/app/settings/SettingsScreen.tsx')
    expect(settings).toContain("{...sectionAnchor('data')}")
    expect(settings).toContain("{...sectionAnchor('networks', { anchor: false })}")
    expect(settings).toContain("{...sectionAnchor('account', { anchor: false })}")
    // Aucun défilement écrit à la main : le saut à l'ancre seulement.
    expect(settings).not.toMatch(/scrollIntoView|scrollTo\(/)
  })
})

describe('L’infobulle de la prise (16/11)', () => {
  const header = read('src/components/v3/relations/RelationsSubHeader.tsx')

  it('desktop seulement, au survol et au focus du clavier, l’apparence de l’infobulle de la carte, cachée au lecteur d’écran', () => {
    expect(header).toContain('<SubTooltip')
    expect(header).toMatch(/aria-hidden="true"\s+data-relations-plug-tooltip=""/)
    expect(header).toContain('hidden w-max opacity-0')
    expect(header).toContain('peer-hover:opacity-100 peer-focus-visible:opacity-100')
    expect(header).toContain('desktop:block')
    // L'aria-label du lien reste (mobile et lecteur d'écran).
    expect(header).toContain("aria-label={autoReconnect ? t('reconnectOn') : t('reconnectOff')}")
  })

  it('sans événement Umami (comme l’infobulle d’un nom sur la carte)', () => {
    expect(header).not.toContain('trackUmami')
  })

  it('les textes, fr et en : l’état et le geste', () => {
    for (const locale of ['fr', 'en']) {
      const messages = JSON.parse(read(`messages/${locale}.json`)) as { v3Relations: { header: Record<string, string> } }
      const t = messages.v3Relations.header
      for (const key of ['tooltipTitle', 'tooltipOn', 'tooltipOnAction', 'tooltipOff', 'tooltipOffAction', 'reconnectOn', 'reconnectOff']) {
        expect(t[key], `${locale} ${key}`).toBeTruthy()
      }
    }
    const fr = (JSON.parse(read('messages/fr.json')) as { v3Relations: { header: Record<string, string> } }).v3Relations.header
    expect(fr.tooltipOnAction).toContain('Mes données')
    expect(fr.tooltipOn).toContain(' :')
  })
})
