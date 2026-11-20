import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { pgSearchRepository } from '@/lib/repositories/network/pg-search-repository'
import { feedReportService } from '@/lib/services/feedReportService'
import { ApiError } from '@/lib/api-errors'
import { feedService } from '@/lib/services/feedService'
import { getOwnFollowerCommunityStats, getOwnFollowerSubCommunityStats, subCommunityShare } from '@/lib/services/followerCommunityStats'
import { graphMapService } from '@/lib/services/graphMapService'
import { searchService } from '@/lib/services/searchService'
import type { CommunityCardResponse, CommunityCardsResponse, CommunityInfluencer } from '@/lib/types/community'
import { isNetworkPost, type FeedNetworkPost } from '@/lib/types/feed'
import {
  COMMUNITY_CARDS_CONCURRENCY,
  COMMUNITY_CARDS_TTL_SECONDS,
  COMMUNITY_INFLUENCERS_LIMIT,
  COMMUNITY_POST_TTL_SECONDS,
  communityShare,
  mapWithConcurrency,
  mostPopularPost,
  rankCommunityCards,
  withoutViewerState,
} from '@/lib/v3/communityCard'
import { feedReportUris, withoutReportedPosts } from '@/lib/v3/feedReport'
import { toSearchAccountsWithNetworks } from '@/lib/services/searchRowNetworks'

/**
 * La fiche d'une communauté (GET /api/communities/card). Quatre lectures indépendantes, aucune
 * bloquante : celle qui échoue rend null (ou une liste vide), son bloc est masqué et la fiche
 * s'affiche quand même.
 */
async function part<T>(userId: string, name: string, fallback: T, read: () => Promise<T>, onFail?: () => void): Promise<T> {
  try {
    return await read()
  } catch (error) {
    onFail?.()
    logger.logWarning('Service', `communityService.card.${name}`, 'Community card served without this block', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return fallback
  }
}

/**
 * Par version du graphe ET par numéro (C6) : après un recalcul qui renumérote, une fiche ne montre
 * pas le post d'une autre communauté. Sans version lisible : `none`.
 */
const postKey = (version: number | null, community: number) => `community:top_post:${version ?? 'none'}:${community}`
/** Marque « aucun post » : on ne relit pas le feed à chaque fiche d'une communauté sans post. */
const NO_POST = 'none'

async function reportedByAnyone(post: FeedNetworkPost): Promise<boolean> {
  return (await feedReportService.reportedByAnyoneAmong(feedReportUris([post]))).size > 0
}

/**
 * Le post de la fiche : le plus populaire de la communauté sur 48 h, que personne n'a signalé
 * (13/10). Calculé une fois par communauté toutes les 5 minutes, pour tout le monde — pas
 * à chaque fiche ouverte : le feed de la communauté fait jusqu'à 200 posts.
 * Le cache ne donne aucun droit durable : un post signalé APRÈS sa mise en cache est revérifié à
 * chaque lecture (une petite requête) et recalculé ; un post retiré du service (consentement,
 * suppression) y reste au plus 5 minutes, comme dans les feeds.
 * `userId` : la personne qui fait calculer (le service feed veut une lectrice) ; son état propre
 * (♡, ↻) est retiré avant la mise en cache.
 */
async function topPost(userId: string, version: number | null, community: number, now: number): Promise<FeedNetworkPost | null> {
  const key = postKey(version, community)
  const cached = await redis.get(key).catch(() => null)
  if (cached === NO_POST) return null
  if (cached) {
    try {
      const post = JSON.parse(cached) as FeedNetworkPost
      if (!(await reportedByAnyone(post))) return post
    } catch {
      // Entrée illisible : on relit le feed.
    }
  }

  // Les vidéos YouTube (Y3) n'entrent pas : le post de la fiche est celui d'un membre, classé par ♡ + ↻.
  const posts = (await feedService.getFeed(userId, 'community', community)).posts.filter(isNetworkPost)
  const reported = await feedReportService.reportedByAnyoneAmong(feedReportUris(posts))
  const best = mostPopularPost(withoutReportedPosts(posts, reported), now)
  const post = best ? withoutViewerState(best) : null
  await redis.set(key, post ? JSON.stringify(post) : NO_POST, COMMUNITY_POST_TTL_SECONDS).catch(() => undefined)
  return post
}

async function influencers(userId: string, community: number): Promise<CommunityInfluencer[]> {
  const rows = await pgSearchRepository.communityTopAccounts(userId, community, COMMUNITY_INFLUENCERS_LIMIT)
  // Des lignes de recherche (S8) : ce qu'elles affichent ; les comptes s'ouvrent avec la carte.
  const accounts = await toSearchAccountsWithNetworks(userId, rows, 'communityService.influencers')
  return rows.map((row, index) => ({ ...accounts[index], followers: row.followers }))
}

/** Les comptes influents d'une sous-communauté (084). */
async function subInfluencers(userId: string, sub: string): Promise<CommunityInfluencer[]> {
  const rows = await pgSearchRepository.subCommunityTopAccounts(userId, sub, COMMUNITY_INFLUENCERS_LIMIT)
  const accounts = await toSearchAccountsWithNetworks(userId, rows, 'communityService.subInfluencers')
  return rows.map((row, index) => ({ ...accounts[index], followers: row.followers }))
}

/**
 * Les comptes influents de la fiche, gardés comme ceux de la vue Liste (COMMUNITY_CARDS_TTL_SECONDS, par
 * personne et par version ; 09/11 : huit comptes, la fiche rouverte aussitôt). Une lecture en
 * échec n'est pas gardée ; le cache ne donne aucun droit durable au-delà de ces minutes (comme la liste).
 */
async function cachedInfluencers(key: string, read: () => Promise<CommunityInfluencer[]>, failed: () => boolean): Promise<CommunityInfluencer[]> {
  const cached = await redis.get(key).catch(() => null)
  if (cached) {
    try {
      const value = JSON.parse(cached) as CommunityInfluencer[]
      if (Array.isArray(value)) return value
    } catch {
      // Illisible : relu ci-dessous.
    }
  }
  const value = await read()
  if (!failed()) await redis.set(key, JSON.stringify(value), COMMUNITY_CARDS_TTL_SECONDS).catch(() => undefined)
  return value
}
const influencersKey = (userId: string, version: number | null, target: string) => `community:card:influencers:${userId}:${version ?? 'none'}:${target}`

async function shareOf(userId: string) {
  const { data, error } = await getOwnFollowerCommunityStats(userId)
  if (error) throw error instanceof Error ? error : new Error(String(error))
  return data
}

/**
 * Ce qui est à moi dans la liste : la part de mon réseau et les comptes influents de chaque
 * communauté. Gardé quelques minutes par personne et par version — le post, lui, reste dans son
 * cache commun, revérifié contre les signalements à chaque lecture.
 */
type PersonalCards = { shares: Array<[number, number | null]>; influencers: Array<[number, CommunityInfluencer[]]> }
const cardsKey = (userId: string, version: number) => `community:cards:${userId}:${version}`

async function readPersonal(userId: string, version: number): Promise<PersonalCards | null> {
  const cached = await redis.get(cardsKey(userId, version)).catch(() => null)
  if (!cached) return null
  try {
    const value = JSON.parse(cached) as PersonalCards
    return Array.isArray(value?.shares) && Array.isArray(value?.influencers) ? value : null
  } catch {
    return null
  }
}

async function personal(userId: string, version: number, communities: readonly number[]): Promise<PersonalCards> {
  const cached = await readPersonal(userId, version)
  if (cached) return cached

  // Une lecture en échec n'est pas gardée : la liste suivante réessaie.
  let failed = false
  const fail = () => {
    failed = true
  }
  const [stats, influencerLists] = await Promise.all([
    part(userId, 'share', null, () => shareOf(userId), fail),
    mapWithConcurrency(communities, COMMUNITY_CARDS_CONCURRENCY, (community) =>
      part<CommunityInfluencer[]>(userId, 'influencers', [], () => influencers(userId, community), fail),
    ),
  ])
  const value: PersonalCards = {
    shares: communities.map((community) => [community, communityShare(stats, community)]),
    influencers: communities.map((community, index) => [community, influencerLists[index]]),
  }
  if (!failed) await redis.set(cardsKey(userId, version), JSON.stringify(value), COMMUNITY_CARDS_TTL_SECONDS).catch(() => undefined)
  return value
}

export const communityService = {
  async card(userId: string, community: number, now = Date.now()): Promise<CommunityCardResponse> {
    const version = (await graphMapService.currentVersion())?.id ?? null
    const [size, share, post, top] = await Promise.all([
      searchService.communitySize(community),
      part(userId, 'share', null, async () => communityShare(await shareOf(userId), community)),
      part<FeedNetworkPost | null>(userId, 'post', null, () => topPost(userId, version, community, now)),
      // Sans la migration 067 : la fonction n'existe pas, la fiche part sans ce bloc.
      (async () => {
        let failed = false
        return cachedInfluencers(
          influencersKey(userId, version, String(community)),
          () => part<CommunityInfluencer[]>(userId, 'influencers', [], () => influencers(userId, community), () => { failed = true }),
          () => failed,
        )
      })(),
    ])
    return { community, size, share, post, influencers: top }
  },

  /**
   * La fiche d'une sous-communauté (C5, 19/10 : complète, sans le post — un prochain
   * chantier) : sa taille (la route des sous-communautés, en cache par version), la part de mon
   * réseau et les comptes influents (084). Aucun bloc bloquant, comme la fiche d'une communauté.
   * `size` : celle que la route a vérifiée (la sous-communauté existe dans la version en cours).
   */
  async subCard(userId: string, community: number, sub: string, size: number | null): Promise<CommunityCardResponse> {
    const [share, top] = await Promise.all([
      part(userId, 'subShare', null, async () => subCommunityShare(await getOwnFollowerSubCommunityStats(userId), sub)),
      // Sans la migration 084 : la fonction n'existe pas, la fiche part sans ce bloc.
      (async () => {
        let failed = false
        const version = (await graphMapService.currentVersion())?.id ?? null
        return cachedInfluencers(
          influencersKey(userId, version, sub),
          () => part<CommunityInfluencer[]>(userId, 'subInfluencers', [], () => subInfluencers(userId, sub), () => { failed = true }),
          () => failed,
        )
      })(),
    ])
    return { community, sub, size, share, post: null, influencers: top }
  },

  /**
   * Toutes les cartes de communauté d'un coup, déjà triées (la vue Liste de la carte, C4) : les
   * communautés de la version en cours du graphe (jamais dix en dur), leur taille (la même que la
   * carte), la part de mon réseau (un seul calcul, celui de Relations), le post (cache commun) et
   * les comptes influents (070, une communauté à la fois, COMMUNITY_CARDS_CONCURRENCY en même
   * temps). Aucun bloc n'est bloquant, comme la fiche. Sans version en cours : 503.
   */
  async cards(userId: string, now = Date.now()): Promise<CommunityCardsResponse> {
    const graph = await graphMapService.communities()
    if (!graph) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    const ids = graph.communities.map((c) => c.id)
    const [mine, posts] = await Promise.all([
      personal(userId, graph.version.id, ids),
      mapWithConcurrency(ids, COMMUNITY_CARDS_CONCURRENCY, (community) =>
        part<FeedNetworkPost | null>(userId, 'post', null, () => topPost(userId, graph.version.id, community, now)),
      ),
    ])
    const shares = new Map(mine.shares)
    const tops = new Map(mine.influencers)
    const cards = graph.communities.map((c, index) => ({
      community: c.id,
      size: Number.isFinite(c.size) ? c.size : null,
      share: shares.get(c.id) ?? null,
      post: posts[index],
      influencers: tops.get(c.id) ?? [],
    }))
    return { version: { id: graph.version.id }, cards: rankCommunityCards(cards) }
  },
}
