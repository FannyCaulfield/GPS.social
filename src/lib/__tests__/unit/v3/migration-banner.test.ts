import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MIGRATION_BANNER_ENABLED } from '@/lib/v3/migrationBanner'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('le bandeau « migration » de la landing (20/11)', () => {
  it('est allumé, en haut de la landing seulement, par-dessus le décor', () => {
    expect(MIGRATION_BANNER_ENABLED).toBe(true)
    expect(read('src/app/[locale]/(onboarding-v3)/(entry)/landing/LandingScreen.tsx')).toContain('banner={<MigrationBanner />}')
    // Par-dessus le haut du décor, jamais dans le flux : la page ne défile pas pour lui (iPhone SE, 20/11).
    expect(read('src/app/[locale]/(onboarding-v3)/OnboardingShell.tsx')).toContain('{banner ? <div className="absolute inset-x-0 top-0 z-10">{banner}</div> : null}')
  })

  it('est toujours là, sans croix ni mémoire ; « En savoir plus » ouvre la sheet', () => {
    const banner = read('src/components/v3/MigrationBanner.tsx')
    expect(banner).not.toContain('localStorage')
    expect(banner).not.toContain('onClose')
    expect(banner).toContain('<MigrationSheet open={sheetOpen} onOpenChange={setSheetOpen} />')
  })

  it('a ses textes en fr et en, les mêmes clés', () => {
    const fr = JSON.parse(read('messages/fr.json')).landing.migration
    const en = JSON.parse(read('messages/en.json')).landing.migration
    expect(Object.keys(fr).sort()).toEqual(['account', 'body', 'close', 'cta', 'more', 'stepsLabel', 'title'])
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort())
  })
})
