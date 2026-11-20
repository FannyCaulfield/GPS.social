import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { communityLookup, communityName, HUE_COUNT, hueStyle, isHue, type CommunityCatalog } from '@/lib/v3/communities'

/**
 * C6 — les communautés lues en base : le catalogue de la version en cours (076), la palette de
 * teintes, et plus aucun « 0..9 » dans le code v3.
 */

const ROOT = process.cwd()

const CATALOG: CommunityCatalog = {
  version: 7,
  communities: [
    { id: 0, name: { fr: 'Jeux vidéo', en: 'Gaming' }, hue: 0 },
    { id: 6, name: { fr: 'Médias français', en: 'French media' }, hue: 6 },
    // Au-delà de dix, numéros non contigus : un recalcul peut en donner autant.
    { id: 14, name: { fr: 'Cuisine', en: 'Cooking' }, hue: 11 },
    { id: 12, name: { fr: 'Sans teinte', en: 'No hue' }, hue: null },
  ],
}

describe('le catalogue des communautés (C6)', () => {
  it('nom dans la langue de l’écran, teinte, classes : tout numéro de la version, même au-delà de dix', () => {
    const fr = communityLookup(CATALOG, 'fr')
    expect(fr.version).toBe(7)
    expect(fr.ids).toEqual([0, 6, 12, 14])
    expect(fr.has(14)).toBe(true)
    expect(fr.name(14)).toBe('Cuisine')
    expect(fr.hue(14)).toBe(11)
    expect(fr.style(14)?.tag).toBe('bg-hue-11 text-on-hue-11')
    expect(communityLookup(CATALOG, 'en').name(6)).toBe('French media')
    expect(communityLookup(CATALOG, 'fr-CA').name(0)).toBe('Jeux vidéo')
  })

  it('la couleur suit la TEINTE, jamais le numéro', () => {
    const lookup = communityLookup(CATALOG, 'fr')
    expect(lookup.style(14)?.ring).toBe('border-hue-11')
    expect(lookup.style(14)?.ring).not.toContain('14')
  })

  it('une communauté sans teinte : classes neutres, pas d’exception', () => {
    const lookup = communityLookup(CATALOG, 'fr')
    expect(lookup.hue(12)).toBeNull()
    expect(lookup.style(12)?.ring).toBe('border-interactive/30')
    expect(lookup.name(12)).toBe('Sans teinte')
  })

  it('un numéro hors de la version, ou null : ni nom, ni style', () => {
    const lookup = communityLookup(CATALOG, 'fr')
    for (const value of [3, 99, null, undefined]) {
      expect(lookup.has(value)).toBe(false)
      expect(lookup.name(value)).toBeNull()
      expect(lookup.style(value)).toBeNull()
      expect(lookup.hue(value)).toBeNull()
    }
  })

  it('catalogue illisible : rien, sans exception', () => {
    const lookup = communityLookup(null, 'fr')
    expect(lookup.version).toBeNull()
    expect(lookup.ids).toEqual([])
    expect(lookup.name(0)).toBeNull()
  })

  it('083 : description = le nom long quand le nom affiché est le court ; null sinon', () => {
    const catalog: CommunityCatalog = {
      version: 2,
      communities: [
        { id: 0, name: { fr: 'Tech', en: 'Tech' }, description: { fr: 'Tech, web et design', en: 'Tech, web and design' }, hue: 2 },
        { id: 16, name: { fr: 'Sport', en: 'Sports' }, hue: 17 },
      ],
    }
    expect(communityLookup(catalog, 'fr').name(0)).toBe('Tech')
    expect(communityLookup(catalog, 'fr').description(0)).toBe('Tech, web et design')
    expect(communityLookup(catalog, 'en').description(0)).toBe('Tech, web and design')
    expect(communityLookup(catalog, 'fr').description(16)).toBeNull()
    expect(communityLookup(catalog, 'fr').description(99)).toBeNull()
  })

  it('159 : le nom d’une sous-communauté dont la communauté est hors catalogue (masquée) : null', () => {
    const catalog: CommunityCatalog = {
      ...CATALOG,
      subCommunities: [
        { key: '0.1', community: 0, name: { fr: 'Esport', en: 'Esports' } },
        { key: '13.0', community: 13, name: { fr: 'Contenus adultes', en: 'Adult content' } },
      ],
      hidden: [13],
    }
    const lookup = communityLookup(catalog, 'fr')
    expect(lookup.subName('0.1')).toBe('Esport')
    expect(lookup.subName('13.0')).toBeNull()
    expect(lookup.has(13)).toBe(false)
    expect(lookup.name(13)).toBeNull()
  })

  it('communityName : français pour fr…, anglais sinon', () => {
    expect(communityName({ fr: 'Recherche', en: 'Research' }, 'fr')).toBe('Recherche')
    expect(communityName({ fr: 'Recherche', en: 'Research' }, 'de')).toBe('Research')
  })
})

describe('la palette des communautés', () => {
  const tokens = readFileSync(join(ROOT, 'src/app/tokens.css'), 'utf8')
  const globals = readFileSync(join(ROOT, 'src/app/globals.css'), 'utf8')

  it('HUE_COUNT teintes, chacune avec son texte, dans tokens.css et globals.css', () => {
    expect(HUE_COUNT).toBe(18)
    for (let hue = 0; hue < HUE_COUNT; hue += 1) {
      expect(tokens).toMatch(new RegExp(`--color-hue-${hue}: #[0-9a-f]{6}`))
      expect(tokens).toMatch(new RegExp(`--color-text-on-hue-${hue}: #[0-9a-f]{6}`))
      expect(globals).toContain(`--color-hue-${hue}: var(--color-hue-${hue});`)
      expect(globals).toContain(`--text-color-on-hue-${hue}: var(--color-text-on-hue-${hue});`)
      expect(hueStyle(hue).tag).toBe(`bg-hue-${hue} text-on-hue-${hue}`)
    }
    expect(tokens).not.toMatch(new RegExp(`--color-hue-${HUE_COUNT}:`))
  })

  it('hors palette : neutre', () => {
    expect(isHue(HUE_COUNT)).toBe(false)
    expect(isHue(-1)).toBe(false)
    expect(isHue(2.5)).toBe(false)
    expect(hueStyle(HUE_COUNT).ring).toBe('border-interactive/30')
    expect(hueStyle(null).ring).toBe('border-interactive/30')
  })

  it('les deux teintes ajoutées passent 4,5:1 avec leur texte', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (high + 0.05) / (low + 0.05)
    }
    for (const hue of [10, 11]) {
      const color = new RegExp(`--color-hue-${hue}: (#[0-9a-f]{6})`).exec(tokens)![1]
      const text = new RegExp(`--color-text-on-hue-${hue}: (#[0-9a-f]{6})`).exec(tokens)![1]
      expect(contrast(color, text)).toBeGreaterThanOrEqual(4.5)
    }
  })
})

/** Les fichiers du code v3 (écrans, composants, routes et services qu'ils lisent), sans les tests. */
function v3Files(): string[] {
  const roots = [
    'src/lib/v3',
    'src/components/v3',
    'src/app/[locale]/(app)',
    'src/app/api/communities',
    'src/app/api/contents',
    'src/app/api/graph/v3/communities',
    'src/app/api/graph/v3/map',
    'src/lib/services/communityCatalogService.ts',
    'src/lib/services/communityService.ts',
    'src/lib/services/feedService.ts',
    'src/lib/services/searchService.ts',
    'src/lib/services/graphMapService.ts',
    'src/lib/services/followerCommunityStats.ts',
    'src/lib/repositories/graph/pg-graph-map-repository.ts',
    'src/lib/repositories/graph/pg-viewer-community-repository.ts',
    'src/lib/repositories/network/pg-search-repository.ts',
  ]
  const out: string[] = []
  const walk = (path: string) => {
    const full = join(ROOT, path)
    if (statSync(full).isDirectory()) {
      for (const entry of readdirSync(full)) walk(join(path, entry))
    } else if (/\.(ts|tsx)$/.test(path)) {
      out.push(path)
    }
  }
  roots.forEach(walk)
  return out
}

/** Le code sans ses commentaires (les commentaires peuvent raconter l'histoire des dix). */
function codeOf(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`])\/\/.*$/, '$1'))
    .join('\n')
}

describe('plus aucun « 0..9 » dans le code v3 (C6)', () => {
  const files = v3Files()

  it('les fichiers sont trouvés', () => {
    expect(files.length).toBeGreaterThan(50)
  })

  it.each([
    ['la liste des dix', /\[\s*0\s*,\s*1\s*,\s*2\s*,\s*3\s*,\s*4\s*,\s*5\s*,\s*6\s*,\s*7\s*,\s*8\s*,\s*9\s*\]/],
    ['les anciens helpers', /\b(isCommunityId|COMMUNITY_IDS|communityLabelKey|communityColorCss|communityRgb)\b/],
    ['les tokens par numéro de communauté', /community-\d/],
    ['les libellés i18n par numéro', /v3Relations\.communities|['"`]communities\.\$\{/],
    ['un numéro de communauté à un chiffre', /\/\^\[0-9\]\$\/|\/\^\\d\$\//],
    ['une table de nœuds nommée', /graph_nodes_\d/],
  ])('%s', (_label, pattern) => {
    const offenders = files.filter((file) => pattern.test(codeOf(readFileSync(join(ROOT, file), 'utf8'))))
    expect(offenders).toEqual([])
  })

  it('les messages ne portent plus les noms des communautés', () => {
    for (const locale of ['fr', 'en']) {
      const messages = JSON.parse(readFileSync(join(ROOT, `messages/${locale}.json`), 'utf8'))
      expect(messages.v3Relations.communities).toBeUndefined()
      expect(messages.v3Map.unknownCommunity).toBeUndefined()
      expect(messages.v3Feed.tabs.unknownCommunity).toBeUndefined()
    }
  })
})
