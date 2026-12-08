import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { communityLookup, type CommunityCatalog } from '@/lib/v3/communities'
import {
  SEARCH_HOME_ROWS,
  searchHomeCommunities,
  searchHomeCommunityData,
  searchHomeSections,
  searchRequestUrl,
  type SearchHomeStatus,
} from '@/lib/v3/searchScreen'

/*
 * La page du champ vide de la recherche (Fanny, 07/12 ; cadrage
 * CADRAGE_recherche_champ_vide_2026-12-07.md, dossier de travail).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('page du champ vide : les sections et le repli', () => {
  const statuses: SearchHomeStatus[] = ['loading', 'empty', 'shown', 'error']

  it('tout à montrer : Votre communauté et À découvrir, pas de repli', () => {
    expect(searchHomeSections({ community: 'shown', discover: 'shown' })).toEqual({ community: true, discover: true, popular: false })
  })

  it('pas de communauté : « Les plus suivis » à sa place, À découvrir reste', () => {
    expect(searchHomeSections({ community: 'empty', discover: 'shown' })).toEqual({ community: false, discover: true, popular: true })
  })

  it('rien à découvrir (aucun suivi connu compris) : « Les plus suivis » à sa place, la communauté reste', () => {
    expect(searchHomeSections({ community: 'shown', discover: 'empty' })).toEqual({ community: true, discover: false, popular: true })
  })

  it('les deux vides : un seul repli', () => {
    expect(searchHomeSections({ community: 'empty', discover: 'empty' })).toEqual({ community: false, discover: false, popular: true })
  })

  it('le repli seulement pour une section VIDE : jamais pendant une lecture ni pour une lecture en échec', () => {
    for (const community of statuses) {
      for (const discover of statuses) {
        const sections = searchHomeSections({ community, discover })
        expect(sections.popular).toBe(community === 'empty' || discover === 'empty')
        // La communauté n'a ni attente ni erreur à elle : elle est là ou pas.
        expect(sections.community).toBe(community === 'shown')
        // À découvrir garde sa place pendant la lecture (lignes fantômes) et en échec (la carte d'erreur).
        expect(sections.discover).toBe(discover !== 'empty')
      }
    }
  })
})

describe('page du champ vide : ma communauté', () => {
  const has = (community: number) => community !== 9
  const sizes = { communities: [{ id: 1, size: 312_000, cx: 0, cy: 0, spread: 0 }, { id: 2, size: 50, cx: 0, cy: 0, spread: 0 }] }
  const clusters = {
    clusters: [
      { key: '1.0', community: 1, size: 41_000, noise: 0, cx: 0, cy: 0, r: 0 },
      { key: '1.1', community: 1, size: 37_000, noise: 0, cx: 0, cy: 0, r: 0 },
      { key: '1.2', community: 1, size: 2_100, noise: 0, cx: 0, cy: 0, r: 0 },
      { key: '2.0', community: 2, size: 50, noise: 0, cx: 0, cy: 0, r: 0 },
    ],
  }

  it('aucun abonnement placé (`position` null) : pas de communauté', () => {
    expect(searchHomeCommunityData({ position: null }, has, sizes, clusters)).toBeNull()
  })

  it('la communauté masquée (159), hors du catalogue de l’onglet : pas de communauté', () => {
    expect(searchHomeCommunityData({ position: { x: 0, y: 0, community: 9, source: 'node' }, sub: '9.0' }, has, sizes, clusters)).toBeNull()
  })

  it('mon nœud X : ma sous-communauté, ma taille et celles de mes sous-communautés seulement', () => {
    expect(searchHomeCommunityData({ position: { x: 0, y: 0, community: 1, source: 'node' }, sub: '1.2' }, has, sizes, clusters)).toEqual({
      community: 1,
      sub: '1.2',
      size: 312_000,
      subs: [{ key: '1.0', size: 41_000 }, { key: '1.1', size: 37_000 }, { key: '1.2', size: 2_100 }],
    })
  })

  it('« Vous » posé par 132 (`median`) : pas de sous-communauté à moi, même si une arrivait', () => {
    expect(searchHomeCommunityData({ position: { x: 0, y: 0, community: 1, source: 'median' }, sub: '1.2' }, has, sizes, clusters)?.sub).toBeNull()
  })

  it('une sous-communauté qui n’est pas de ma communauté est ignorée', () => {
    expect(searchHomeCommunityData({ position: { x: 0, y: 0, community: 1, source: 'node' }, sub: '2.0' }, has, sizes, clusters)?.sub).toBeNull()
  })

  it('tailles illisibles : la communauté quand même, sans chiffre ni sous-communauté', () => {
    expect(searchHomeCommunityData({ position: { x: 0, y: 0, community: 1, source: 'node' } }, has, null, null)).toEqual({ community: 1, sub: null, size: null, subs: [] })
  })

  const catalog: CommunityCatalog = {
    version: 3,
    communities: [{ id: 1, name: { fr: 'Sciences', en: 'Science' }, hue: 2 }],
    subCommunities: [
      { key: '1.0', community: 1, name: { fr: 'Astronomie', en: 'Astronomy' } },
      { key: '1.2', community: 1, name: { fr: 'Climatologie', en: 'Climatology' } },
      // 1.1 : sans nom.
    ],
  }

  it('les cartes : la communauté, puis la mienne, puis les autres de la plus grosse à la plus petite ; sans nom, pas de carte', () => {
    const data = { community: 1, sub: '1.2', size: 312_000, subs: [{ key: '1.0', size: 41_000 }, { key: '1.1', size: 37_000 }, { key: '1.2', size: 2_100 }, { key: '1.3', size: 90_000 }] }
    const cards = searchHomeCommunities(data, communityLookup(catalog, 'fr'))
    expect(cards.map((card) => card.sub ?? card.kind)).toEqual(['community', '1.2', '1.0'])
    expect(cards[0]).toEqual({ kind: 'community', id: 1, sub: null, parentId: null, size: 312_000, name: { fr: 'Sciences', en: 'Sciences' }, communityName: { fr: 'Sciences', en: 'Sciences' } })
    expect(cards[1]).toMatchObject({ kind: 'sub_community', id: 1, sub: '1.2', parentId: 1, size: 2_100, name: { fr: 'Climatologie', en: 'Climatologie' } })
  })

  it('les noms dans la langue de l’écran', () => {
    const cards = searchHomeCommunities({ community: 1, sub: null, size: null, subs: [{ key: '1.0', size: 3 }] }, communityLookup(catalog, 'en'))
    expect(cards.map((card) => card.name.en)).toEqual(['Science', 'Astronomy'])
  })

  it('sans ma sous-communauté : les plus grosses d’abord', () => {
    const cards = searchHomeCommunities({ community: 1, sub: null, size: null, subs: [{ key: '1.2', size: 5 }, { key: '1.0', size: 9 }] }, communityLookup(catalog, 'fr'))
    expect(cards.map((card) => card.sub)).toEqual([null, '1.0', '1.2'])
  })

  it('une communauté que l’onglet ne connaît pas : rien', () => {
    expect(searchHomeCommunities({ community: 4, sub: null, size: 1, subs: [] }, communityLookup(catalog, 'fr'))).toEqual([])
  })
})

describe('page du champ vide : aucune ligne sans borne', () => {
  it('« À découvrir » et le repli : 3 lignes, demandées telles quelles à la route, sans saisie ni curseur', () => {
    expect(SEARCH_HOME_ROWS).toBe(3)
    const url = new URL(searchRequestUrl('relevant', '', null, { limit: SEARCH_HOME_ROWS }), 'https://x.test')
    expect(url.pathname).toBe('/api/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({ list: 'relevant', limit: '3' })
  })

  it('useSearchHome ne lit que « Pertinent » et « Populaire » à 3 lignes, jamais une carte de profil', () => {
    const hook = read('src/hooks/useSearchHome.ts')
    const calls = [...hook.matchAll(/searchRequestUrl\((.*?)\), \{ cache/g)].map((match) => match[1])
    expect(calls).toEqual([
      "'relevant', '', null, { limit: SEARCH_HOME_ROWS, positions: isDesktopNow() }",
      "'popular', '', null, { limit: SEARCH_HOME_ROWS, positions: isDesktopNow() }",
    ])
    expect(hook).not.toContain('/api/search/profile')
    expect(hook).not.toMatch(/'all'/)
  })

  it('useSearch : à champ vide, plus jamais « Tous » ; seulement « Pertinent » de « Tout voir », 20 au plus (la route)', () => {
    const hook = read('src/hooks/useSearch.ts')
    expect(hook).toContain("const home = query === '' && !seeAll;")
    expect(hook).toContain("const list = query === '' ? 'relevant' : searchListFor(query, filter);")
    expect(hook).toContain('if (home || cache.current.has(key)) return;')
  })

  it('la page se garde dix minutes après la sortie de l’écran, comme la recherche', () => {
    const hook = read('src/hooks/useSearchHome.ts')
    expect(hook).toContain('isSearchMemoryFresh(memory.savedAt, Date.now())')
    expect(hook).toMatch(/useEffect\(\s*\(\) => \(\) => \{\s*memory = searchMemoryLeftAt\(memory, Date\.now\(\)\);\s*\},\s*\[\],?\s*\)/)
    expect(hook).not.toMatch(/localStorage|sessionStorage/)
  })

  it('la fin des 100 comptes du jour n’est plus annoncée (ni texte ni événement)', () => {
    const screen = read('src/app/[locale]/(app)/app/search/SearchScreen.tsx')
    expect(screen).not.toContain('search_list_end_reached')
    expect(screen).not.toContain("t('listEnd')")
    expect(read('src/lib/v3/umami.ts')).not.toContain('search_list_end_reached')
  })
})
