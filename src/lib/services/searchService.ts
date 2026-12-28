import { ApiError } from '../api-errors'
import logger from '../log_utils'
import { redis } from '../redis'
import { pgSearchRepository, type SearchRankedList } from '../repositories/network/pg-search-repository'
import { pgVideoAuthorRepository } from '../repositories/network/pg-video-author-repository'
import { communityCatalogService } from './communityCatalogService'
import { graphMapService } from './graphMapService'
import type { FeedAuthorPositions } from '../types/feed'
import type { SearchAccount, SearchCommunity, SearchList, SearchProfile, SearchResponse } from '../types/search'
import { encodeSearchCursor } from '../v3/searchCursor'
import { legalProfileTwitterIds, withYoutubeChannels } from '../v3/youtubeChannel'
import { withLinkedinAccount } from '../v3/memberLinkedin'
import { withMemberYoutubeAccount } from '../v3/memberYoutube'
import { linkedinAccountsOf } from './memberLinkedinService'
import { memberYoutubeAccountsOf } from './memberYoutubeService'
import { memberIdentitiesByIdentityOf } from './memberIdentityService'
import { withMemberIdentity } from '../v3/memberIdentity'
import { toSearchAccountsWithNetworks } from './searchRowNetworks'
import { publicAccountBadgesOf } from './publicAccountBadgeService'
import { mergeBadges, type MemberBadge } from '../v3/memberBadge'
import {
  matchCatalog,
  orderByKeys,
  toSearchCommunities,
  toSearchProfile,
  withoutKeys,
} from '../v3/search'

/** 1 h : les tailles ne changent qu'à un recalcul du graphe. Une clé par version (C6). */
const COMMUNITY_SIZES_TTL_SECONDS = 3600
const communitySizesKey = (version: number) => `search:community_sizes:${version}`

/**
 * 5 min (13/10) : changer de chip pendant quelques minutes ne recalcule pas les classements.
 * Une clé pour la tête de « Populaire », la même pour tout le monde ; une par personne pour
 * « Pertinent pour vous ».
 */
const RANKING_TTL_SECONDS = 300
const POPULAR_RANKING_KEY = 'search:ranking:popular'
const relevantRankingKey = (userId: string) => `search:ranking:relevant:${userId}`

const PG_INVALID_PARAMETER_VALUE = '22023'
/** Requête annulée par statement_timeout. */
const PG_QUERY_CANCELED = '57014'

export type SearchQuery = {
  list: SearchList
  /** La saisie déjà validée (`parseSearchQuery`), ou null pour le champ vide. */
  query: string | null
  limit: number
  /**
   * La clé de tri de la dernière ligne déjà reçue (`decodeSearchCursor`), ou null pour la
   * première page. « Tous » à champ vide seulement : la route refuse le reste.
   */
  after: string | null
}

async function communitySizes(): Promise<Map<number, number>> {
  const version = await graphMapService.currentVersion()
  const cached = version ? await redis.get(communitySizesKey(version.id)) : null
  if (cached) {
    try {
      const entries = JSON.parse(cached) as unknown
      if (Array.isArray(entries) && entries.length > 0) return new Map(entries as Array<[number, number]>)
    } catch {
      // Entrée illisible : on relit la base.
    }
  }

  const sizes = await pgSearchRepository.communitySizes()
  if (version && sizes.size > 0) await redis.set(communitySizesKey(version.id), JSON.stringify([...sizes]), COMMUNITY_SIZES_TTL_SECONDS)
  return sizes
}

/** Les tailles des sous-communautés de la version en cours (route des sous-communautés, en cache par version). */
async function subCommunitySizes(): Promise<Map<string, number>> {
  const clusters = await graphMapService.clusters()
  return new Map((clusters?.clusters ?? []).map((cluster) => [cluster.key, cluster.size]))
}

/** Le plafond des cartes de communautés et de sous-communautés d'une réponse (celles d'abord). */
const SEARCH_COMMUNITIES_LIMIT = 12

/**
 * Les communautés et les sous-communautés dont un nom matche (17/11 : branchée comme `/discover`,
 * `matchCatalog`), avec leurs noms et la version du catalogue lu ici. Jamais bloquant : sans les tailles
 * (base ou Redis en échec), elles partent avec `size: null`.
 */
async function communitiesFor(userId: string, query: string | null): Promise<{ communities: SearchCommunity[]; catalogVersion: number | null }> {
  if (!query) return { communities: [], catalogVersion: null }
  // Le catalogue de la version en cours (C6), relu après un renommage dans /admin (la clé est vidée).
  // Illisible : aucune communauté.
  const catalog = await communityCatalogService.current()
  if (!catalog) return { communities: [], catalogVersion: null }
  const matches = matchCatalog(query, catalog, SEARCH_COMMUNITIES_LIMIT)
  if (matches.length === 0) return { communities: [], catalogVersion: catalog.version }
  const [sizes, subSizes] = await Promise.all([
    matches.some((m) => m.kind === 'community') ? communitySizes().catch((error: unknown) => sizesUnavailable(userId, error)) : null,
    matches.some((m) => m.kind === 'sub') ? subCommunitySizes().catch((error: unknown) => sizesUnavailable(userId, error)) : null,
  ])
  return { communities: toSearchCommunities(matches, catalog, sizes, subSizes), catalogVersion: catalog.version }
}

function sizesUnavailable(userId: string, error: unknown): null {
  logger.logWarning('Service', 'searchService.communitiesFor',
    'Community sizes unavailable, communities served without them', userId,
    { reason: error instanceof Error ? error.message : String(error) })
  return null
}

/**
 * Un classement : des clés dans l'ordre, rien d'autre. Lu dans Redis, sinon calculé et gardé
 * 5 minutes (Redis en panne : calculé à chaque fois). Il ne dit pas qui a le droit d'apparaître :
 * la base le revérifie à chaque requête à partir de ces clés.
 */
async function rankingFor(userId: string, list: SearchRankedList): Promise<string[]> {
  const cacheKey = list === 'popular' ? POPULAR_RANKING_KEY : relevantRankingKey(userId)
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      const keys = JSON.parse(cached) as unknown
      if (Array.isArray(keys) && keys.every(key => typeof key === 'string')) return keys
    } catch {
      // Entrée illisible : on relit la base.
    }
  }

  const keys = await pgSearchRepository.searchRanking(userId, list)
  await redis.set(cacheKey, JSON.stringify(keys), RANKING_TTL_SECONDS)
  return keys
}

/**
 * Les clés candidates de « Pertinent pour vous » et de « Populaire » ; null pour les autres listes.
 * La tête de « Populaire » sort de « Pertinent » ICI, à chaque requête, contre la tête du moment :
 * les deux listes sont disjointes quel que soit l'âge de chaque classement.
 */
async function keysFor(userId: string, list: SearchList): Promise<string[] | null> {
  if (list === 'popular') return rankingFor(userId, 'popular')
  if (list !== 'relevant') return null
  const [relevant, head] = await Promise.all([rankingFor(userId, 'relevant'), rankingFor(userId, 'popular')])
  return withoutKeys(relevant, head)
}

/**
 * Sans les comptes d'une communauté masquée (159 ; Fanny, 05/12) que la personne ne suit pas : la
 * recherche ne les fait plus découvrir ; un de ses abonnements (suivi ou lien mutuel) reste. Un compte
 * qui la suit sans qu'elle le suive (`follows_you`) ne sort pas (Fanny, 05/12). Retirés après la base : une page peut être plus courte, le curseur ne bouge
 * pas (il vient de la dernière ligne lue). Moi (`self`, 145) non plus : si je me cherche, je me trouve (28/12). `community` n'est connue qu'aux niveaux `graph` et `legal`.
 * Catalogue illisible : rien n'est retiré.
 */
async function withoutHiddenStrangers(accounts: SearchAccount[]): Promise<SearchAccount[]> {
  const hidden = await communityCatalogService.hidden().catch(() => new Set<number>())
  if (hidden.size === 0) return accounts
  return accounts.filter((a) => a.self === true || a.community === null || !hidden.has(a.community) || a.relation === 'following' || a.relation === 'mutual')
}

/**
 * « Pertinent pour vous » à champ vide : la base relit le droit d'apparaître et les comptes de chaque clé
 * reçue (jusqu'à 500), pour n'en rendre que 3 (la page) ou 20 (« Tout voir »). On ne lui passe que
 * la tête du classement ; si elle rend moins que la limite (des clés devenues non montrables ou déjà
 * suivies), on relit avec le classement entier : la liste est la même qu'avant, en moins cher.
 * Avec une saisie, la saisie filtre les clés : le classement entier, tout de suite.
 */
const RELEVANT_HEAD_PER_ROW = 10
const RELEVANT_HEAD_MIN = 50

async function relevantPage(
  userId: string, list: SearchList, query: string | null, limit: number, keys: string[] | null, after: string | null,
) {
  const head = list === 'relevant' && query === null && keys
    ? keys.slice(0, Math.max(RELEVANT_HEAD_MIN, limit * RELEVANT_HEAD_PER_ROW))
    : null
  if (head && head.length < keys!.length) {
    const page = await pgSearchRepository.searchAccounts(userId, list, query, limit, head, after)
    if (page.rows.length >= limit) return page
  }
  return pgSearchRepository.searchAccounts(userId, list, query, limit, keys, after)
}

/**
 * « Tous » à champ vide se lit par pages (S6) : une ligne de plus que la page dit s'il y a une
 * suite, et le curseur est la clé de tri de la dernière ligne RENDUE. La base choisit la graine
 * du jour et ne rend rien au-delà du rang 100 : la suite s'arrête d'elle-même.
 */
async function accountsFor(
  userId: string,
  { list, query, limit, after }: SearchQuery,
): Promise<{ accounts: SearchAccount[]; followingKnown: boolean; nextCursor: string | null }> {
  try {
    const paged = list === 'all' && query === null
    const keys = await keysFor(userId, list)
    const { rows, followingKnown } = await relevantPage(userId, list, query, paged ? limit + 1 : limit, keys, paged ? after : null)
    if (paged) {
      const page = rows.slice(0, limit)
      const last = page[page.length - 1]
      const nextCursor = rows.length > limit && last?.sort_key ? encodeSearchCursor(last.sort_key) : null
      return { accounts: await withoutHiddenStrangers(await toSearchAccountsWithNetworks(userId, page, 'searchService.search')), followingKnown, nextCursor }
    }
    const ordered = keys ? orderByKeys(rows, keys, limit) : rows
    return { accounts: await withoutHiddenStrangers(await toSearchAccountsWithNetworks(userId, ordered, 'searchService.search')), followingKnown, nextCursor: null }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === PG_INVALID_PARAMETER_VALUE) {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid search request')
    }
    if (code === PG_QUERY_CANCELED) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Search took too long')
    }
    throw error
  }
}

/**
 * La taille d'une communauté du graphe, pour sa fiche (/app/communaute?community=<id>). Jamais
 * bloquant : null si le comptage échoue ou si la communauté n'a aucun nœud.
 */
async function communitySize(community: number): Promise<number | null> {
  try {
    return (await communitySizes()).get(community) ?? null
  } catch (error) {
    logger.logWarning('Service', 'searchService.communitySize', 'Community sizes unavailable', undefined, {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * La chaîne YouTube d'une personne morale, ajoutée à ses comptes (27/10). Jamais bloquant :
 * sans la réponse, la carte part avec ses autres comptes.
 */
async function withChannels(userId: string, card: SearchProfile): Promise<SearchProfile> {
  const twitterIds = legalProfileTwitterIds(card)
  if (twitterIds.length === 0) return card
  try {
    return withYoutubeChannels(card, await pgVideoAuthorRepository.findChannelsByTwitterIds(twitterIds))
  } catch (error) {
    logger.logWarning('Service', 'searchService.profile', 'YouTube channels unavailable, card served without them', userId, {
      error: error instanceof Error ? error.message : String(error),
    })
    return card
  }
}

/**
 * La chaîne YouTube (si elle a des vidéos ; 03/11) et le LinkedIn (28/10 ; 101) d'un membre, ajoutés
 * à ses comptes, dans cet ordre. Jamais bloquant.
 */
async function withLinkedin(userId: string, card: SearchProfile): Promise<SearchProfile> {
  if (!card.identityId) return card
  const [linkedin, youtube] = await Promise.all([
    linkedinAccountsOf(userId, [card.identityId], 'searchService.profile'),
    memberYoutubeAccountsOf(userId, [card.identityId], 'searchService.profile'),
  ])
  return withLinkedinAccount(withMemberYoutubeAccount(card, youtube.get(card.identityId)), linkedin.get(card.identityId))
}

/** L'identité d'un membre (pas « séparément ») : son nom et sa photo sur sa carte (102). Jamais bloquant. */
async function withIdentity(userId: string, card: SearchProfile): Promise<SearchProfile> {
  if (!card.identityId) return card
  const identities = await memberIdentitiesByIdentityOf(userId, [card.identityId], 'searchService.profile')
  return withMemberIdentity(card, identities.get(card.identityId))
}

/**
 * Le badge Certifié / Vérifié d'une personne morale (08/12, par son id X), réuni à celui du membre
 * qu'elle est aussi. Jamais bloquant.
 */
async function withOrganisationBadge(userId: string, card: SearchProfile): Promise<SearchProfile> {
  const twitterIds = legalProfileTwitterIds(card)
  if (twitterIds.length === 0) return card
  const badges = await publicAccountBadgesOf(userId, { twitterIds }, 'searchService.profile')
  const organisation = twitterIds.reduce<MemberBadge | null>((badge, id) => mergeBadges(badge, badges.byTwitterId.get(id)), null)
  return organisation ? { ...card, badge: mergeBadges(card.badge, organisation) } : card
}

/**
 * La carte d'une personne (S8) : ses comptes, ses cibles de suivi, « Communs ». La seule lecture
 * de la recherche qui les rend ; null si la personne n'a pas de carte. Une personne morale : aussi
 * sa chaîne YouTube ; un membre : aussi son LinkedIn.
 */
async function profile(userId: string, key: string): Promise<SearchProfile | null> {
  try {
    const row = await pgSearchRepository.searchAccountCard(userId, key)
    return row ? await withOrganisationBadge(userId, await withIdentity(userId, await withLinkedin(userId, await withChannels(userId, toSearchProfile(row))))) : null
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === PG_INVALID_PARAMETER_VALUE) {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid search profile request')
    }
    if (code === PG_QUERY_CANCELED) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Search profile took too long')
    }
    throw error
  }
}

export const searchService = {
  communitySize,
  profile,
  /**
   * Une réponse de GET /api/search. Le droit d'apparaître est vérifié par la base à chaque appel :
   * le cache ne garde que l'ordre des classements (des clés), jamais une ligne ni un droit.
   */
  async search(userId: string, search: SearchQuery): Promise<SearchResponse> {
    const [{ accounts, followingKnown, nextCursor }, { communities, catalogVersion }] = await Promise.all([
      accountsFor(userId, search),
      communitiesFor(userId, search.query),
    ])
    return { list: search.list, query: search.query ?? '', accounts, communities, catalogVersion, followingKnown, nextCursor }
  },
  /**
   * Desktop DK7 (`positions=1`) : la place sur la carte des comptes de cette page (121 / 126) — c'est
   * le serveur qui choisit les comptes (ceux qu'il vient de servir), jamais le navigateur. Jamais
   * bloquant : 121 absente, base lente (3 s) ou erreur → null, un avertissement, la liste servie.
   */
  async positions(userId: string, accounts: readonly SearchAccount[]): Promise<FeedAuthorPositions | null> {
    try {
      return await graphMapService.searchAccounts(userId, accounts.map((account) => account.id))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.logWarning('Service', 'searchService.positions', `Search positions unavailable: ${message}`, userId)
      return null
    }
  },
}
