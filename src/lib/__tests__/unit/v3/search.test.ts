import { describe, expect, it } from 'vitest'
import {
  matchCatalog,
  orderByKeys,
  parseSearchQuery,
  searchNorm,
  searchWords,
  toSearchAccount,
  toSearchCommunities,
  toSearchProfile,
  withoutKeys,
  type SearchAccountRow,
} from '@/lib/v3/search'
import type { CommunityCatalog } from '@/lib/v3/communities'
import { searchCatalogBehind, searchCommunityHref } from '@/lib/v3/searchScreen'

const IDENTITY = '00000000-0000-4000-8000-000000000001'

const row = (over: Partial<SearchAccountRow> = {}): SearchAccountRow => ({
  person_key: `i:${IDENTITY}`, identity_id: IDENTITY, name: 'Hélène', avatar_url: null, community: 7, relation: null,
  accounts: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, followedViaGps: false }],
  follow: { identityId: IDENTITY, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, status: 'available' }] },
  handle: 'helene.bsky.social', handle_network: 'bluesky', level: 'graph', common_relations: 4, sort_key: null, handle_avatar_url: null,
  ...over,
})

describe('recherche v3 : la saisie', () => {
  it('absente, vide ou faite d’espaces : le champ vide', () => {
    for (const raw of [undefined, null, '', '   ', '@', ' @ ']) {
      expect(parseSearchQuery(raw)).toEqual({ ok: true, query: null })
    }
  })

  it('bords et `@` initial retirés', () => {
    expect(parseSearchQuery('  @martin ')).toEqual({ ok: true, query: 'martin' })
    expect(parseSearchQuery('martin@piaille.fr')).toEqual({ ok: true, query: 'martin@piaille.fr' })
  })

  it('3 à 64 caractères, comptés après nettoyage', () => {
    expect(parseSearchQuery('ab')).toEqual({ ok: false })
    expect(parseSearchQuery('@ab')).toEqual({ ok: false })
    expect(parseSearchQuery('abc')).toEqual({ ok: true, query: 'abc' })
    expect(parseSearchQuery('é'.repeat(64))).toEqual({ ok: true, query: 'é'.repeat(64) })
    expect(parseSearchQuery('a'.repeat(65))).toEqual({ ok: false })
  })

  it('apostrophes, tirets, guillemets et signes passent : un nom en porte', () => {
    for (const raw of ["o'brien", 'd’alembert', 'jean--pierre', 'xn--caf-dma.example', 'a=b;c', '100%_x', '"quoted"']) {
      expect(parseSearchQuery(raw)).toEqual({ ok: true, query: raw })
    }
  })

  it('un caractère de contrôle est refusé', () => {
    for (const raw of ['mar\u0000tin', 'mar\ntin', 'mar\ttin', 'martin\u007f', 'mar\u0085tin']) {
      expect(parseSearchQuery(raw)).toEqual({ ok: false })
    }
  })
})

describe('recherche v3 : les communautés et les sous-communautés (17/11 : comme /discover)', () => {
  const CATALOG: CommunityCatalog = {
    version: 12,
    communities: [
      { id: 1, name: { fr: 'Climat & science', en: 'Climate & science' }, hue: 1 },
      { id: 6, name: { fr: 'Médias français', en: 'French media' }, hue: 6 },
      { id: 7, name: { fr: 'Recherche', en: 'Research' }, hue: 7 },
      {
        id: 0,
        name: { fr: 'Médias indépendants', en: 'Independent media' },
        description: { fr: 'Médias indépendants et luttes sociales', en: 'Independent media and social struggles' },
        hue: 9,
      },
      { id: 42, name: { fr: 'Pirates', en: 'Pirates' }, hue: null },
    ],
    subCommunities: [
      { key: '1.4', community: 1, name: { fr: 'Océans', en: 'Oceans' } },
      { key: '6.2', community: 6, name: { fr: 'Presse régionale', en: 'Regional press' } },
      // Une sous-communauté d'une communauté hors de la version : jamais rendue.
      { key: '99.1', community: 99, name: { fr: 'Océans perdus', en: 'Lost oceans' } },
    ],
  }
  const ids = (query: string | null) => matchCatalog(query, CATALOG).map((m) => (m.kind === 'sub' ? m.sub : m.community))

  it('sans casse ni accents', () => {
    expect(searchNorm('Médias FRANÇAIS')).toBe('medias francais')
    expect(searchNorm('D’Alembert ‘ʼ′')).toBe("d'alembert '''")
    expect(ids('MEDIAS FRAN')).toEqual([6])
    expect(ids('médias fran')).toEqual([6])
  })

  it('un nom dans l’une ou l’autre langue ; les communautés d’abord, puis les sous-communautés', () => {
    expect(ids('science')).toEqual([1])
    expect(ids('research')).toEqual([7])
    expect(ids('ocean')).toEqual(['1.4'])
    expect(ids('press')).toEqual(['6.2'])
    expect(ids('medias')).toEqual([6, 0])
    expect(ids('regional')).toEqual(['6.2'])
    expect(matchCatalog('e', CATALOG)).toEqual([])
  })

  it('champ vide ou rien qui matche : aucune ; tout numéro du catalogue compte', () => {
    expect(ids(null)).toEqual([])
    expect(ids('zzz')).toEqual([])
    expect(ids('pirate')).toEqual([42])
  })

  it('083 : une communauté se trouve par son nom court OU son nom long', () => {
    expect(ids('luttes sociales')).toEqual([0])
    expect(ids('struggles')).toEqual([0])
    expect(ids('independant')).toEqual([0])
  })

  it('197 — chaque mot, dans n’importe quel ordre ; deux mots dans deux noms de la même communauté', () => {
    // Les deux ordres d'un nom.
    expect(ids('medias francais')).toEqual([6])
    expect(ids('français médias')).toEqual([6])
    expect(ids('MEDIA FRENCH')).toEqual([6])
    // Un mot du nom français, un du nom anglais ; un du nom court, un du nom long.
    expect(ids('francais media')).toEqual([6])
    expect(ids('sociales independants')).toEqual([0])
    // Un mot qui manque : rien.
    expect(ids('medias belges')).toEqual([])
    // Les espaces en trop ne comptent pas.
    expect(ids('  climat    science ')).toEqual([1])
  })

  it('197 — une saisie d’un seul mot : le résultat d’avant ; la saisie entière d’abord, puis l’ordre du catalogue', () => {
    expect(ids('medias')).toEqual([6, 0])
    expect(ids('media independant')).toEqual([0])
    const three: CommunityCatalog = {
      ...CATALOG,
      communities: [
        { id: 3, name: { fr: 'Le climat, la science', en: 'Science and climate' }, hue: 3 },
        { id: 1, name: { fr: 'Climat & science', en: 'Climate & science' }, hue: 1 },
        { id: 2, name: { fr: 'Science du climat', en: 'Climate science' }, hue: 2 },
      ],
      subCommunities: [],
    }
    // Les trois ont « climate » et « science » ; seule 2 contient « climate science » en entier : elle passe devant,
    // les autres gardent l'ordre du catalogue. Aucune ne contient « science climate » : l'ordre du catalogue.
    expect(matchCatalog('climate science', three).map((m) => m.community)).toEqual([2, 3, 1])
    expect(matchCatalog('science climate', three).map((m) => m.community)).toEqual([3, 1, 2])
    expect(matchCatalog('science du climat', three)).toEqual([{ kind: 'community', community: 2 }])
  })

  it('197 — les mots : sur les espaces, 6 au plus, les suivants ignorés ; aucun mot = la saisie entière', () => {
    expect(searchWords('jean  dupont')).toEqual(['jean', 'dupont'])
    expect(searchWords('a b c d e f g h')).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(searchWords('   ')).toEqual(['   '])
    // Le 7ᵉ mot est ignoré : « pirates » trouve 42 même suivi de mots absents au-delà du 6ᵉ.
    expect(ids('pirates pirates pirates pirates pirates pirates zzz')).toEqual([42])
    // Le séparateur des noms ne se cherche jamais.
    expect(ids('climat\u0001science')).toEqual([])
  })

  it('un nom renommé dans /admin : trouvé dans le catalogue que le serveur vient de lire, l’ancien non', () => {
    const renamed: CommunityCatalog = {
      ...CATALOG,
      communities: CATALOG.communities.map((c) => (c.id === 7 ? { ...c, name: { fr: 'Sciences ouvertes', en: 'Open science' } } : c)),
      subCommunities: CATALOG.subCommunities!.map((s) => (s.key === '1.4' ? { ...s, name: { fr: 'Biologie marine', en: 'Marine biology' } } : s)),
    }
    expect(matchCatalog('ouvertes', renamed)).toEqual([{ kind: 'community', community: 7 }])
    expect(matchCatalog('open sci', renamed)).toEqual([{ kind: 'community', community: 7 }])
    expect(matchCatalog('marine', renamed)).toEqual([{ kind: 'sub', community: 1, sub: '1.4' }])
    expect(matchCatalog('recherche', renamed)).toEqual([])
    expect(matchCatalog('océans', renamed)).toEqual([])
  })

  it('la forme : le nom de la réponse, la communauté d’une sous-communauté, la taille ou null', () => {
    expect(matchCatalog('o', CATALOG)).toEqual([])
    expect(matchCatalog('ia', CATALOG, 1)).toHaveLength(1)
    const cards = toSearchCommunities(
      [{ kind: 'community', community: 7 }, { kind: 'sub', community: 1, sub: '1.4' }, { kind: 'community', community: 99 }],
      CATALOG,
      new Map([[7, 1200]]),
      null,
    )
    expect(cards).toEqual([
      { kind: 'community', id: 7, sub: null, parentId: null, size: 1200, name: { fr: 'Recherche', en: 'Research' }, communityName: { fr: 'Recherche', en: 'Research' } },
      { kind: 'sub_community', id: 1, sub: '1.4', parentId: 1, size: null, name: { fr: 'Océans', en: 'Oceans' }, communityName: { fr: 'Climat & science', en: 'Climate & science' } },
    ])
    expect(toSearchCommunities([{ kind: 'sub', community: 6, sub: '6.2' }], CATALOG, null, new Map([['6.2', 340]]))[0].size).toBe(340)
  })

  it('le lien d’une carte : l’onglet Communauté, la fiche (et la sous-communauté), retour à la recherche', () => {
    expect(searchCommunityHref({ id: 7, sub: null })).toBe('/app/communaute?community=7&from=search')
    expect(searchCommunityHref({ id: 1, sub: '1.4' })).toBe('/app/communaute?community=1&sub=1.4&from=search')
  })

  it('l’onglet en retard sur le catalogue de la réponse (un nom renommé, une autre version) : il relit le sien', () => {
    const [card] = toSearchCommunities([{ kind: 'community', community: 7 }], CATALOG, null, null)
    const response = { communities: [card], catalogVersion: 12 }
    expect(searchCatalogBehind(response, { version: 12, name: () => 'Recherche' }, 'fr')).toBe(false)
    expect(searchCatalogBehind(response, { version: 12, name: () => 'Research' }, 'en')).toBe(false)
    expect(searchCatalogBehind(response, { version: 12, name: () => 'Ancien nom' }, 'fr')).toBe(true)
    expect(searchCatalogBehind(response, { version: 12, name: () => null }, 'fr')).toBe(true)
    expect(searchCatalogBehind(response, { version: 11, name: () => 'Recherche' }, 'fr')).toBe(true)
    // Champ vide, catalogue illisible : rien à comparer.
    expect(searchCatalogBehind({ communities: [], catalogVersion: null }, { version: 11, name: () => null }, 'fr')).toBe(false)
  })
})

describe('recherche v3 : une ligne (S8)', () => {
  const BSKY = 'https://cdn.bsky.app/img/avatar/plain/did:plc:a/cid@jpeg'
  const MASTO = 'https://piaille.fr/system/accounts/avatars/1/original/a.png'
  const full = row({
    accounts: [
      { network: 'bluesky', accountId: 'did:plc:a', handle: 'helene.bsky.social', instance: null, followedViaGps: false },
      { network: 'mastodon', accountId: '1', handle: 'helene@piaille.fr', instance: 'piaille.fr', followedViaGps: false },
      { network: 'twitter', accountId: '42', handle: '@helene_x', instance: null, followedViaGps: false },
    ],
    avatar_url: BSKY,
    handle: 'helene@piaille.fr', handle_network: 'mastodon', handle_avatar_url: MASTO,
  })

  it('ce que la ligne affiche, rien de plus : ni comptes, ni cibles de suivi, ni « Communs », ni nom', () => {
    expect(toSearchAccount(full)).toEqual({
      id: `i:${IDENTITY}`, identityId: IDENTITY, handle: 'helene@piaille.fr', handleNetwork: 'mastodon',
      name: null, avatarUrl: MASTO, community: 7, relation: null, level: 'graph',
      networks: ['bluesky', 'mastodon', 'twitter'],
    })
  })

  it('aucun identifiant d’un autre compte ne sort d’une ligne : ni DID, ni id X, ni autre pseudo, ni l’avatar d’un autre réseau', () => {
    const sent = JSON.stringify(toSearchAccount(full))
    for (const leak of ['did:plc:a', 'helene.bsky.social', 'helene_x', '"42"', 'cdn.bsky.app', 'accountId', 'targets', 'Hélène']) {
      expect(sent).not.toContain(leak)
    }
  })

  it('l’avatar est celui du compte affiché ; sans photo pour ce compte : null, jamais celle d’un autre', () => {
    expect(toSearchAccount(row({ avatar_url: BSKY, handle_avatar_url: BSKY })).avatarUrl).toBe(BSKY)
    expect(toSearchAccount(row({ avatar_url: BSKY, handle: 'helene@piaille.fr', handle_network: 'mastodon', handle_avatar_url: null })).avatarUrl).toBeNull()
  })

  it('les icônes : un réseau une fois, dans l’ordre des comptes', () => {
    const twice = row({ accounts: [...full.accounts, { network: 'bluesky', accountId: 'did:plc:b', handle: 'h2.bsky.social', instance: null, followedViaGps: false }] })
    expect(toSearchAccount(twice).networks).toEqual(['bluesky', 'mastodon', 'twitter'])
  })

  it('personne morale sans identité : son nom (une liste publique), pseudo X sans `@`', () => {
    expect(toSearchAccount(row({
      person_key: 'x:123', identity_id: null, name: 'Le Média', handle: '@LeMedia', handle_network: 'twitter', level: 'legal',
      accounts: [{ network: 'twitter', accountId: '123', handle: '@LeMedia', instance: null, followedViaGps: false }],
    }))).toMatchObject({ id: 'x:123', identityId: null, name: 'Le Média', handle: 'LeMedia', handleNetwork: 'twitter', level: 'legal', networks: ['twitter'] })
  })
})

describe('recherche v3 : la carte d’une personne (S8)', () => {
  it('la forme d’une ligne de Relations, plus identité, pseudo, niveau', () => {
    expect(toSearchProfile(row())).toEqual({
      id: `i:${IDENTITY}`, identityId: IDENTITY, name: 'Hélène', avatarUrl: null, community: 7, relation: null,
      accounts: row().accounts, follow: row().follow, becameFollowableAt: null, commonRelations: 4,
      handle: 'helene.bsky.social', handleNetwork: 'bluesky', level: 'graph',
    })
  })

  it('personne morale sans identité : rien à suivre, pas de « Communs », pseudo X sans `@`', () => {
    const account = toSearchProfile(row({
      person_key: 'x:123', identity_id: null, handle: '@LeMedia', handle_network: 'twitter', level: 'legal', common_relations: 9,
      follow: { identityId: null, nodeId: '123', targets: [] },
    }))
    expect(account).toMatchObject({
      id: 'x:123', identityId: null, follow: null, commonRelations: null, handle: 'LeMedia', handleNetwork: 'twitter', level: 'legal',
    })
  })

  it('209 : une personne morale qui n’est pas membre se suit par sa clé, sans devenir une identité', () => {
    const KEY = '00000000-0000-4000-8000-0000000000bb'
    const targets = [{ network: 'mastodon' as const, accountId: null, handle: 'lemedia', instance: 'piaille.fr', status: 'available' as const }]
    const legal = row({
      person_key: 'x:123', identity_id: null, handle_network: 'mastodon', level: 'legal', common_relations: 9,
      follow: { identityId: KEY, nodeId: '123', targets },
    })
    expect(toSearchProfile(legal)).toMatchObject({
      id: 'x:123', identityId: null, commonRelations: null, follow: { identityId: KEY, targets },
    })
    // La ligne ne porte pas la clé : pas de case, pas de suivi en groupe.
    expect(toSearchAccount(legal).identityId).toBeNull()
  })

  it('145, moi : ma ligne le dit, ma carte n’a ni cible de suivi ni « Communs »', () => {
    const mine = row({ self: true, common_relations: 120, follow: { identityId: IDENTITY, nodeId: null, targets: [] } })
    expect(toSearchAccount(mine).self).toBe(true)
    expect(toSearchProfile(mine)).toMatchObject({ identityId: IDENTITY, follow: null, commonRelations: null, self: true })
    expect('self' in toSearchAccount(row())).toBe(false)
    expect('self' in toSearchProfile(row())).toBe(false)
  })

  it('relation de « Lié » non montrable : sans niveau ; pseudo absent : null', () => {
    expect(toSearchAccount(row({ level: null, relation: 'follows_you' }))).toMatchObject({ level: null, relation: 'follows_you' })
    expect(toSearchAccount(row({ handle: null })).handle).toBeNull()
    expect(toSearchAccount(row({ handle: '@' })).handle).toBeNull()
  })
})

describe('recherche v3 : un classement', () => {
  const x = (id: string) => row({ person_key: `x:${id}`, identity_id: null })
  const i = (id: string) => row({ person_key: `i:${id}`, identity_id: id })

  it('la tête de « Populaire » sort de « Pertinent », ordre gardé', () => {
    expect(withoutKeys(['i:a', 'i:b', 'i:c', 'i:d'], ['x:1', 'i:c', 'i:a'])).toEqual(['i:b', 'i:d'])
    expect(withoutKeys(['i:a'], [])).toEqual(['i:a'])
    expect(withoutKeys([], ['i:a'])).toEqual([])
  })

  it('les lignes reviennent dans l’ordre des clés, suivables et comptes X seuls mêlés, coupées à la limite', () => {
    // La base rend les suivables puis les comptes X seuls.
    const rows = [i('a'), i('b'), x('1'), x('2')]
    const keys = ['x:1', 'i:a', 'x:9', 'x:2', 'i:b']
    expect(orderByKeys(rows, keys, 20).map(r => r.person_key)).toEqual(['x:1', 'i:a', 'x:2', 'i:b'])
    expect(orderByKeys(rows, keys, 3).map(r => r.person_key)).toEqual(['x:1', 'i:a', 'x:2'])
  })

  it('une ligne hors du classement est écartée', () => {
    expect(orderByKeys([i('a'), i('z')], ['i:a'], 20).map(r => r.person_key)).toEqual(['i:a'])
    expect(orderByKeys([i('a')], [], 20)).toEqual([])
  })
})
