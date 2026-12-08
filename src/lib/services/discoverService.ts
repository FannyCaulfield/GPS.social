/**
 * « Explorer incognito » (`/discover`, la carte v3 sans compte ; docs/etat/ETAT_discover.md) : ce
 * que les routes publiques rendent. Rien qui dépende d'un membre — ni part de mon réseau, ni post,
 * ni suivi, ni relation.
 *
 * - les comptes influents d'une fiche (142, `network.public_top_accounts`) : 5 minutes dans Redis,
 *   une clé par version et par cible, la même pour tout le monde (comme les noms de la carte : un
 *   retrait de consentement disparaît en 5 minutes au plus, plus le cache HTTP court de la route) ;
 *   jamais bloquant : une lecture en échec (142 absente comprise) vaut `[]`, un avertissement ;
 * - la vue Liste : une carte par communauté de la version en cours, triée par taille (la règle d'un
 *   membre sans réseau, C4), les comptes influents de chacune (4 lectures en même temps) ;
 * - la recherche des personnes morales et leur position : PAS dans Redis, relues à chaque appel ;
 *   délai dépassé → 503, 142 absente → 503 (recherche) / la même réponse qu'une clé inconnue
 *   (position).
 * Le nom et la photo d'un membre sont ceux de son identité (102), comme sur la carte.
 */
import { ApiError } from '@/lib/api-errors'
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { pgDiscoverRepository, PG_INVALID_PARAMETER_VALUE, PG_UNDEFINED_FUNCTION } from '@/lib/repositories/graph/pg-discover-repository'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import { graphMapService, withMemberNames } from '@/lib/services/graphMapService'
import { searchService } from '@/lib/services/searchService'
import type { DiscoverCardResponse, DiscoverCardsResponse, DiscoverInfluencer, DiscoverProfile, DiscoverSearchAccount } from '@/lib/types/discover'
import { DISCOVER_SEARCH_CANDIDATES } from '@/lib/types/discover'
import { rankDiscoverAccounts } from '@/lib/v3/discover'
import type { GraphMapAccountResponse } from '@/lib/types/graphMap'
import { COMMUNITY_CARDS_CONCURRENCY, COMMUNITY_INFLUENCERS_LIMIT, mapWithConcurrency } from '@/lib/v3/communityCard'
import { publicAccountBadgesOf } from '@/lib/services/publicAccountBadgeService'

/** Requête annulée par statement_timeout. */
const PG_QUERY_CANCELED = '57014'

export const DISCOVER_INFLUENCERS_TTL_SECONDS = 300
export const discoverInfluencersKey = (version: number | null, target: string) => `discover:influencers:${version ?? 'none'}:${target}`

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

function parseInfluencers(raw: string | null): DiscoverInfluencer[] | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return Array.isArray(value) ? (value as DiscoverInfluencer[]) : null
  } catch {
    return null
  }
}

/**
 * Le badge Certifié / Vérifié des personnes morales (clé `x:`) d'une liste publique (Fanny, 08/12 : sur
 * /discover aussi, sheet comprise ; des preuves publiques). Pas celui des membres. Jamais bloquant.
 */
async function withOrganisationBadges<T extends { key: string }>(items: T[], caller: string): Promise<(T & { badge?: DiscoverInfluencer['badge'] })[]> {
  const twitterIds = items.flatMap((item) => (item.key.startsWith('x:') ? [item.key.slice(2)] : []))
  if (twitterIds.length === 0) return items
  const badges = await publicAccountBadgesOf('anonymous', { twitterIds }, caller)
  if (badges.byTwitterId.size === 0) return items
  return items.map((item) => {
    const badge = item.key.startsWith('x:') ? badges.byTwitterId.get(item.key.slice(2)) : undefined
    return badge ? { ...item, badge } : item
  })
}

/** Les comptes influents d'une cible, en cache 5 min (badges compris) ; jamais bloquant. */
async function influencers(version: number | null, community: number, sub: string | null): Promise<DiscoverInfluencer[]> {
  const key = discoverInfluencersKey(version, sub ?? String(community))
  const cached = parseInfluencers(await redis.get(key).catch(() => null))
  if (cached) return cached
  let rows: DiscoverInfluencer[]
  try {
    rows = await withOrganisationBadges(await withMemberNames(await pgDiscoverRepository.topAccounts(community, sub, COMMUNITY_INFLUENCERS_LIMIT)), 'discoverService.influencers')
  } catch (error) {
    const reason = codeOf(error) === PG_UNDEFINED_FUNCTION
      ? 'network.public_top_accounts missing (142 not applied)'
      : error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'discoverService.influencers', 'Public influencers unavailable', 'anonymous', { community, sub, reason })
    return []
  }
  await redis.set(key, JSON.stringify(rows), DISCOVER_INFLUENCERS_TTL_SECONDS).catch(() => undefined)
  return rows
}

/** Plus grosse d'abord ; taille inconnue en dernier ; à égalité, le numéro. */
function bySize(a: DiscoverCardResponse, b: DiscoverCardResponse): number {
  return (b.size ?? -1) - (a.size ?? -1) || a.community - b.community
}

export const discoverService = {
  /** La fiche publique d'une communauté. `size` : le comptage de la recherche (Redis 1 h). */
  async card(community: number): Promise<DiscoverCardResponse> {
    const version = (await graphMapService.currentVersion())?.id ?? null
    const [size, top] = await Promise.all([searchService.communitySize(community), influencers(version, community, null)])
    return { community, size, influencers: top }
  },

  /** La fiche publique d'une sous-communauté ; `size` : celle que la route a vérifiée. */
  async subCard(community: number, sub: string, size: number | null): Promise<DiscoverCardResponse> {
    const version = (await graphMapService.currentVersion())?.id ?? null
    return { community, sub, size, influencers: await influencers(version, community, sub) }
  },

  /** La vue Liste publique, triée par taille. Sans version en cours : 503. */
  async cards(): Promise<DiscoverCardsResponse> {
    const graph = await graphMapService.communities()
    if (!graph) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    const tops = await mapWithConcurrency(graph.communities, COMMUNITY_CARDS_CONCURRENCY, (c) => influencers(graph.version.id, c.id, null))
    const cards = graph.communities.map((c, index) => ({
      community: c.id,
      size: Number.isFinite(c.size) ? c.size : null,
      influencers: tops[index],
    }))
    return { version: { id: graph.version.id }, cards: cards.sort(bySize) }
  },

  /**
   * Les comptes trouvés par une saisie déjà validée (3 à 64 caractères) : personnes morales et, depuis
   * 166, membres visibles sur le graphe ; 20 candidats triés par le nom affiché, 4 gardés. 400 si la base
   * la refuse après normalisation ; 503 si le délai est dépassé ou si 142 manque. Jamais un compte d'une
   * communauté masquée (159 ; Fanny, 05/12), retiré des candidats avant le tri.
   */
  async search(query: string): Promise<DiscoverSearchAccount[]> {
    try {
      const [found, hidden] = await Promise.all([pgDiscoverRepository.search(query, DISCOVER_SEARCH_CANDIDATES), hiddenCommunities()])
      const shown = found.filter((account) => !hidden.has(account.community))
      return withOrganisationBadges(rankDiscoverAccounts(await withMemberNames(shown)), 'discoverService.search')
    } catch (error) {
      const code = codeOf(error)
      if (code === PG_INVALID_PARAMETER_VALUE) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Search query refused')
      if (code === PG_QUERY_CANCELED) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Public search took too long')
      if (code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Service', 'discoverService.search', 'network.public_accounts_search missing (142 not applied)', 'anonymous')
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Public search unavailable')
      }
      throw error
    }
  },

  /**
   * La carte de profil sans compte (144) : PAS dans Redis, le consentement relu à chaque appel. Le nom et
   * la photo d'un membre sont ceux de son identité, comme sur la carte. null : tout ce que la carte ne
   * nomme pas, ou une personne d'une communauté masquée (159 ; Fanny, 05/12) — la même réponse. 503
   * au-delà du délai.
   */
  async profile(key: string): Promise<DiscoverProfile | null> {
    let read
    try {
      read = await pgDiscoverRepository.profile(key)
    } catch (error) {
      if (codeOf(error) === PG_QUERY_CANCELED) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Public profile took too long')
      throw error
    }
    if (!read || (await hiddenCommunities()).has(read.community)) return null
    const [profile] = await withOrganisationBadges(await withMemberNames([read]), 'discoverService.profile')
    return profile
  },

  /**
   * La position d'une personne que la carte nomme (16/11 : la carte zoome aussi sur un compte
   * influent d'une fiche, pas seulement sur une organisation trouvée) : `network.map_account` (118), le
   * filtre des noms de la carte — visible sur le graphe ou personne morale, placée dans la version en
   * cours ; sans membre, PAS dans Redis, consentement relu à chaque appel. Une position que les noms
   * publics de la carte donnent déjà pour les 4 000 plus gros degrés. null : tout le reste (la même
   * réponse). 503 au-delà du délai (`graphMapService.account`).
   */
  async account(key: string): Promise<GraphMapAccountResponse | null> {
    return graphMapService.account(key)
  },
}

/** Les communautés masquées (159) ; catalogue illisible : aucune. */
function hiddenCommunities(): Promise<ReadonlySet<number>> {
  return communityCatalogService.hidden().catch(() => new Set<number>())
}
