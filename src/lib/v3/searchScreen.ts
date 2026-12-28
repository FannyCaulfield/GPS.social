/**
 * Recherche v3 — règles pures de l'écran `/app/search` (S5, 13/10/2026). Le contrat de la route est
 * dans src/lib/types/search.ts, ses règles côté serveur dans src/lib/v3/search.ts.
 */
import type { FeedPlatform } from '@/lib/types/feedActions'
import type { ProfileItem } from '@/lib/types/feedAuthor'
import { SEARCH_QUERY_MIN, type SearchAccount, type SearchCommunity, type SearchList, type SearchProfile, type SearchResponse } from '@/lib/types/search'
import type { GraphMapClustersResponse, GraphMapCommunitiesResponse, GraphMapMeResponse } from '@/lib/types/graphMap'
import { V3_APP_COMMUNITY_PATH, V3_COMMUNITY_PARAM, V3_FROM_ONBOARDING_PARAM, V3_FROM_SEARCH_VALUE, V3_SUB_COMMUNITY_PARAM } from './routes'
import { feedProfileAction, type ProfileAction } from './feedAuthor'
import { communityName, type CommunityLookup } from './communities'
import { parseSearchQuery } from './search'

/**
 * Les chips de l'écran (13/10), visibles seulement avec une saisie : « Tous », cochée par
 * défaut, et trois filtres qui restreignent la recherche. À champ vide : « Tous », sans chips.
 */
export const SEARCH_FILTERS = ['relevant', 'popular', 'linked'] as const satisfies readonly SearchList[]
export type SearchFilter = (typeof SEARCH_FILTERS)[number]

/** La liste demandée à la route : le filtre coché quand il y a une saisie, « Tous » sinon. */
export function searchListFor(query: string, filter: SearchFilter | null): SearchList {
  return query !== '' && filter ? filter : 'all'
}

/**
 * Le filtre après un tap sur une chip : « Tous » les retire tous ; un autre filtre remplace le
 * précédent ; retaper sur le filtre coché ramène à « Tous ».
 */
export function selectSearchFilter(current: SearchFilter | null, tapped: SearchList): SearchFilter | null {
  return tapped === 'all' || tapped === current ? null : tapped
}

/**
 * Les communautés ne dépendent que du texte tapé : sous un filtre elles ne seraient ni « liées »,
 * ni « populaires », ni « pertinentes ». On ne les montre que sur « Tous » (13/10).
 */
export function showsSearchCommunities(list: SearchList): boolean {
  return list === 'all'
}

/**
 * La recherche survit à un aller-retour dans l'app (« Voir sur la carte → », puis retour) : dix
 * minutes, en mémoire du navigateur seulement — la saisie, des noms de personnes, n'est écrite
 * dans aucun stockage.
 */
export const SEARCH_MEMORY_TTL_MS = 10 * 60 * 1000
export function isSearchMemoryFresh(savedAt: number, now: number): boolean {
  return now >= savedAt && now - savedAt <= SEARCH_MEMORY_TTL_MS
}

/**
 * La sortie de l'écran date aussi la mémoire (04/12, P8 de la navigation) : « pendant la visite, et dix
 * minutes au-delà » — les dix minutes comptent depuis qu'on a quitté la Recherche, pas depuis la dernière
 * frappe, le dernier filtre ou le dernier défilement (une longue visite d'une fiche la perdait).
 */
export function searchMemoryLeftAt<T extends { savedAt: number }>(memory: T | null, now: number): T | null {
  return memory ? { ...memory, savedAt: now } : null
}
/** Délai entre la dernière frappe et l'appel. */
export const SEARCH_DEBOUNCE_MS = 300
/** Un `@` initial ne compte pas dans les 64 caractères de la saisie. */
export const SEARCH_INPUT_MAX_LENGTH = 65

/**
 * La saisie envoyée au serveur : celle que la route retient (bords et `@` initial retirés). En
 * dessous de trois caractères, ou refusée par la route (caractère de contrôle, trop longue), rien
 * n'est envoyé : chaîne vide, « Tous » reste affiché.
 */
export function effectiveSearchQuery(input: string): string {
  const parsed = parseSearchQuery(input)
  return parsed.ok ? (parsed.query ?? '') : ''
}

/** Une ou deux lettres saisies : l'écran dit qu'il en faut trois. */
export function isSearchInputTooShort(input: string): boolean {
  const length = [...input.trim().replace(/^@+/, '').trim()].length
  return length > 0 && length < SEARCH_QUERY_MIN
}

/**
 * Jamais `=` ni `--` dans un paramètre d'URL hors `q` et `cursor`, que la route exclut des
 * filtres. L'ordre de « Tous » est fixé par le serveur (S6) : l'écran n'envoie plus de graine.
 * `cursor` : le `nextCursor` de la page précédente (« Tous » à champ vide seulement).
 */
export function searchRequestUrl(list: SearchList, query: string, cursor: string | null = null, options: { positions?: boolean; limit?: number } = {}): string {
  const params = new URLSearchParams({ list })
  if (query !== '') params.set('q', query)
  if (cursor) params.set('cursor', cursor)
  // La page du champ vide (07/12) : 3 lignes par section, pas les 20 de la route.
  if (options.limit !== undefined) params.set('limit', String(options.limit))
  // Desktop (DK7) : la place des comptes de la page sur la carte, servie avec elle.
  if (options.positions) params.set('positions', '1')
  return `/api/search?${params.toString()}`
}

/**
 * Une page de plus de « Tous » à champ vide, ajoutée à la liste gardée : les comptes à la suite
 * (une ligne déjà là n'est pas répétée), le curseur de la nouvelle page.
 */
export function appendSearchPage(current: SearchResponse, next: SearchResponse): SearchResponse {
  const known = new Set(current.accounts.map((account) => account.id))
  return {
    ...current,
    accounts: [...current.accounts, ...next.accounts.filter((account) => !known.has(account.id))],
    followingKnown: next.followingKnown,
    nextCursor: next.nextCursor,
    // Desktop (DK7) : les places des deux pages, réunies (une autre version : celles de la dernière).
    ...mergedPositions(current.positions, next.positions),
  }
}

function mergedPositions(current: SearchResponse['positions'], next: SearchResponse['positions']): Pick<SearchResponse, 'positions'> {
  if (next === undefined) return current === undefined ? {} : { positions: current }
  if (!current || !next || current.version !== next.version) return { positions: next ?? current ?? null }
  return { positions: { version: next.version, authors: { ...current.authors, ...next.authors } } }
}

/* ── Le champ vide : la page de découverte (Fanny, 07/12) ──────────────────────────────────────
 *
 * Plus de « Tous » au hasard à champ vide : des sections courtes, empilées. Mobile, de haut en bas :
 * (Mes veilles, plus tard) → Votre communauté → (On en parle en ce moment, sur `semantics`) → À découvrir.
 * « Les plus suivis » prend la place d'une section qui n'a rien à montrer, dans ce cas seulement.
 * Cadrage : docs/notes/cadrages/CADRAGE_recherche_champ_vide_2026-12-07.md (dossier de travail).
 */

/** Les lignes d'« À découvrir » et du repli : 3, demandées telles quelles à la route (`limit=3`). */
export const SEARCH_HOME_ROWS = 3
/** Desktop : les sous-communautés en pastilles avant « + N ». */
export const SEARCH_HOME_SUB_PILLS = 4

/**
 * Ma communauté pour la page, telle que les routes la donnent (avant les noms) : son numéro, ma
 * sous-communauté (`sub` de `map/me`, mon nœud X seulement), sa taille, et la taille de chacune de ses
 * sous-communautés (`map/clusters`). Les noms se posent au rendu, dans la langue de l'écran.
 */
export type SearchHomeCommunityData = {
  community: number
  sub: string | null
  size: number | null
  subs: ReadonlyArray<{ key: string; size: number }>
}

/**
 * Ma communauté, depuis `map/me` et les tailles déjà publiques de la carte. null : pas de communauté —
 * aucun abonnement placé (`position` null), ou une communauté hors du catalogue de l'onglet (la
 * communauté masquée, 159). Les tailles sont facultatives : sans elles, la carte part sans chiffre.
 */
export function searchHomeCommunityData(
  me: Pick<GraphMapMeResponse, 'position' | 'sub'>,
  has: (community: number) => boolean,
  communities: Pick<GraphMapCommunitiesResponse, 'communities'> | null,
  clusters: Pick<GraphMapClustersResponse, 'clusters'> | null,
): SearchHomeCommunityData | null {
  const community = me.position?.community
  if (typeof community !== 'number' || !has(community)) return null
  const sub = me.position?.source === 'node' && typeof me.sub === 'string' && me.sub.startsWith(`${community}.`) ? me.sub : null
  return {
    community,
    sub,
    size: communities?.communities.find((entry) => entry.id === community)?.size ?? null,
    subs: (clusters?.clusters ?? []).filter((cluster) => cluster.community === community).map((cluster) => ({ key: cluster.key, size: cluster.size })),
  }
}

/**
 * Les cartes de « Votre communauté » : la communauté, puis ses sous-communautés NOMMÉES du catalogue de
 * l'onglet — la mienne d'abord si je la connais, les autres de la plus grosse à la plus petite. Les noms
 * sont ceux de l'onglet, dans sa langue (posés en fr et en à l'identique, comme l'aperçu de /admin) ; une
 * sous-communauté sans nom n'a rien à montrer ici.
 */
export function searchHomeCommunities(data: SearchHomeCommunityData, lookup: Pick<CommunityLookup, 'name' | 'subName'>): SearchCommunity[] {
  const label = lookup.name(data.community)
  if (label === null) return []
  const communityNames = { fr: label, en: label }
  const subs = [...data.subs]
    .sort((a, b) => Number(b.key === data.sub) - Number(a.key === data.sub) || b.size - a.size)
    .flatMap((sub): SearchCommunity[] => {
      const name = lookup.subName(sub.key)
      return name ? [{ kind: 'sub_community', id: data.community, sub: sub.key, parentId: data.community, size: sub.size, name: { fr: name, en: name }, communityName: communityNames }] : []
    })
  return [{ kind: 'community', id: data.community, sub: null, parentId: null, size: data.size, name: communityNames, communityName: communityNames }, ...subs]
}

/** Où en est une section : en lecture, rien à montrer, des lignes, ou illisible. */
export type SearchHomeStatus = 'loading' | 'empty' | 'shown' | 'error'

export type SearchHomeSections = {
  community: boolean
  discover: boolean
  /** « Les plus suivis » : seulement quand « Votre communauté » ou « À découvrir » n'a rien à montrer. */
  popular: boolean
}

/**
 * Les sections de la page. « Les plus suivis » remplace une section VIDE — pas de communauté, ou aucun
 * compte à découvrir (aucun suivi connu compris) —, jamais une section en lecture ni en échec (une
 * communauté illisible n'est pas « pas de communauté »).
 */
export function searchHomeSections(state: { community: SearchHomeStatus; discover: SearchHomeStatus }): SearchHomeSections {
  return {
    community: state.community === 'shown',
    discover: state.discover !== 'empty',
    popular: state.community === 'empty' || state.discover === 'empty',
  }
}

export function searchCacheKey(list: SearchList, query: string): string {
  return `${list}\n${query}`
}

/**
 * Mémoire de la visite (13/10) : « Tous » à champ vide, et la liste de chaque filtre pour
 * la saisie en cours. Les listes d'une saisie abandonnée sont oubliées, la mémoire reste à cinq
 * entrées.
 */
export function pruneSearchCache<T>(cache: Map<string, T>, query: string): void {
  for (const key of [...cache.keys()]) {
    const cachedQuery = key.slice(key.indexOf('\n') + 1)
    if (cachedQuery !== '' && cachedQuery !== query) cache.delete(key)
  }
}

/**
 * Le texte principal d'une ligne. Un membre : son nom, celui de son identité (29/10 ; une
 * ligne d'identité n'a de nom que celui-là, posé par `withMemberIdentity`). Sinon le pseudo
 * (`@pseudo`, `@pseudo@instance`), puis le nom (personne morale sans identité).
 */
export function searchAccountLabel(account: Pick<SearchAccount, 'handle' | 'name'> & Partial<Pick<SearchAccount, 'identityId'>>): string | null {
  const name = account.name?.trim()
  if (account.identityId && name) return name
  const handle = account.handle?.trim().replace(/^@+/, '')
  return handle ? `@${handle}` : name || null
}

export type SearchEmptyKind =
  /** Une saisie qui ne trouve aucun compte. */
  | 'no_result'
  /** « Pertinent pour vous » : on ne connaît aucun suivi de la personne. */
  | 'following_unknown'
  /** « Tous » est vide, sans saisie. */
  | 'empty_list'

/** Pourquoi la liste des comptes est vide ; null quand elle ne l'est pas. */
export function searchEmptyKind(response: Pick<SearchResponse, 'list' | 'query' | 'accounts' | 'followingKnown'>): SearchEmptyKind | null {
  if (response.accounts.length > 0) return null
  if (response.list === 'relevant' && !response.followingKnown) return 'following_unknown'
  return response.query !== '' ? 'no_result' : 'empty_list'
}

/** La lecture de la carte d'une ligne (S8) : GET /api/search/profile, par la clé de la ligne. */
export function searchProfileUrl(id: string): string {
  return `/api/search/profile?${new URLSearchParams({ id }).toString()}`
}

/**
 * Ce que la carte montre tant que le profil n'est pas lu, ou s'il ne peut pas l'être : ce que la
 * ligne sait — le pseudo, la photo, la communauté, la relation, les icônes des réseaux. Aucun
 * compte, aucune cible de suivi, pas de « Communs ».
 */
export function searchProfilePlaceholder(account: SearchAccount): ProfileItem {
  return {
    id: account.id,
    name: searchAccountLabel(account),
    avatarUrl: account.avatarUrl,
    // Le badge de la ligne (07/12), le temps que la carte soit lue.
    ...(account.badge ? { badge: account.badge } : {}),
    community: account.community,
    relation: account.relation,
    // L'étiquette « Organisation » (08/12), le temps que la carte soit lue.
    level: account.level,
    accounts: account.networks.map((network) => ({ network, accountId: null, handle: null, instance: null, followedViaGps: false })),
    follow: null,
    becameFollowableAt: null,
    commonRelations: null,
  }
}

/**
 * Ce que le suivi et le retrait reçoivent pour cette carte : l'identité de la personne, ou la clé de suivi d'une
 * personne morale qui n'est pas membre (209). null : rien à suivre.
 */
export function searchProfileFollowId(profile: Pick<SearchProfile, 'identityId' | 'follow'>): string | null {
  return profile.identityId ?? profile.follow?.identityId ?? null
}

/**
 * La carte de cette ligne peut-elle avoir un bouton ? Non pour une personne morale sans identité qui n'a ni
 * Bluesky ni Mastodon, une relation non montrable, ni pour moi (145) : pendant la lecture du profil, on ne
 * réserve pas la place d'un bouton qui ne viendra pas.
 */
export function searchProfileMayFollow(account: Pick<SearchAccount, 'identityId' | 'level' | 'self' | 'networks'>): boolean {
  if (account.level === null || account.self) return false
  return account.identityId !== null || (account.level === 'legal' && account.networks.some((network) => network !== 'twitter'))
}

/**
 * Le bouton de la carte ouverte depuis la recherche : les règles de la carte du feed (F8), sauf
 * - une personne morale sans identité ni clé de suivi (209 : ni Bluesky ni Mastodon) : rien à suivre ;
 * - une relation de « Lié » non montrable (`level` null) : `searchAccount` la refuserait (garde
 *   de 064) — pas de bouton (13/10) ;
 * - moi (`self`, 145) : pas de bouton.
 */
export function searchProfileAction(
  account: Pick<SearchProfile, 'identityId' | 'level' | 'relation' | 'follow' | 'handleNetwork' | 'self'>,
  linked: Record<FeedPlatform, boolean>,
  options: { needsReauth?: readonly FeedPlatform[]; pending?: boolean } = {},
): ProfileAction {
  if (!searchProfileFollowId(account) || account.level === null) return { kind: 'none' }
  return feedProfileAction({ self: account.self === true, relation: account.relation, follow: account.follow }, linked, {
    ...options,
    preferred: account.handleNetwork === 'twitter' ? undefined : account.handleNetwork,
  })
}

/**
 * Où mène la carte d'une communauté ou d'une sous-communauté trouvée (17/11) : l'onglet
 * Communauté, la fiche ouverte, la carte placée sur elle à son échelle ; `&from=search` : fermer la
 * fiche (mobile) ramène à la recherche.
 */
export function searchCommunityHref(community: Pick<SearchCommunity, 'id' | 'sub'>): string {
  const sub = community.sub ? `&${V3_SUB_COMMUNITY_PARAM}=${community.sub}` : ''
  return `${V3_APP_COMMUNITY_PATH}?${V3_COMMUNITY_PARAM}=${community.id}${sub}&${V3_FROM_ONBOARDING_PARAM}=${V3_FROM_SEARCH_VALUE}`
}

/**
 * Le catalogue de l'onglet est-il en retard sur celui de la réponse (17/11 : un nom renommé dans
 * `/admin` ou un graphe qui a basculé, alors que le layout de `/app` n'est relu qu'au rechargement) ? Une
 * autre version, ou un nom qui n'est plus le même dans la langue de l'écran : l'app relit son catalogue.
 * `tab.name` : le nom que l'onglet affiche (null : il ne la connaît pas).
 */
export function searchCatalogBehind(
  response: Pick<SearchResponse, 'communities' | 'catalogVersion'>,
  tab: { version: number | null; name: (community: SearchCommunity) => string | null },
  locale: string,
): boolean {
  if (response.catalogVersion == null) return false
  if (tab.version !== response.catalogVersion) return true
  return response.communities.some((community) => tab.name(community) !== communityName(community.name, locale))
}
