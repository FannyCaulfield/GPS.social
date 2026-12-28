import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SearchAccount, SearchProfile, SearchResponse } from '@/lib/types/search'
import {
  appendSearchPage,
  effectiveSearchQuery,
  isSearchInputTooShort,
  isSearchMemoryFresh,
  searchMemoryLeftAt,
  pruneSearchCache,
  searchAccountLabel,
  searchCacheKey,
  searchEmptyKind,
  searchListFor,
  searchProfileAction,
  searchProfileFollowId,
  searchProfileMayFollow,
  searchProfilePlaceholder,
  searchProfileUrl,
  searchRequestUrl,
  selectSearchFilter,
  showsSearchCommunities,
} from '@/lib/v3/searchScreen'

const IDENTITY = '00000000-0000-4000-8000-000000000001'

/** Une ligne de liste (S8) : ce qu'elle affiche. */
const account = (over: Partial<SearchAccount> = {}): SearchAccount => ({
  id: `i:${IDENTITY}`, identityId: IDENTITY, handle: 'helene.bsky.social', handleNetwork: 'bluesky', name: null,
  avatarUrl: null, community: 7, relation: null, level: 'graph', networks: ['bluesky', 'twitter'],
  ...over,
})

/** La carte d'une personne (GET /api/search/profile). */
const profile = (over: Partial<SearchProfile> = {}): SearchProfile => ({
  id: `i:${IDENTITY}`, identityId: IDENTITY, name: 'Hélène', avatarUrl: null, community: 7, relation: null,
  accounts: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, status: 'available' }] },
  becameFollowableAt: null, commonRelations: 4, handle: 'helene.bsky.social', handleNetwork: 'bluesky', level: 'graph',
  ...over,
})

const response = (over: Partial<SearchResponse> = {}): SearchResponse => ({
  list: 'all', query: '', accounts: [], communities: [], followingKnown: true, nextCursor: null, ...over,
})

describe('écran de recherche : la saisie', () => {
  it('moins de trois caractères : rien n’est envoyé', () => {
    for (const input of ['', '  ', '@', 'a', 'ab', '@ab', ' ab ']) expect(effectiveSearchQuery(input)).toBe('')
  })

  it('à partir de trois : la saisie nettoyée, apostrophes comprises', () => {
    expect(effectiveSearchQuery('  @Martin ')).toBe('Martin')
    expect(effectiveSearchQuery('d’al')).toBe('d’al')
    expect(effectiveSearchQuery("d'al")).toBe("d'al")
  })

  it('refusée par la route (trop longue, caractère de contrôle) : rien n’est envoyé', () => {
    expect(effectiveSearchQuery('a'.repeat(65))).toBe('')
    expect(effectiveSearchQuery('mar\u0000tin')).toBe('')
  })

  it('« il faut trois caractères » : une ou deux lettres seulement', () => {
    expect(isSearchInputTooShort('')).toBe(false)
    expect(isSearchInputTooShort('@')).toBe(false)
    expect(isSearchInputTooShort('a')).toBe(true)
    expect(isSearchInputTooShort('@ab')).toBe(true)
    expect(isSearchInputTooShort('abc')).toBe(false)
  })
})

describe('écran de recherche : l’appel', () => {
  it('champ vide : ni `q` ni graine (S6 : l’ordre est celui du serveur)', () => {
    expect(searchRequestUrl('all', '')).toBe('/api/search?list=all')
    expect(searchRequestUrl('all', '', null)).toBe('/api/search?list=all')
  })

  it('la suite : le curseur reçu, tel quel', () => {
    expect(searchRequestUrl('all', '', 'eyJ2IjoxfQ')).toBe('/api/search?list=all&cursor=eyJ2IjoxfQ')
  })

  it('une page de plus : les comptes à la suite, sans doublon, avec le curseur de la nouvelle page', () => {
    const a = account({ id: 'i:a' })
    const b = account({ id: 'i:b' })
    const c = account({ id: 'i:c' })
    const first = response({ accounts: [a, b], nextCursor: 'c1' })
    const merged = appendSearchPage(first, response({ accounts: [b, c], nextCursor: 'c2' }))
    expect(merged.accounts.map((entry) => entry.id)).toEqual(['i:a', 'i:b', 'i:c'])
    expect(merged.nextCursor).toBe('c2')
    expect(appendSearchPage(merged, response({ accounts: [], nextCursor: null })).nextCursor).toBeNull()
    // La liste gardée n'est pas modifiée en place.
    expect(first.accounts).toHaveLength(2)
  })

  it('saisie encodée, jamais telle quelle dans l’URL', () => {
    const url = searchRequestUrl('linked', "d'al & co=1")
    expect(url.startsWith('/api/search?list=linked&q=')).toBe(true)
    expect(new URL(url, 'https://x.test').searchParams.get('q')).toBe("d'al & co=1")
    expect(url).not.toContain('&co=')
  })

  it('champ vide : « Tous », même avec un filtre coché', () => {
    expect(searchListFor('', null)).toBe('all')
    expect(searchListFor('', 'popular')).toBe('all')
  })

  it('saisie : tout le monde sans filtre, la liste du filtre sinon', () => {
    expect(searchListFor('martin', null)).toBe('all')
    expect(searchListFor('martin', 'relevant')).toBe('relevant')
    expect(searchListFor('martin', 'linked')).toBe('linked')
  })

  it('un tap sur une chip : un filtre remplace l’autre, « Tous » ou le filtre coché ramènent à « Tous »', () => {
    expect(selectSearchFilter(null, 'popular')).toBe('popular')
    expect(selectSearchFilter('popular', 'linked')).toBe('linked')
    expect(selectSearchFilter('linked', 'linked')).toBeNull()
    expect(selectSearchFilter('linked', 'all')).toBeNull()
    expect(selectSearchFilter(null, 'all')).toBeNull()
  })

  it('les communautés seulement sur « Tous »', () => {
    expect(showsSearchCommunities('all')).toBe(true)
    for (const list of ['relevant', 'popular', 'linked'] as const) expect(showsSearchCommunities(list)).toBe(false)
  })
})

describe('écran de recherche : la mémoire de la visite', () => {
  it('garde le champ vide et la saisie en cours, oublie les autres saisies', () => {
    const cache = new Map<string, number>([
      [searchCacheKey('all', ''), 1],
      [searchCacheKey('linked', ''), 2],
      [searchCacheKey('all', 'mar'), 3],
      [searchCacheKey('all', 'martin'), 4],
      [searchCacheKey('popular', 'martin'), 5],
    ])
    pruneSearchCache(cache, 'martin')
    expect([...cache.values()]).toEqual([1, 2, 4, 5])
  })

  it('la recherche est retrouvée pendant dix minutes', () => {
    const at = Date.parse('2026-10-13T12:00:00Z')
    expect(isSearchMemoryFresh(at, at)).toBe(true)
    expect(isSearchMemoryFresh(at, at + 10 * 60 * 1000)).toBe(true)
    expect(isSearchMemoryFresh(at, at + 10 * 60 * 1000 + 1)).toBe(false)
    expect(isSearchMemoryFresh(at, at - 1)).toBe(false)
  })

  it('les dix minutes comptent depuis la sortie de l’écran, pas depuis la dernière frappe (P8, 04/12)', () => {
    const typedAt = Date.parse('2026-12-04T12:00:00Z')
    const leftAt = typedAt + 9 * 60 * 1000
    const left = searchMemoryLeftAt({ savedAt: typedAt, input: 'martin' }, leftAt)
    expect(left).toEqual({ savedAt: leftAt, input: 'martin' })
    // Revenu 12 min après la frappe, 3 min après la sortie : retrouvée.
    expect(isSearchMemoryFresh(typedAt, typedAt + 12 * 60 * 1000)).toBe(false)
    expect(isSearchMemoryFresh(left!.savedAt, typedAt + 12 * 60 * 1000)).toBe(true)
    // Plus de dix minutes après la sortie : oubliée.
    expect(isSearchMemoryFresh(left!.savedAt, leftAt + 10 * 60 * 1000 + 1)).toBe(false)
    expect(searchMemoryLeftAt(null, leftAt)).toBeNull()
  })

  it('useSearch date sa mémoire au démontage', () => {
    const hook = readFileSync(join(process.cwd(), 'src/hooks/useSearch.ts'), 'utf8')
    expect(hook).toMatch(/useEffect\(\s*\(\) => \(\) => \{\s*memory = searchMemoryLeftAt\(memory, Date\.now\(\)\);\s*\},\s*\[\],?\s*\)/)
  })

  it('changer « Visibilité sur le graphe » oublie la recherche gardée (28/12)', () => {
    const hook = readFileSync(join(process.cwd(), 'src/hooks/useSearch.ts'), 'utf8')
    expect(hook).toMatch(/export function forgetSearch\(\): void \{\s*memory = null;\s*\}/)
    const settings = readFileSync(join(process.cwd(), 'src/app/[locale]/(app)/app/settings/SettingsScreen.tsx'), 'utf8')
    const change = settings.slice(settings.indexOf('const changeGraphVisible ='), settings.indexOf('const [reconnect, setReconnect]'))
    // Seulement une fois le réglage enregistré : un échec sort avant.
    expect(change).toMatch(/if \(!result\.ok\) \{[\s\S]*return;\s*\}[\s\S]*forgetSearch\(\);/)
  })

  it('une clé par chip et par saisie', () => {
    expect(searchCacheKey('all', 'martin')).not.toBe(searchCacheKey('linked', 'martin'))
    expect(searchCacheKey('all', '')).not.toBe(searchCacheKey('all', 'martin'))
  })
})

describe('écran de recherche : la ligne', () => {
  it('le pseudo en texte principal', () => {
    expect(searchAccountLabel(account())).toBe('@helene.bsky.social')
    expect(searchAccountLabel(account({ handle: 'helene@piaille.fr', handleNetwork: 'mastodon' }))).toBe('@helene@piaille.fr')
    expect(searchAccountLabel(account({ handle: '@helene' }))).toBe('@helene')
  })

  it('sans pseudo : le nom ; sans rien : null', () => {
    expect(searchAccountLabel(account({ handle: null, name: ' Ambassade ' }))).toBe('Ambassade')
    expect(searchAccountLabel(account({ handle: null, name: null }))).toBeNull()
  })
})

describe('écran de recherche : liste vide', () => {
  it('des comptes : pas d’état vide', () => {
    expect(searchEmptyKind(response({ accounts: [account()] }))).toBeNull()
  })

  it('saisie sans compte : aucun résultat', () => {
    expect(searchEmptyKind(response({ query: 'zzz' }))).toBe('no_result')
  })

  it('champ vide sans compte : la liste de la chip est vide', () => {
    expect(searchEmptyKind(response({ list: 'linked' }))).toBe('empty_list')
  })

  it('« Pertinent pour vous » sans suivi connu : on le dit, saisie ou non', () => {
    expect(searchEmptyKind(response({ list: 'relevant', followingKnown: false }))).toBe('following_unknown')
    expect(searchEmptyKind(response({ list: 'relevant', followingKnown: false, query: 'martin' }))).toBe('following_unknown')
    expect(searchEmptyKind(response({ list: 'relevant', followingKnown: true }))).toBe('empty_list')
    expect(searchEmptyKind(response({ list: 'popular', followingKnown: false }))).toBe('empty_list')
  })
})

describe('écran de recherche : le bouton de la carte', () => {
  const linked = { bluesky: true, mastodon: false }

  it('montrable et suivable sur un réseau lié : Suivre', () => {
    expect(searchProfileAction(profile(), linked)).toEqual({ kind: 'follow', back: false, networks: ['bluesky'] })
  })

  it('il me suit : Suivre en retour', () => {
    expect(searchProfileAction(profile({ relation: 'follows_you' }), linked)).toEqual({ kind: 'follow', back: true, networks: ['bluesky'] })
  })

  it('personne morale sans identité : pas de bouton', () => {
    expect(searchProfileAction(profile({ id: 'x:123', identityId: null, follow: null, handleNetwork: 'twitter', level: 'legal' }), linked)).toEqual({ kind: 'none' })
  })

  it('relation de « Lié » non montrable : pas de bouton, même suivable', () => {
    expect(searchProfileAction(profile({ level: null, relation: 'follows_you' }), linked)).toEqual({ kind: 'none' })
  })

  it('aucun de ses réseaux lié chez moi : Connecter, le réseau du pseudo d’abord', () => {
    const both = profile({
      handle: 'helene@piaille.fr',
      handleNetwork: 'mastodon',
      follow: {
        identityId: IDENTITY,
        nodeId: null,
        targets: [
          { network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, status: 'available' },
          { network: 'mastodon', accountId: '1', handle: 'helene', instance: 'piaille.fr', status: 'available' },
        ],
      },
    })
    expect(searchProfileAction(both, { bluesky: false, mastodon: false })).toEqual({ kind: 'connect', network: 'mastodon' })
  })

  it('suivi en cours, reconnexion demandée', () => {
    expect(searchProfileAction(profile(), linked, { pending: true })).toEqual({ kind: 'pending' })
    expect(searchProfileAction(profile(), linked, { needsReauth: ['bluesky'] })).toEqual({ kind: 'reconnect', network: 'bluesky' })
  })

  it('145, ma propre carte : pas de bouton, ni de place réservée pendant la lecture', () => {
    expect(searchProfileAction(profile({ self: true }), linked)).toEqual({ kind: 'none' })
    expect(searchProfileMayFollow(account({ self: true }))).toBe(false)
    expect(searchProfileMayFollow(account())).toBe(true)
  })

  it('déjà suivi : rien', () => {
    const followed = profile({ relation: 'following', follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'h', instance: null, status: 'followed' }] } })
    expect(searchProfileAction(followed, linked)).toEqual({ kind: 'none' })
  })
})

describe('écran de recherche : suivre une personne morale qui n’est pas membre (209)', () => {
  const KEY = '00000000-0000-4000-8000-0000000000bb'
  const linked = { bluesky: true, mastodon: true }
  const legal = (status: 'available' | 'followed', over: Partial<SearchProfile> = {}) =>
    profile({
      id: 'x:123', identityId: null, level: 'legal',
      follow: { identityId: KEY, nodeId: '123', targets: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'a.fr', instance: null, status }] },
      ...over,
    })

  it('sa clé de suivi donne « Suivre » ; suivie : plus de bouton', () => {
    expect(searchProfileFollowId(legal('available'))).toBe(KEY)
    expect(searchProfileAction(legal('available'), linked)).toEqual({ kind: 'follow', back: false, networks: ['bluesky'] })
    expect(searchProfileAction(legal('followed', { relation: 'following' }), linked)).toEqual({ kind: 'none' })
  })

  it('une identité passe avant la clé ; ni l’une ni l’autre : rien', () => {
    expect(searchProfileFollowId(profile())).toBe(IDENTITY)
    expect(searchProfileFollowId(legal('available', { follow: null }))).toBeNull()
  })

  it('pendant la lecture, la place du bouton n’est gardée que si elle a un Bluesky ou un Mastodon', () => {
    expect(searchProfileMayFollow(account({ id: 'x:1', identityId: null, level: 'legal', networks: ['twitter', 'mastodon'] }))).toBe(true)
    expect(searchProfileMayFollow(account({ id: 'x:1', identityId: null, level: 'legal', networks: ['twitter'] }))).toBe(false)
  })
})

describe('écran de recherche : la carte avant et sans le profil (S8)', () => {
  it('la lecture de la carte : la clé de la ligne, encodée', () => {
    expect(searchProfileUrl(`i:${IDENTITY}`)).toBe(`/api/search/profile?id=i%3A${IDENTITY}`)
    expect(new URL(searchProfileUrl('x:-123'), 'https://x.test').searchParams.get('id')).toBe('x:-123')
  })

  it('tant que le profil n’est pas lu : ce que la ligne sait, aucun compte, pas de « Communs »', () => {
    const shown = searchProfilePlaceholder(account({ relation: 'follows_you', avatarUrl: 'https://a.test/p.png' }))
    expect(shown).toEqual({
      id: `i:${IDENTITY}`, name: '@helene.bsky.social', avatarUrl: 'https://a.test/p.png', community: 7, relation: 'follows_you',
      // Le niveau de la ligne (08/12) : `legal` donne l'étiquette « Organisation » à la carte.
      level: 'graph',
      accounts: [
        { network: 'bluesky', accountId: null, handle: null, instance: null, followedViaGps: false },
        { network: 'twitter', accountId: null, handle: null, instance: null, followedViaGps: false },
      ],
      follow: null, becameFollowableAt: null, commonRelations: null,
    })
  })

  it('personne morale sans pseudo : son nom', () => {
    expect(searchProfilePlaceholder(account({ id: 'x:1', identityId: null, handle: null, name: 'Ambassade', handleNetwork: 'twitter', networks: ['twitter'] })).name).toBe('Ambassade')
  })

  it('la place du bouton n’est réservée que si la carte peut en avoir un', () => {
    expect(searchProfileMayFollow(account())).toBe(true)
    expect(searchProfileMayFollow(account({ identityId: null }))).toBe(false)
    expect(searchProfileMayFollow(account({ level: null }))).toBe(false)
  })
})
