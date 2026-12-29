import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CommunityCatalog } from '@/lib/v3/communities'
import {
  DISCOVER_API,
  discoverEntryRedirect,
  discoverInfluencerRow,
  discoverListCard,
  discoverMapEvent,
  discoverQuery,
  matchDiscoverCatalog,
  byShortestName,
  rankDiscoverAccounts,
  rankDiscoverCatalog,
  sortBySize,
} from '@/lib/v3/discover'
import { DISCOVER_SEARCH_LIMIT } from '@/lib/types/discover'
import { isUmamiEventName } from '@/lib/v3/umami'

/**
 * `/discover`, la carte v3 sans compte (16/11 ; `docs/etat/ETAT_discover.md`) : les règles pures de
 * la page, et ce qu'elle ne fait jamais sans session — appeler une route connectée, ouvrir une carte de
 * profil, chercher un membre par son nom. Les routes publiques elles-mêmes : `discover-routes.test.ts`.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')

const PAGE_FILES = [
  'src/app/[locale]/(discover)/discover/page.tsx',
  'src/components/v3/discover/DiscoverScreen.tsx',
  'src/components/v3/discover/DiscoverSearch.tsx',
  'src/components/v3/discover/DiscoverFiche.tsx',
  'src/components/v3/discover/DiscoverProfile.tsx',
  'src/components/v3/discover/DiscoverFeed.tsx',
  'src/lib/v3/discover.ts',
]

/** Les routes qui exigent une session (ETAT_discover §2) : jamais appelées par la page. */
const CONNECTED_ROUTES = [
  '/api/graph/v3/map/names',
  '/api/graph/v3/map/me',
  '/api/graph/v3/map/screen',
  '/api/graph/v3/map/account',
  '/api/graph/v3/map/relations',
  '/api/communities/card',
  '/api/communities/cards',
  '/api/search',
  '/api/follow-jobs',
  '/api/my_network',
  '/api/contents',
]

const CATALOG: CommunityCatalog = {
  version: 9,
  communities: [
    { id: 0, name: { fr: 'Écologie', en: 'Ecology' }, hue: 1 },
    { id: 1, name: { fr: 'Médias', en: 'Media' }, description: { fr: 'Médias indépendants', en: 'Independent media' }, hue: 2 },
  ],
  subCommunities: [
    { key: '0.1', community: 0, name: { fr: 'Climat', en: 'Climate' } },
    { key: '1.0', community: 1, name: { fr: 'Presse écologique', en: 'Green press' } },
    { key: '7.0', community: 7, name: { fr: 'Hors version', en: 'Out of version' } },
  ],
}

describe('/discover : les règles pures', () => {
  it('un membre connecté va par v3EntryTarget : onboardé → sa carte, pas encore → son onboarding ; sans session → la page', () => {
    expect(discoverEntryRedirect(null)).toBeNull()
    expect(discoverEntryRedirect(undefined)).toBeNull()
    expect(discoverEntryRedirect({ has_onboarded: true })).toBe('/app/communaute')
    expect(discoverEntryRedirect({ has_onboarded: false })).toBe('/onboarding/network')
  })

  it('les événements de la carte prennent le nom de la page ; le « @ », ⌖, Relations et le feed ne partent pas', () => {
    expect(discoverMapEvent('map_level_cluster')).toBe('discover_level_cluster')
    expect(discoverMapEvent('map_view_list_click')).toBe('discover_view_list_click')
    expect(discoverMapEvent('map_load_error')).toBe('discover_load_error')
    expect(discoverMapEvent('map_account_missing')).toBe('discover_account_missing')
    for (const event of ['map_lasso_open', 'map_localize_click', 'map_community_open', 'relations_map_community_open', 'community_feed_click', 'map_view_map_time', 'map_list_depth'] as const) {
      expect(discoverMapEvent(event)).toBeNull()
    }
    // Chaque nom rendu est dans la liste fermée (le relais ne transmet que ceux-là).
    for (const event of ['map_level_map', 'map_level_cluster', 'map_level_network', 'map_cluster_soon_click', 'map_view_map_click', 'map_view_list_click', 'map_list_see_map_click', 'map_load_error', 'map_load_retry', 'map_list_error', 'map_list_retry', 'map_account_focus', 'map_account_missing'] as const) {
      expect(isUmamiEventName(discoverMapEvent(event) ?? '')).toBe(true)
    }
  })

  it('la saisie des organisations : bords et @ retirés, 3 à 64 caractères, jamais un caractère de contrôle', () => {
    expect(discoverQuery('  @@le monde ')).toBe('le monde')
    expect(discoverQuery('ab')).toBeNull()
    expect(discoverQuery('a'.repeat(65))).toBeNull()
    expect(discoverQuery('ok\u0007ok')).toBeNull()
    expect(discoverQuery('abc')).toBe('abc')
  })

  it('communautés et sous-communautés cherchées dans le catalogue, sans accents, dans les deux langues, noms longs compris', () => {
    expect(matchDiscoverCatalog('ecolo', CATALOG)).toEqual([{ kind: 'community', community: 0 }, { kind: 'sub', community: 1, sub: '1.0' }])
    expect(matchDiscoverCatalog('independent', CATALOG)).toEqual([{ kind: 'community', community: 1 }])
    expect(matchDiscoverCatalog('climate', CATALOG)).toEqual([{ kind: 'sub', community: 0, sub: '0.1' }])
    // Une sous-communauté d'une communauté hors de la version : rien.
    expect(matchDiscoverCatalog('hors', CATALOG)).toEqual([])
    expect(matchDiscoverCatalog('e', CATALOG)).toEqual([])
    expect(matchDiscoverCatalog('ecolo', null)).toEqual([])
  })

  it('197 — chaque mot de la saisie, dans n’importe quel ordre, comme la recherche de l’app (`matchCatalog`)', () => {
    expect(matchDiscoverCatalog('presse ecologique', CATALOG)).toEqual([{ kind: 'sub', community: 1, sub: '1.0' }])
    expect(matchDiscoverCatalog('écologique presse', CATALOG)).toEqual([{ kind: 'sub', community: 1, sub: '1.0' }])
    // Un mot du nom, un de la description.
    expect(matchDiscoverCatalog('independent médias', CATALOG)).toEqual([{ kind: 'community', community: 1 }])
    expect(matchDiscoverCatalog('presse climat', CATALOG)).toEqual([])
  })

  it('la liste des communautés : 4 au plus, le nom affiché le plus court d’abord, à longueur égale la plus grande (26/11)', () => {
    const many: CommunityCatalog = {
      version: 9,
      communities: [
        { id: 0, name: { fr: 'Arts vivants', en: 'Performing arts' }, hue: 1 },
        { id: 1, name: { fr: 'Arts', en: 'Arts' }, hue: 2 },
        { id: 2, name: { fr: 'Artisanat', en: 'Crafts' }, hue: 3 },
        { id: 3, name: { fr: 'Street art', en: 'Street art' }, hue: 4 },
      ],
      subCommunities: [
        { key: '0.0', community: 0, name: { fr: 'Arts du cirque', en: 'Circus' } },
        { key: '2.0', community: 2, name: { fr: 'Artistes', en: 'Artists' } },
        { key: '3.0', community: 3, name: { fr: 'Art brut', en: 'Outsider art' } },
      ],
    }
    const names = new Map<string, string>([['c:0', 'Arts vivants'], ['c:1', 'Arts'], ['c:2', 'Artisanat'], ['c:3', 'Street art'], ['s:0.0', 'Arts du cirque'], ['s:2.0', 'Artistes'], ['s:3.0', 'Art brut']])
    const keyOf = (m: { kind: string; community: number; sub?: string }) => (m.kind === 'sub' ? `s:${m.sub}` : `c:${m.community}`)
    const sizes = new Map<string, number>([['c:2', 50], ['s:3.0', 900], ['s:2.0', 10]])
    const ranked = rankDiscoverCatalog('art', many, (m) => names.get(keyOf(m)) ?? null, (m) => sizes.get(keyOf(m)) ?? null)
    expect(DISCOVER_SEARCH_LIMIT).toBe(4)
    // « Arts » (4), puis « Art brut » (8, 900 comptes) avant « Artistes » (8, 10 comptes), puis « Artisanat » (9).
    expect(ranked.map((m) => names.get(keyOf(m)))).toEqual(['Arts', 'Art brut', 'Artistes', 'Artisanat'])
    // Toutes les communautés trouvées sont triées, pas seulement les 8 premières du catalogue.
    expect(matchDiscoverCatalog('art', many)).toHaveLength(7)
    // Un nom illisible (catalogue d'une autre langue) ne sort pas.
    expect(rankDiscoverCatalog('art', many, () => null, () => null)).toEqual([])
  })

  it('le tri des noms compte les caractères affichés, pas les octets ; l’ordre reçu départage le reste', () => {
    expect(byShortestName(['Écologie', 'Ecologie!', 'Ecologia'], (n) => n)).toEqual(['Écologie', 'Ecologia', 'Ecologie!'])
    expect(rankDiscoverAccounts([{ name: 'Le Monde diplo' }, { name: 'Le Monde' }, { name: 'Monde.fr' }, { name: 'Mondes' }, { name: 'MondeTV' }]).map((a) => a.name)).toEqual(['Mondes', 'MondeTV', 'Le Monde', 'Monde.fr'])
  })

  it('la vue Liste : par taille décroissante ; ni part, ni rang, ni post ; un compte influent sans relation ni suivi', () => {
    const cards = sortBySize([
      { community: 2, size: 10, influencers: [] },
      { community: 0, size: null, influencers: [] },
      { community: 1, size: 30, influencers: [{ key: 'x:123', name: 'Le Média', handle: '@lemedia', handleNetwork: 'twitter' as const, avatarUrl: null, followers: 4 }] },
    ])
    expect(cards.map((c) => c.community)).toEqual([1, 2, 0])
    const card = discoverListCard(cards[0])
    expect(card).toMatchObject({ community: 1, size: 30, share: null, post: null, rank: null })
    expect(card.influencers[0]).toMatchObject({ id: 'x:123', identityId: null, handle: 'lemedia', relation: null, networks: [], followers: 4, community: 1 })
    expect(discoverInfluencerRow({ key: 'i:00000000-0000-4000-8000-000000000001', name: 'A', handle: null, handleNetwork: null, avatarUrl: null, followers: 1 }, 3).identityId).toBe('00000000-0000-4000-8000-000000000001')
  })

  it('les adresses des routes publiques, sous /api/discover/', () => {
    expect(DISCOVER_API.names(9)).toBe('/api/discover/names?v=9')
    expect(DISCOVER_API.card(1, null)).toBe('/api/discover/card?community=1')
    expect(DISCOVER_API.card(1, '1.0')).toBe('/api/discover/card?community=1&sub=1.0')
    expect(DISCOVER_API.cards).toBe('/api/discover/cards')
    expect(DISCOVER_API.feed()).toBe('/api/discover/feed')
    expect(DISCOVER_API.feed('mastodon')).toBe('/api/discover/feed?networks=mastodon')
    expect(DISCOVER_API.search('le monde')).toBe('/api/discover/search?q=le%20monde')
    expect(DISCOVER_API.account(9, 'x:1')).toBe('/api/discover/account?v=9&key=x%3A1')
  })
})

describe('/discover : aucune route connectée sans session', () => {
  it('la page et ses composants n’appellent que des routes publiques', () => {
    for (const file of PAGE_FILES) {
      const source = read(file)
      for (const route of CONNECTED_ROUTES) expect(source, `${file} → ${route}`).not.toContain(`'${route}`)
      for (const route of CONNECTED_ROUTES) expect(source, `${file} → ${route}`).not.toContain(`\`${route}`)
    }
  })

  it('la carte en mode public : ni map/me, ni noms, cartes ou position connectés, ni ⌖ ni « @ », un nom ouvre la carte de profil de la page', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('if (!isPublic) void apiRequest<GraphMapMeResponse>(`/api/graph/v3/map/me?v=${versionId}`)')
    expect(map).toContain('isPublic ? DISCOVER_API.names(versionId) : `/api/graph/v3/map/names?v=${versionId}`')
    expect(map).toContain('isPublic ? DISCOVER_API.account(versionId, key) : mapAccountUrl(versionId, key)')
    expect(map).toMatch(/if \(isPublic\) \{\s*\/\/[^\n]*\n\s*void apiRequest<DiscoverCardsResponse>\(DISCOVER_API\.cards\)/)
    expect(map).toContain('{isPublic ? null : <MapOptions')
    expect(map).toMatch(/\(name: GraphMapName\) => \{\s*\/\/[^\n]*\n\s*if \(isPublic\) \{\s*discoverRef\.current\?\.onOpenProfile\(name\);\s*return;/)
    // Le panneau et la barre de l'app n'existent pas : la logique du mobile, à toute largeur ; la carte
    // laisse la place du panneau de la page, à droite.
    expect(map).toContain('const isDesktop = isDesktopScreen && !isPublic;')
    expect(map).toContain('(isDesktop || (isPublic && isDesktopScreen)) && !panelCollapsed ? panelRightInset : 0')
    // La carte de profil de l'app (routes connectées) n'est jamais ouverte, ses jobs jamais lus.
    expect(map).toContain('enabled: !isPublic })')
    // La part de mes relations (map/relations) n'est lue que sur desktop : jamais en mode public.
    expect(map).toContain("const wanted = onRelations || (isDesktop && level === 'cluster') || meCardOpen;")
  })

  it('la recherche : le catalogue et la route publique seulement (personnes morales et membres visibles, 166), jamais la recherche des membres', () => {
    const search = read('src/components/v3/discover/DiscoverSearch.tsx')
    expect(search).toContain('DISCOVER_API.search(query)')
    expect(search).not.toContain('/api/search')
    expect(search).not.toMatch(/trackUmami\([^)]*raw/)
  })

  it('les zooms (16/11) : un compte influent → la carte sur lui ; une communauté de la recherche ou d’une carte de profil → la carte la montre à son échelle (dézoome depuis Réseau)', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('askDesktopRef.current = isDesktop || isPublic;')
    expect(map).toContain('const publicShowToken = discover?.showToken ?? 0;')
    const screen = read('src/components/v3/discover/DiscoverScreen.tsx')
    expect(screen).toMatch(/from: 'sheet',\s*\}\);\s*focusOn\(entry\.id\);/)
    expect(screen).toContain("if (from !== 'map') setShowToken((value) => value + 1);")
    expect(screen).toContain("onOpenCommunity={(community, sub) => openFiche({ community, sub }, 'profile')}")
    // La fiche ouverte (étiquette d'une carte de profil, recherche, bulle) retire la balise de la personne mise en avant.
    expect(screen).toMatch(/const openFiche = useCallback\([\s\S]*?setFocusAccount\(null\);/)
    expect(map).toMatch(/if \(focusAccount === null\) \{\s*requestedAccountRef\.current = null;\s*if \(isPublic\) setAccountMark\(null\);/)
  })

  it('la carte de profil sans compte : nom, photo, communauté, réseaux — jamais un pseudo, un suivi, des relations ni un post', () => {
    const card = read('src/components/v3/discover/DiscoverProfile.tsx')
    expect(card).toContain('DISCOVER_API.profile(target.key)')
    expect(card).toContain('<NetworkBadges networks={profile.networks} />')
    expect(card).not.toMatch(/handle|commonRelations|follow|lastPost|\/api\/search/)
    expect(card).toContain("trackUmami('discover_profile_join_click')")
    expect(DISCOVER_API.profile('x:1')).toBe('/api/discover/profile?key=x%3A1')
  })

  it('la page n’a ni « Vous », ni ⌖, ni « @ », ni « i » : les boutons de la maquette sont retirés, pas grisés', () => {
    const screen = read('src/components/v3/discover/DiscoverScreen.tsx')
    expect(screen).toContain('mode="public"')
    expect(screen).not.toMatch(/MapOptions|onLocalize|onLasso|disabled=\{true\}/)
  })

  it('mobile : le sélecteur d’échelle est dans le flux, au-dessus de « Calculer ma position → » — jamais à une hauteur fixe (22/12)', () => {
    const screen = read('src/components/v3/discover/DiscoverScreen.tsx')
    expect(screen).toContain('scaleSlot={isDesktop ? undefined : scaleSlot}')
    expect(screen.indexOf('ref={setScaleSlot}')).toBeLessThan(screen.indexOf("computePosition('bottom')"))
    expect(read('src/components/v3/map/CommunityMap.tsx')).not.toContain('bottom-28')
  })
})

describe('/discover : le feed des organisations (22/12)', () => {
  const feed = read('src/components/v3/discover/DiscoverFeed.tsx')
  const screen = read('src/components/v3/discover/DiscoverScreen.tsx')

  it('la carte de post en lecture seule : ni fiche du post dans l’app, ni auteur, ni signalement, ni lecteur vidéo', () => {
    expect(feed).toContain('DISCOVER_API.feed')
    expect(feed).not.toMatch(/openInApp|onOpenAuthor=|onReport=|playVideos|onTeaser=|quote=/)
  })

  it('tout geste ouvre « Rejoignez GPS.social », qui mène au choix du réseau', () => {
    for (const event of ['discover_feed_like_click', 'discover_feed_repost_click', 'discover_feed_reply_click', 'discover_feed_bookmark_click']) {
      expect(feed).toMatch(new RegExp(`askToJoin\\([^)]*'${event}'`))
    }
    expect(screen.match(/<DiscoverFeed [^>]*onJoin=\{join\}/g)).toHaveLength(2)
    expect(screen).toContain('router.push(V3_NETWORK_PATH)')
  })

  it('le feed n’est lu que s’il se montre : au premier « Feed » sur mobile, avec le panneau sur desktop', () => {
    expect(screen).toContain('useDiscoverFeed(isDesktop || feedOpened, networks)')
  })

  it('les quatorze noms Umami validés sont dans la liste fermée', () => {
    for (const name of ['open', 'map_click', 'post_open', 'end_reached', 'like_click', 'repost_click', 'reply_click', 'bookmark_click', 'join_click', 'join_close', 'end_join_click', 'empty', 'load_error', 'load_retry']) {
      expect(isUmamiEventName(`discover_feed_${name}`), name).toBe(true)
      expect(`${feed}${screen}`, name).toContain(`'discover_feed_${name}'`)
    }
  })
})

describe('/discover : les textes', () => {
  const fr = JSON.parse(read('messages/fr.json')).v3Discover
  const en = JSON.parse(read('messages/en.json')).v3Discover
  const keys = (o: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]))
  const values = (o: Record<string, unknown>): string[] => Object.values(o).flatMap((v) => (v && typeof v === 'object' ? values(v as Record<string, unknown>) : [String(v)]))

  it('trois chiffres sur /discover : communautés, relations (le chiffre de la Landing), comptes sur la carte (16/11)', () => {
    expect(fr.stats.relations).toContain('relations')
    expect(en.stats.relations).toContain('connections')
    const page = read('src/app/[locale]/(discover)/discover/page.tsx')
    expect(page).toContain('new StatsService(pgStatsRepository).getGlobalStats()')
    expect(page).toContain('global.connections.followers + global.connections.following')
    // La Landing n'a plus que les communautés et les relations.
    const landing = JSON.parse(read('messages/fr.json')).landing.stats
    expect(landing.accounts).toBeUndefined()
    expect(landing.relations).toContain('relations')
  })

  it('les mêmes clés en français et en anglais', () => {
    expect(keys(fr).sort()).toEqual(keys(en).sort())
  })

  it('en français : apostrophes typographiques, espaces insécables avant : ; ? !', () => {
    for (const text of values(fr)) {
      expect(text, text).not.toContain("'")
      expect(text, text).not.toMatch(/ [:;?!]/)
    }
  })

  it('« Rejoindre pour découvrir » sur la carte de profil ; plus de ligne sous le champ de la recherche (16/11)', () => {
    expect(fr.profile.join).toBe('Rejoindre pour découvrir')
    expect(en.profile.join).toBe('Join to discover')
    expect(fr.search.note).toBeUndefined()
    expect(read('src/components/v3/discover/DiscoverSearch.tsx')).not.toContain("t('note')")
  })
})
