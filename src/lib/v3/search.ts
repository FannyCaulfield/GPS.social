/**
 * Recherche v3 — règles pures de GET /api/search (S3, S4, S6) : la saisie, les communautés et sous-communautés
 * dont le libellé matche, la mise en forme d'une ligne, et l'ordre d'un classement. Aucun accès à
 * la base ici.
 */
import type { MyNetworkAccount, MyNetworkFollow, MyNetworkNetwork, MyNetworkRelation } from '../types/myNetwork'
import {
  SEARCH_QUERY_MAX,
  SEARCH_QUERY_MIN,
  SEARCH_WORDS_MAX,
  type SearchAccount,
  type SearchCommunity,
  type SearchProfile,
  type SearchHandleNetwork,
  type SearchLevel,
} from '../types/search'
import type { CommunityCatalog } from './communities'

/** Une ligne de network.search_accounts (migration 064). */
export type SearchAccountRow = {
  person_key: string
  identity_id: string | null
  name: string | null
  avatar_url: string | null
  community: number | null
  relation: MyNetworkRelation | null
  accounts: MyNetworkAccount[]
  /**
   * `identityId` d'une personne morale sans identité : sa clé de suivi (209, la carte seulement), null si
   * elle n'a ni Bluesky ni Mastodon ; `identity_id` reste null.
   */
  follow: (Omit<MyNetworkFollow, 'identityId'> & { identityId: string | null }) | null
  handle: string | null
  handle_network: SearchHandleNetwork
  level: SearchLevel | null
  common_relations: number | null
  /** La clé de tri de la ligne (068) : « Tous » à champ vide seulement, null ailleurs. */
  sort_key: string | null
  /** L'avatar du compte dont `handle` est le pseudo (069). */
  handle_avatar_url: string | null
  /**
   * C'est moi (145 : `follow.self` de la base) — dans « Tous » avec une saisie et dans ma carte,
   * si je suis montrable. Rien à suivre, pas de « Communs ».
   */
  self?: boolean
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

export type ParsedSearchQuery = { ok: true; query: string | null } | { ok: false }

/**
 * La saisie telle que la base la reçoit : bords et `@` initial retirés (ce que fait aussi
 * network.search_accounts). Vide → null (la liste de la chip). Refusée : 1 ou 2 caractères, plus
 * de 64, un caractère de contrôle. Tout le reste passe, apostrophes et tirets compris : la saisie
 * est un paramètre lié, cherchée mot à mot par la base (197 : chaque mot, dans n'importe quel ordre ;
 * `%` et `_` n'y ont aucun sens particulier).
 */
export function parseSearchQuery(raw: string | null | undefined): ParsedSearchQuery {
  if (raw == null) return { ok: true, query: null }
  if (CONTROL_CHARACTERS.test(raw)) return { ok: false }
  const query = raw.trim().replace(/^@+/, '').trim()
  if (query === '') return { ok: true, query: null }
  const length = [...query].length
  if (length < SEARCH_QUERY_MIN || length > SEARCH_QUERY_MAX) return { ok: false }
  return { ok: true, query }
}

/**
 * Minuscules, sans accents, apostrophes courbes ramenées à l'apostrophe droite : l'équivalent
 * côté app de network.search_norm, pour les libellés.
 */
export function searchNorm(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019\u2018\u02bc\u2032]/g, "'").toLowerCase()
}

/**
 * Un résultat du catalogue : une communauté, ou une sous-communauté (sa clé `C.k` et sa communauté).
 */
export type CatalogMatch =
  | { kind: 'community'; community: number }
  | { kind: 'sub'; community: number; sub: string }

/**
 * 197 (Fanny, 17/12) : la saisie normalisée coupée en mots sur les espaces, `SEARCH_WORDS_MAX` au plus
 * (les suivants ignorés) — la même règle que la base (`network.search_accounts_page`,
 * `network.public_accounts_search`). Aucun mot (que des espaces) : la saisie entière.
 */
export function searchWords(needle: string): string[] {
  const words = needle.split(/\s+/).filter(Boolean).slice(0, SEARCH_WORDS_MAX)
  return words.length > 0 ? words : [needle]
}

/** Le séparateur des noms d'une même communauté (comme `chr(1)` en base) : un mot ne le traverse pas. */
const LABEL_SEPARATOR = '\u0001'

/**
 * Les communautés et les sous-communautés dont les noms contiennent **chaque mot** de la saisie, dans
 * n'importe quel ordre (197, Fanny, 17/12 : « indépendants médias » comme « médias indépendants ») ;
 * deux mots peuvent tomber dans deux noms de la même communauté (français ou anglais, noms longs
 * compris : 083, « luttes sociales » trouve « Médias indépendants »), dans le catalogue de la version en
 * cours. La même règle pour `/discover` (l'écran, sur le catalogue déjà chargé) et pour la recherche de
 * l'app (le serveur, sur le catalogue qu'il vient de lire : un nom renommé dans `/admin` est trouvé tout
 * de suite). La route ne connaît pas la langue de l'écran : « science » trouve « Climat & science » comme
 * « Climate & science ». Dès 2 caractères ; les communautés d'abord, puis les sous-communautés ; dans
 * chacune, un nom qui contient la saisie entière d'abord (197), puis l'ordre du catalogue (numéro, clé) ;
 * `limit` au plus. Une saisie d'un seul mot : le résultat d'avant.
 */
export function matchCatalog(raw: string | null, catalog: CommunityCatalog | null, limit = 8): CatalogMatch[] {
  const query = (raw ?? '').trim()
  if (!catalog || [...query].length < 2) return []
  const needle = searchNorm(query)
  // La garde du séparateur (comme 191 en base) : une saisie qui le contient ne trouve rien.
  if (needle.includes(LABEL_SEPARATOR)) return []
  const words = searchWords(needle)
  // 0 : pas trouvée ; 1 : chaque mot ; 2 : un nom contient aussi la saisie entière.
  const score = (...labels: (string | null | undefined)[]) => {
    const normed = labels.filter((label): label is string => !!label).map(searchNorm)
    const text = normed.join(LABEL_SEPARATOR)
    if (!words.every((word) => text.includes(word))) return 0
    return normed.some((label) => label.includes(needle)) ? 2 : 1
  }
  // Le tri de Array est stable : à score égal, l'ordre du catalogue.
  const found = (items: { score: number; match: CatalogMatch }[]) =>
    items.filter((item) => item.score > 0).sort((a, b) => b.score - a.score).map((item) => item.match)
  const communities = found(catalog.communities.map((c) => ({
    score: score(c.name.fr, c.name.en, c.description?.fr, c.description?.en),
    match: { kind: 'community', community: c.id },
  })))
  const known = new Set(catalog.communities.map((c) => c.id))
  const subs = found((catalog.subCommunities ?? []).filter((s) => known.has(s.community)).map((s) => ({
    score: score(s.name.fr, s.name.en),
    match: { kind: 'sub', community: s.community, sub: s.key },
  })))
  return [...communities, ...subs].slice(0, limit)
}

/**
 * Les cartes de la recherche de l'app (17/11 : les sous-communautés aussi, comme `/discover`) :
 * les noms viennent du catalogue lu par le serveur pour CETTE réponse — l'écran les affiche tels quels,
 * même si l'onglet garde un catalogue plus ancien. Les tailles : celles des communautés
 * (`graph.graph_current`) et des sous-communautés (route des sous-communautés), null si illisibles.
 */
export function toSearchCommunities(
  matches: readonly CatalogMatch[],
  catalog: CommunityCatalog,
  sizes: ReadonlyMap<number, number> | null,
  subSizes: ReadonlyMap<string, number> | null,
): SearchCommunity[] {
  const byId = new Map(catalog.communities.map((c) => [c.id, c]))
  const subs = new Map((catalog.subCommunities ?? []).map((s) => [s.key, s]))
  const out: SearchCommunity[] = []
  for (const match of matches) {
    const community = byId.get(match.community)
    if (!community) continue
    const communityName = { fr: community.name.fr, en: community.name.en }
    if (match.kind === 'community') {
      out.push({ kind: 'community', id: community.id, sub: null, parentId: null, size: sizes?.get(community.id) ?? null, name: communityName, communityName })
      continue
    }
    const sub = subs.get(match.sub)
    if (!sub) continue
    out.push({
      kind: 'sub_community',
      id: community.id,
      sub: sub.key,
      parentId: community.id,
      size: subSizes?.get(sub.key) ?? null,
      name: { fr: sub.name.fr, en: sub.name.en },
      communityName,
    })
  }
  return out
}

/** Les clés d'un classement (`i:<identité>`, `x:<id X>`) sans celles de `head`, ordre gardé. */
export function withoutKeys(keys: readonly string[], head: readonly string[]): string[] {
  const excluded = new Set(head)
  return keys.filter(key => !excluded.has(key))
}

/**
 * Les lignes d'un classement, dans l'ordre de ses clés, coupées à `limit`. Pour « Populaire » la
 * base rend les suivables puis les personnes morales sans identité, jusqu'à `limit` de chaque
 * sorte : c'est ici qu'elles se mêlent. Une ligne dont la clé n'est pas dans le classement est
 * écartée.
 */
export function orderByKeys(rows: readonly SearchAccountRow[], keys: readonly string[], limit: number): SearchAccountRow[] {
  const rank = new Map(keys.map((key, index) => [key, index]))
  return rows
    .filter(row => rank.has(row.person_key))
    .sort((a, b) => rank.get(a.person_key)! - rank.get(b.person_key)!)
    .slice(0, limit)
}

/** Le pseudo tel que le contrat le rend : sans `@`. */
function cleanHandle(handle: string | null): string | null {
  return handle ? handle.replace(/^@+/, '') || null : null
}

/**
 * Une ligne de liste (S8) : ce qu'elle affiche. La base rend la ligne complète ; c'est ICI que
 * les comptes, les cibles de suivi et « Communs » s'arrêtent. Ne rien y ajouter qui désigne un
 * compte autre que celui du pseudo affiché (un avatar, un identifiant, un nom d'un autre réseau).
 */
export function toSearchAccount(row: SearchAccountRow): SearchAccount {
  return {
    id: row.person_key,
    identityId: row.identity_id,
    handle: cleanHandle(row.handle),
    handleNetwork: row.handle_network,
    name: row.identity_id ? null : row.name,
    avatarUrl: row.handle_avatar_url,
    community: row.community,
    relation: row.relation,
    level: row.level,
    networks: [...new Set(row.accounts.map(account => account.network))],
    ...(row.self ? { self: true as const } : {}),
  }
}

/** Des réseaux de plus sur une ligne (ses icônes), sans doublon ; le réseau seul, rien du compte. */
export function withRowNetworks(account: SearchAccount, networks: readonly MyNetworkNetwork[]): SearchAccount {
  if (networks.length === 0) return account
  return { ...account, networks: [...new Set([...account.networks, ...networks])] }
}

/** La carte d'une personne (GET /api/search/profile) : la ligne complète. */
export function toSearchProfile(row: SearchAccountRow): SearchProfile {
  const identityId = row.identity_id
  // Une personne morale sans identité se suit par sa clé de suivi (209).
  const followId = identityId ?? row.follow?.identityId ?? null
  return {
    id: row.person_key,
    identityId,
    name: row.name,
    avatarUrl: row.avatar_url,
    community: row.community,
    relation: row.relation,
    accounts: row.accounts,
    // Ni identité ni clé de suivi, ou moi (145) : rien à suivre, la carte n'a pas de bouton.
    follow: followId && row.follow && !row.self ? { ...row.follow, identityId: followId } : null,
    becameFollowableAt: null,
    commonRelations: identityId && !row.self ? row.common_relations : null,
    handle: cleanHandle(row.handle),
    handleNetwork: row.handle_network,
    level: row.level,
    ...(row.self ? { self: true as const } : {}),
  }
}
