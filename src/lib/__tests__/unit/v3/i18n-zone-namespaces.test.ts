import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL, FULL_ZONES, GENERATED_FILE, LOCALE_DIR, ROOT_ENTRIES, ZONES, clientNamespacesOf, generatedContent, localeRelative, zoneEntries } from '@/i18n/clientNamespaces.mjs'
import { pickMessages } from '@/i18n/pickMessages'
import fr from '../../../../../messages/fr.json'
import en from '../../../../../messages/en.json'

/**
 * Le dictionnaire par zone (charge, piste 12) : la liste générée est celle du code, chaque zone a son
 * layout qui la pose, aucune page ne tombe hors zone (elle n'aurait qu'un dictionnaire vide), et chaque
 * chemin existe en français et en anglais.
 */
describe('dictionnaire par zone', () => {
  it('le fichier généré est à jour (`node src/i18n/clientNamespaces.mjs`)', () => {
    expect(fs.readFileSync(GENERATED_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(generatedContent())
  })

  it('chaque zone a un layout qui pose <ZoneIntl zone="…">', () => {
    for (const [zone, dir] of Object.entries(ZONES as Record<string, string>)) {
      const layout = path.join(LOCALE_DIR, dir, 'layout.tsx')
      // `/admin` vit hors du dépôt public : absent, rien à vérifier.
      if (!fs.existsSync(path.join(LOCALE_DIR, dir))) continue
      expect(fs.existsSync(layout), `${dir}/layout.tsx`).toBe(true)
      expect(fs.readFileSync(layout, 'utf8')).toContain(`<ZoneIntl zone="${zone}">`)
    }
    expect(fs.readFileSync(path.join(LOCALE_DIR, 'layout.tsx'), 'utf8')).toContain('<ZoneIntl zone="root">')
  })

  it('aucune page ne tombe dans la zone racine', () => {
    const root = (zoneEntries().root as string[]).map(localeRelative).sort()
    expect(root).toEqual([...ROOT_ENTRIES].sort())
  })

  it('chaque chemin existe en fr et en en', () => {
    const zones = JSON.parse(generatedContent()) as Record<string, string[]>
    for (const [zone, paths] of Object.entries(zones)) {
      if (paths.includes(ALL)) {
        expect(FULL_ZONES.includes(zone) || paths.length === 1).toBe(true)
        continue
      }
      for (const messages of [fr, en]) {
        const picked = pickMessages(messages as never, paths)
        for (const p of paths) {
          const value = p.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], picked)
          expect(value, `${zone} : ${p}`).toBeDefined()
        }
      }
    }
  })

  it('la Landing n’emporte que ses textes', () => {
    const zones = JSON.parse(generatedContent()) as Record<string, string[]>
    expect(zones.entry).toEqual(['landing', 'v3About'])
    expect(zones.root).toEqual([])
  })
})

describe('clientNamespacesOf', () => {
  it('suit les imports d’un composant client', () => {
    const file = path.join(LOCALE_DIR, '(onboarding-v3)', '(entry)', 'layout.tsx')
    expect(clientNamespacesOf([file])).toEqual([])
  })
})

describe('pickMessages', () => {
  const messages = { a: { b: 'x', c: { d: 'y' } }, e: 'z' }
  it('recopie les sous-arbres demandés', () => {
    expect(pickMessages(messages, ['a.c', 'e'])).toEqual({ a: { c: { d: 'y' } }, e: 'z' })
  })
  it('tout pour *', () => {
    expect(pickMessages(messages, ['*'])).toBe(messages)
  })
  it('ignore un chemin absent', () => {
    expect(pickMessages(messages, ['a.zz', 'q'])).toEqual({})
  })
})
