import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SearchAccount, SearchResponse } from '@/lib/types/search'
import { homeProfileBack } from '@/lib/v3/desktop'
import { searchPositionRequests } from '@/lib/v3/feedAuthorPositions'
import {
  CLUSTER_LEVEL_ABOVE_FIT,
  COMMUNITY_SHOW_ABOVE_FIT,
  MAP_TO_CLUSTER_START,
  MAP_TO_NETWORK_END,
  MAP_TO_NETWORK_START,
  MINOR_CLUSTERS_END,
  lodAt,
  showingAboveFit,
} from '@/lib/v3/map/lod'
import { sameSearchMapLink, searchMapLink } from '@/lib/v3/searchMap'
import { appendSearchPage, searchRequestUrl } from '@/lib/v3/searchScreen'

/**
 * Desktop DK7 — la Recherche dans le panneau, sur la carte du layout (06/11 et 09/11 ;
 * esquisse D9 `146:9488` ; `docs/etat/ETAT_desktop.md`).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')

const IDENTITY_A = '00000000-0000-4000-8000-00000000000a'
const IDENTITY_B = '00000000-0000-4000-8000-00000000000b'

const account = (id: string, over: Partial<SearchAccount> = {}): SearchAccount => ({
  id,
  identityId: id.startsWith('i:') ? id.slice(2) : null,
  handle: `h${id.slice(-1)}.bsky.social`,
  handleNetwork: 'bluesky',
  name: null,
  avatarUrl: null,
  community: 3,
  relation: null,
  level: 'graph',
  networks: ['bluesky'],
  ...over,
})

const A = account(`i:${IDENTITY_A}`, { name: 'Prof. Martin' })
const B = account(`i:${IDENTITY_B}`, { community: null, level: 'feed' })
const L = account('x:42', { name: 'Le Média', handle: 'lemedia', handleNetwork: 'twitter', community: 6, level: 'legal' })

const response = (over: Partial<SearchResponse> = {}): SearchResponse => ({
  list: 'all',
  query: 'martin',
  accounts: [A, B, L],
  communities: [{ kind: 'community', id: 7, sub: null, parentId: null, size: 300, name: { fr: 'Recherche', en: 'Research' }, communityName: { fr: 'Recherche', en: 'Research' } }],
  followingKnown: true,
  nextCursor: null,
  positions: {
    version: 3,
    // B (consentement feed seul, ni abonné ni abonnement) n'a pas de place : 121 / 126 ne le rendent pas.
    authors: { [A.id]: { x: 1, y: 2, community: 3, sub: '3.1' }, [L.id]: { x: -4, y: 5, community: 6, sub: null } },
  },
  ...over,
})

describe('DK7 : les positions d’une page de la recherche (121 / 126)', () => {
  it('les clés des lignes servies, chacune une fois, 200 au plus ; une clé illisible est ignorée', () => {
    expect(searchPositionRequests([A.id, L.id, A.id, 'b:did:plc:x', 'i:pas-un-uuid'])).toEqual([
      { k: A.id, person: A.id },
      { k: L.id, person: L.id },
    ])
    const many = Array.from({ length: 250 }, (_, i) => `x:${i + 1}`)
    expect(searchPositionRequests(many)).toHaveLength(200)
  })

  it('demandées avec la page sur desktop seulement (`positions=1`)', () => {
    expect(searchRequestUrl('all', 'martin')).toBe('/api/search?list=all&q=martin')
    expect(searchRequestUrl('all', '', 'abc', { positions: true })).toBe('/api/search?list=all&cursor=abc&positions=1')
  })

  it('une page de plus : les places des deux pages réunies ; une autre version, celles de la dernière', () => {
    const first = response({ query: '', accounts: [A], positions: { version: 3, authors: { [A.id]: { x: 1, y: 2, community: 3, sub: null } } } })
    const next = response({ query: '', accounts: [L], positions: { version: 3, authors: { [L.id]: { x: 0, y: 0, community: 6, sub: null } } } })
    expect(Object.keys(appendSearchPage(first, next).positions?.authors ?? {})).toEqual([A.id, L.id])
    const other = { ...next, positions: { version: 4, authors: {} } }
    expect(appendSearchPage(first, other).positions).toEqual({ version: 4, authors: {} })
    // Sans positions (mobile) : rien n'apparaît.
    const bare = { ...first, positions: undefined }
    expect(appendSearchPage(bare, { ...next, positions: undefined }).positions).toBeUndefined()
  })
})

describe('DK7 : ce que la page allume sur la carte (esquisse D9)', () => {
  it('avec une saisie : une balise par compte qui a une place, son nom ; l’anneau des communautés trouvées ; elles et celles des balises allumées', () => {
    const link = searchMapLink(response(), null)
    expect(link?.version).toBe(3)
    expect(link?.marks.map((m) => [m.key, m.label, m.community])).toEqual([
      [A.id, 'Prof. Martin', 3],
      // Le texte principal de la ligne : le pseudo d'une personne morale sans identité.
      [L.id, '@lemedia', 6],
    ])
    expect(link?.rings).toEqual([7])
    expect(link?.lit).toEqual([7, 3, 6])
    expect(link?.hovered).toBeNull()
  })

  it('un compte sans place n’a rien, sans rien dire, même survolé', () => {
    const link = searchMapLink(response(), B.id)
    expect(link?.marks.some((m) => m.key === B.id)).toBe(false)
    expect(link?.hovered).toBeNull()
  })

  it('la ligne survolée allume sa balise', () => {
    expect(searchMapLink(response(), L.id)?.hovered).toMatchObject({ key: L.id, community: 6, x: -4, y: 5 })
  })

  it('champ vide (09/11, A) : aucune balise posée, rien d’effacé, pas d’anneau ; seule la ligne survolée', () => {
    const empty = response({ query: '', communities: [] })
    expect(searchMapLink(empty, null)).toMatchObject({ marks: [], lit: [], rings: [], hovered: null })
    expect(searchMapLink(empty, A.id)?.hovered?.key).toBe(A.id)
  })

  it('un filtre (Pertinent, Populaire, Lié) : pas d’anneau (les communautés ne s’affichent que sur « Tous »)', () => {
    const link = searchMapLink(response({ list: 'linked' }), null)
    expect(link?.rings).toEqual([])
    expect(link?.lit).toEqual([3, 6])
  })

  it('une saisie qui ne trouve personne de placé et aucune communauté : rien d’effacé', () => {
    expect(searchMapLink(response({ accounts: [B], communities: [] }), null)?.lit).toEqual([])
  })

  it('sans positions (mobile, ou illisibles) : rien', () => {
    expect(searchMapLink(response({ positions: undefined }), A.id)).toBeNull()
    expect(searchMapLink(response({ positions: null }), A.id)).toBeNull()
    expect(searchMapLink(null, null)).toBeNull()
  })

  it('deux liens qui montrent la même chose : la carte ne redessine rien', () => {
    expect(sameSearchMapLink(searchMapLink(response(), A.id), searchMapLink(response(), A.id))).toBe(true)
    expect(sameSearchMapLink(searchMapLink(response(), A.id), searchMapLink(response(), L.id))).toBe(false)
    expect(sameSearchMapLink(null, null)).toBe(true)
  })
})

describe('DK7 : la carte de profil de la Recherche dans le panneau', () => {
  it('« ← La recherche », son événement, et le texte fr / en', () => {
    expect(homeProfileBack({ listOpen: false, fromFiche: false, selection: null, feedView: 'personal', onSearch: true })).toEqual({ kind: 'search' })
    expect(read('src/components/v3/relations/ProfileSheet.tsx')).toContain("? 'profile_back_to_search_click'")
    const fr = JSON.parse(read('messages/fr.json'))
    const en = JSON.parse(read('messages/en.json'))
    expect(fr.v3Relations.profile.panelBack.search).toBe('La recherche')
    expect(en.v3Relations.profile.panelBack.search).toBe('Search')
  })

  it('une balise touchée compte search_map_marker_open, la flèche search_map_arrow_click', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("trackUmami('search_map_marker_open')")
    expect(map).toContain("trackUmami('search_map_arrow_click')")
  })

  it('le compte ouvert depuis un résultat : la carte glisse sur lui, à l’échelle Réseau (09/11) — sur la Recherche seulement', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("const openedOnSearch = onSearch && home.profile !== null ? (search?.hovered ?? null) : null;")
    expect(map).toContain("ask({ kind: 'point', target: openedOnSearch.position, aboveFit: LOCALIZE_ABOVE_FIT });")
    // Le compte ouvert (ligne ou balise) devient la ligne allumée : c'est sa place de 121 / 126.
    const screen = read('src/app/[locale]/(app)/app/search/SearchScreen.tsx')
    expect(screen).toContain('if (isDesktop) setHovered({ key: account.id, list: shownKey });')
    expect(screen).toContain('setHovered({ key: account.id, list: shownKeyRef.current });')
  })

  it('fermer la Recherche sans la barre (09/11) : ✕ à droite du champ ou Échap → la carte seule, comme Accueil ; desktop seulement', () => {
    const screen = read('src/app/[locale]/(app)/app/search/SearchScreen.tsx')
    expect(screen).toContain("trackUmami(how === 'click' ? 'search_close_click' : 'search_close_escape');")
    expect(screen).toMatch(/setCollapsed\(true\);\s*router\.push\(V3_APP_COMMUNITY_PATH\);/)
    // Échap attend que la carte de profil soit fermée.
    expect(screen).toContain('if (!isDesktop || profile) return;')
    expect(screen).toContain("{isDesktop ? (\n              <button\n                type=\"button\"\n                onClick={() => closeSearch('click')}")
    const fr = JSON.parse(read('messages/fr.json'))
    const en = JSON.parse(read('messages/en.json'))
    expect(fr.v3Search.close).toBe('Fermer la recherche')
    expect(en.v3Search.close).toBe('Close search')
  })

  it('partout sur desktop (09/11) : une carte de profil ouverte fait glisser la carte sur le compte, à l’échelle Réseau — sauf depuis la carte elle-même', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("const markToFocus = isDesktop && !onSearch && home.profile !== null && profileSource !== 'map' ? profileMark : null;")
    expect(map).toContain("ask({ kind: 'point', target: graphToMap(markToFocus.x, markToFocus.y), aboveFit: LOCALIZE_ABOVE_FIT });")
    expect(read('src/components/v3/relations/ProfileSheet.tsx')).toContain("claimProfile(instanceId, () => closeRef.current(false), source === 'community' ? 'fiche' : undefined, source, () => nameRef.current);")
    // Une de mes relations non visible sur le graphe (Relations surtout) : sa place pour moi, dans le panneau seulement.
    const profile = read('src/components/v3/relations/ProfileSheet.tsx')
    expect(profile).toContain('mapAccountUrl(version, key, { mine: inPanel })')
    expect(read('src/lib/v3/mapAccount.ts')).toContain("${options.mine ? '&mine=1' : ''}")
  })

  it('mobile inchangé : la ligne ne suit le survol que si on lui passe `onHover`, donné sur desktop seulement', () => {
    const screen = read('src/app/[locale]/(app)/app/search/SearchScreen.tsx')
    expect(screen).toContain('onHover={isDesktop ? ')
    expect(screen).toContain('publish(isDesktop ? searchMapLink(shown, hoveredKey) : null)')
    expect(read('src/hooks/useSearch.ts')).toContain('positions: isDesktopNow()')
  })
})

describe('Desktop : une communauté ou une sous-communauté choisie, à l’échelle qui la montre (09/11)', () => {
  const network = MAP_TO_NETWORK_END + 0.6

  it('une communauté : depuis l’échelle Réseau ou Clusters, retour où ses bulles sont pleines ; déjà à l’échelle Carte, le zoom ne change pas', () => {
    expect(showingAboveFit('community', network, true)).toBe(COMMUNITY_SHOW_ABOVE_FIT)
    expect(showingAboveFit('community', CLUSTER_LEVEL_ABOVE_FIT, true)).toBe(COMMUNITY_SHOW_ABOVE_FIT)
    expect(showingAboveFit('community', 0.3, true)).toBeNull()
    expect(lodAt(COMMUNITY_SHOW_ABOVE_FIT, true).mapFade).toBe(1)
    expect(COMMUNITY_SHOW_ABOVE_FIT).toBeLessThan(MAP_TO_CLUSTER_START)
    // Sans sous-communautés : l’échelle Carte dure jusqu’au fondu vers Réseau.
    expect(showingAboveFit('community', CLUSTER_LEVEL_ABOVE_FIT, false)).toBeNull()
    expect(showingAboveFit('community', network, false)).toBe(COMMUNITY_SHOW_ABOVE_FIT)
  })

  it('une sous-communauté : l’échelle Clusters, même depuis Réseau (plus près) ; déjà à l’échelle Clusters, le zoom ne change pas', () => {
    expect(showingAboveFit('cluster', network, true)).toBe(CLUSTER_LEVEL_ABOVE_FIT)
    expect(showingAboveFit('cluster', 0, true)).toBe(CLUSTER_LEVEL_ABOVE_FIT)
    expect(showingAboveFit('cluster', CLUSTER_LEVEL_ABOVE_FIT + 0.3, true)).toBeNull()
    expect(showingAboveFit('minor-cluster', CLUSTER_LEVEL_ABOVE_FIT, true)).toBe(MINOR_CLUSTERS_END + 0.1)
    expect(lodAt(CLUSTER_LEVEL_ABOVE_FIT, true).clusterFade).toBe(1)
    expect(MINOR_CLUSTERS_END + 0.1).toBeLessThan(MAP_TO_NETWORK_START)
  })

  it('partout sur desktop (09/11 : cohérent dans toute l’appli) — toute demande de caméra vers une communauté ou une sous-communauté ; mobile inchangé', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("const shown = (askDesktopRef.current || show) && (next.kind === 'community' || next.kind === 'cluster') ? { ...next, show: true } : next;")
    // Mobile (17/11) : venue de la Recherche (`&from=search`), la fiche se montre aussi à son échelle.
    expect(map).toContain("ask({ kind: 'community', community }, showOpenedRef.current);")
    expect(map).toContain("ask({ kind: 'cluster', key: centredSub }, showOpenedRef.current);")
    expect(read('src/app/[locale]/(app)/app/MapScreen.tsx')).toContain('showOpened={fromSearch}')
    // Plus de cas à part pour la Recherche : une seule règle.
    expect(map).not.toContain('takeFromSearch')
    // D'une sous-communauté à sa communauté (la même communauté) : montrée à son échelle (09/11).
    expect(map).toContain('if (openCommunity !== requestedRef.current || (isDesktop && leftSub)) focus(openCommunity);')
    // La communauté déjà choisie, son étiquette touchée sur une carte de profil : montrée de nouveau.
    expect(map).toContain("if (openSub !== null) ask({ kind: 'cluster', key: openSub });")
    expect(read('src/components/v3/relations/ProfileSheet.tsx')).toContain('home.showSelection();')
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).toContain("const shown = request.show ? showingAboveFit('community', current - fit, hasClusters) : null;")
  })
})

