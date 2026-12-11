import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '@/../messages/en.json'
import fr from '@/../messages/fr.json'
import { CHANGELOG, changelogKey } from '@/lib/v3/changelog'

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
const SCREEN = readFileSync(join(process.cwd(), 'src/app/[locale]/(app)/app/settings/changelog/ChangelogScreen.tsx'), 'utf8')

type Page = { versions: Record<string, Record<string, string>> }

describe('l’historique des versions (11/12)', () => {
  it('la version de package.json a son entrée (à ajouter avec chaque numéro)', () => {
    expect(CHANGELOG.map((entry) => entry.version)).toContain(pkg.version)
  })

  it('de la 3.0 à la plus récente, la plus récente en tête, sans doublon, des jours valides', () => {
    expect(CHANGELOG.at(-1)?.version).toBe('3.0')
    const versions = CHANGELOG.map((entry) => entry.version)
    expect(new Set(versions).size).toBe(versions.length)
    const dates = CHANGELOG.map((entry) => entry.date)
    for (const date of dates) expect(Number.isNaN(Date.parse(`${date}T00:00:00Z`)), date).toBe(false)
    expect([...dates].sort().reverse()).toEqual(dates)
    const num = (v: string) => v.split('.').map(Number).concat(0, 0).slice(0, 3)
    for (let i = 1; i < versions.length; i++) {
      const [a, b] = [num(versions[i - 1]), num(versions[i])]
      expect(a[0] * 1e6 + a[1] * 1e3 + a[2], versions[i - 1]).toBeGreaterThan(b[0] * 1e6 + b[1] * 1e3 + b[2])
    }
  })

  it('chaque nouveauté a son texte en fr et en en, et rien de plus', () => {
    for (const [lang, messages] of [['fr', fr], ['en', en]] as const) {
      const page = (messages.v3Settings as unknown as { changelogPage: Page }).changelogPage
      expect(Object.keys(page.versions).sort(), lang).toEqual(CHANGELOG.map((entry) => changelogKey(entry.version)).sort())
      for (const entry of CHANGELOG) {
        const texts = page.versions[changelogKey(entry.version)]
        expect(Object.keys(texts).sort(), `${lang} ${entry.version}`).toEqual([...entry.items].sort())
        for (const item of entry.items) expect(texts[item], `${lang} ${entry.version} ${item}`).toBeTruthy()
      }
      expect(messages.v3About.links.changelog, lang).toBeTruthy()
    }
  })

  it('la clé d’une version, sans point', () => {
    expect(changelogKey('3.1.6')).toBe('v3_1_6')
    expect(changelogKey('3.0')).toBe('v3_0')
  })

  it('la page : sous-page des Réglages, le lien GitLab dans un nouvel onglet, le jour en UTC', () => {
    expect(SCREEN).toContain('<SettingsSubHeader')
    expect(SCREEN).toContain('href={SOURCE_CODE_TAGS_URL} target="_blank" rel="noopener noreferrer"')
    expect(SCREEN).toContain("timeZone: 'UTC'")
  })
})
