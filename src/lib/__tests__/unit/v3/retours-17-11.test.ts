import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { panelOpensOn } from '@/lib/v3/desktop'
import { MAP_TEXT_SCALE_DESKTOP } from '@/lib/v3/map/network'
import { V3_APP_DONATE_PATH, V3_APP_SURVEY_PATH } from '@/lib/v3/routes'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const messages = (locale: 'fr' | 'en') => JSON.parse(read(`messages/${locale}.json`))

describe('retours du 17/11 : « Soutenir » et l’avis s’ouvrent de partout (desktop)', () => {
  it('leurs pages déplient le panneau', () => {
    expect(panelOpensOn(V3_APP_DONATE_PATH)).toBe(true)
    expect(panelOpensOn(V3_APP_SURVEY_PATH)).toBe(true)
  })

  it('leurs entrées font comme les autres : la vue d’avant part, le panneau se déplie', () => {
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toMatch(/const onPanelEntry = \(\) => \{\s*resetView\(\);\s*setCollapsed\(false\);/)
    expect(rail).toContain('<SurveyRailEntry entryClassName={railEntryClasses} onOpen={onPanelEntry} />')
    expect(rail).toMatch(/trackUmami\(DONATE_EVENTS\.rail\);\s*onPanelEntry\(\);/)
    expect(read('src/components/v3/survey/SurveyEntries.tsx')).toMatch(/trackUmami\(BETA_SURVEY_EVENTS\.openRail\);\s*onOpen\?\.\(\);/)
  })

  it('une communauté retirée en partant vers une page du panneau ne replie pas le panneau sous elle', () => {
    const state = read('src/components/v3/HomePanelState.tsx')
    expect(state).toContain('if (!(livePathRef.current && panelOpensOn(livePathRef.current))) applyCollapsed(true);')
  })
})

describe('retours du 17/11 : la fin du feed invite à faire une pause', () => {
  it('un texte fr et en, le lien pour continuer juste dessous', () => {
    expect(messages('fr').v3Feed.end.upToDate.pause).toMatch(/pause : vous pouvez quitter votre écran/)
    expect(messages('fr').v3Feed.end.upToDate.pause).toContain('’')
    expect(messages('en').v3Feed.end.upToDate.pause).toMatch(/break/)
    const end = read('src/components/v3/feed/EndFeed.tsx')
    expect(end).toMatch(/<p className=\{PAUSE\}>\{t\('pause'\)\}<\/p>\s*<TextLink onClick=\{\(\) => onOpen\(next\)\}>/)
  })
})

describe('retours du 17/11 : le texte de la carte plus gros sur desktop', () => {
  it('un facteur sur desktop seulement ; le placement des noms mesure la même taille', () => {
    expect(MAP_TEXT_SCALE_DESKTOP).toBeGreaterThan(1)
    expect(read('src/components/v3/map/CommunityMap.tsx')).toContain('textScale={isDesktopScreen ? MAP_TEXT_SCALE_DESKTOP : 1}')
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    // Aucune taille de texte en dur : toutes passent par le facteur, le placement aussi.
    expect(canvas).not.toMatch(/getSize: (LABEL_PX|CLUSTER_STYLE\.labelPx|NETWORK_STYLE\.namePx|spec\.labelPx|FEED_READING_STYLE\.labelPx),/)
    expect(canvas).not.toMatch(/fontPx: (CLUSTER_STYLE\.labelPx|NETWORK_STYLE\.namePx|ME_MAP\.labelPx),/)
    expect(canvas).toContain('fontPx: textPx(NETWORK_STYLE.namePx),')
  })
})

describe('retours du 17/11 : une bulle cliquée sur la carte de la Recherche ouvre sa fiche (desktop)', () => {
  it('communauté et sous-communauté : choisies (fiche dans le panneau), flèche vers la Recherche', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).not.toContain('en attendant DK7')
    expect(map).not.toMatch(/if \(isDesktop && !onHome\) \{\s*(focus\(community\)|requestedSubRef)/)
    expect(map).toContain("select({ community, sub: null }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);")
    expect(map).toContain("select({ community, sub: key }, 'map', onSearch ? { kind: 'page', page: 'search' } : undefined);")
  })
})
