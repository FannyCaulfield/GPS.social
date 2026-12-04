import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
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
    expect(read('src/components/v3/feed/PostScreen.tsx')).toMatch(/if \(appBackStaysInApp\(currentAppLocation\(\)\)\) router\.back\(\);\s*else router\.push\(V3_APP_FEED_PATH\);/)
    expect(read('src/components/v3/survey/SurveyScreen.tsx')).not.toContain('history.length')
    expect(read('src/app/[locale]/(app)/app/layout.tsx')).toContain('<AppEntryNote />')
  })
})
