import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appBackStaysInApp, noteAppEntry, resetAppEntry } from '@/lib/v3/appBack'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('« ← » d’une page de post ou de « Mon avis » (P7, 04/12)', () => {
  beforeEach(() => resetAppEntry())

  it('entré dans l’app par cette page (lien collé, onglet déjà utilisé) : pas de retour en arrière', () => {
    noteAppEntry('/fr/app/post/abc')
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(false)
  })

  it('venu d’une autre page de l’app : retour en arrière', () => {
    noteAppEntry('/fr/app/feed')
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(true)
  })

  it('seule la première page du document compte', () => {
    noteAppEntry('/fr/app/post/abc')
    noteAppEntry('/fr/app/feed')
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(false)
    expect(appBackStaysInApp('/fr/app/post/def')).toBe(true)
  })

  it('rien de noté : pas de retour en arrière', () => {
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(false)
  })

  it('plus de `history.length` ; le layout de `/app` note la page d’entrée', () => {
    expect(read('src/components/v3/feed/PostScreen.tsx')).not.toContain('history.length')
    expect(read('src/components/v3/feed/PostScreen.tsx')).toMatch(/if \(appBackStaysInApp\(currentAppLocation\(\)(, entryBelowPath\(\))?\)\) router\.back\(\);\s*else router\.push\(V3_APP_FEED_PATH\);/)
    expect(read('src/components/v3/survey/SurveyScreen.tsx')).not.toContain('history.length')
    expect(read('src/app/[locale]/(app)/app/layout.tsx')).toContain('<AppEntryNote />')
  })
})

describe('« ← » après un onglet rechargé sur la page d’un post (04/12)', () => {
  const origin = 'https://gps.social'
  const withNavigation = (entries: Array<string | null>, index: number) => {
    ;(globalThis as Record<string, unknown>).window = {
      location: { origin, pathname: '/fr/app/post/abc', search: '' },
      navigation: { currentEntry: { index }, entries: () => entries.map((url) => ({ url })) },
    }
  }
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window
    resetAppEntry()
  })

  it('l’entrée d’avant que donne le navigateur l’emporte : une page de l’app (rechargement compris) → en arrière', () => {
    noteAppEntry('/fr/app/post/abc')
    withNavigation([`${origin}/fr/app/communaute?zone=x`, `${origin}/fr/app/post/abc`], 1)
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(true)
  })

  it('une page du site hors de l’app (la landing) ou rien avant : le feed', () => {
    withNavigation([`${origin}/fr/landing`, `${origin}/fr/app/post/abc`], 1)
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(false)
    withNavigation([`${origin}/fr/app/post/abc`], 0)
    expect(appBackStaysInApp('/fr/app/post/abc')).toBe(false)
  })

  it('sans API Navigation : l’étape d’en dessous vue par le module, sinon la page d’entrée', () => {
    expect(appBackStaysInApp('/fr/app/post/abc', '/app?from=onboarding')).toBe(true)
    expect(appBackStaysInApp('/fr/app/post/abc', '/landing')).toBe(false)
  })
})
