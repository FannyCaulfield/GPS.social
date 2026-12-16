import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { pgSearchRepository, type CommunityCandidate } from '@/lib/repositories/network/pg-search-repository'
import { readShared, type SharedCacheOptions } from '@/lib/sharedCache'
import { feedReportService } from '@/lib/services/feedReportService'
import { ApiError } from '@/lib/api-errors'
import { feedService } from '@/lib/services/feedService'
import { getOwnFollowerCommunityStats, getOwnFollowerSubCommunityStats, subCommunityShare } from '@/lib/services/followerCommunityStats'
import { graphMapService } from '@/lib/services/graphMapService'
import { searchService } from '@/lib/services/searchService'
import type { CommunityCardResponse, CommunityCardsResponse, CommunityInfluencer } from '@/lib/types/community'
import { isNetworkPost, type FeedNetworkPost } from '@/lib/types/feed'
import {
  COMMUNITY_CANDIDATES_LIMIT,
  COMMUNITY_CANDIDATES_TTL_SECONDS,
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
import { feedReportUris, isReportedPost, withoutReportedPosts } from '@/lib/v3/feedReport'
import { toSearchAccountsWithNetworks } from '@/lib/services/searchRowNetworks'
import type { SearchAccountRow } from '@/lib/v3/search'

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
/** Le service feed répond en 5 s au plus (FEED_API_TIMEOUT_MS) : le verrou dure plus, l'attente un peu plus. */
const POST_LOCK: SharedCacheOptions = { lockSeconds: 15, waitMs: 6_000 }

/** La liste commune des comptes influents, par version et par communauté (189). */
const candidatesKey = (version: number | null, community: number) => `community:top_candidates:${version ?? 'none'}:${community}`
/** Son calcul est plafonné à 15 s (COMMUNITY_CANDIDATES_TIMEOUT_MS). */
const CANDIDATES_LOCK: SharedCacheOptions = { lockSeconds: 30, waitMs: 16_000 }

/**
 * Le post d'une communauté tel que le cache commun le donne. `fresh` : calculé par cette lecture (les
 * signalements viennent d'être écartés) ; sinon il reste à le revérifier (`checkedTopPosts`).
 * `post` undefined : illisible.
 */
type CachedTopPost = { key: string; post: FeedNetworkPost | null | undefined; fresh: boolean }

async function cachedTopPost(userId: string, version: number | null, community: number, now: number): Promise<CachedTopPost> {
  const key = postKey(version, community)
  let fresh: string | null = null
  const compute = async () => {
    // Les vidéos YouTube (Y3) n'entrent pas : le post de la fiche est celui d'un membre, classé par ♡ + ↻.
    const posts = (await feedService.getFeed(userId, 'community', community)).posts.filter(isNetworkPost)
    const reported = await feedReportService.reportedByAnyoneAmong(feedReportUris(posts))
    const best = mostPopularPost(withoutReportedPosts(posts, reported), now)
    fresh = best ? JSON.stringify(withoutViewerState(best)) : NO_POST
    return fresh
  }
  const raw = await readShared(key, COMMUNITY_POST_TTL_SECONDS, compute, POST_LOCK)
  if (raw === NO_POST) return { key, post: null, fresh: true }
  try {
    return { key, post: JSON.parse(raw) as FeedNetworkPost, fresh: raw === fresh }
  } catch {
    return { key, post: undefined, fresh: false }
  }
}

/**
 * Le post de la fiche : le plus populaire de la communauté sur 48 h, que personne n'a signalé
 * (13/10). Calculé une fois par communauté toutes les 5 minutes, pour tout le monde — pas
 * à chaque fiche ouverte : le feed de la communauté fait jusqu'à 200 posts. Un seul appel au service
 * feed par communauté à l'expiration, quel que soit le nombre de fiches et de listes ouvertes
 * (`readShared`, 14/12 : sans verrou, chaque liste en cours relançait les 16 appels).
 * Le cache ne donne aucun droit durable : un post signalé APRÈS sa mise en cache est revérifié à
 * chaque lecture et recalculé ; un post retiré du service (consentement, suppression) y reste au plus
 * 5 minutes, comme dans les feeds. **Une seule requête de signalements pour tous les posts lus**
 * (charge, 15/12/2026 : la vue Liste en faisait une par communauté, 24 par visite).
 * `userId` : la personne qui fait calculer (le service feed veut une lectrice) ; son état propre
 * (♡, ↻) est retiré avant la mise en cache. Une communauté illisible rend null (son bloc est masqué).
 */
async function checkedTopPosts(userId: string, version: number | null, communities: readonly number[], now: number): Promise<Array<FeedNetworkPost | null>> {
  const reads = await mapWithConcurrency(communities, COMMUNITY_CARDS_CONCURRENCY, (community) =>
    part<CachedTopPost | null>(userId, 'post', null, () => cachedTopPost(userId, version, community, now)),
  )
  const toCheck = reads.flatMap((read) => (read?.post && !read.fresh ? [read.post] : []))
  let reported: ReadonlySet<string> = new Set()
  if (toCheck.length > 0) {
    try {
      reported = await feedReportService.reportedByAnyoneAmong(feedReportUris(toCheck))
    } catch (error) {
      // Signalements illisibles : aucun post gardé n'est montré sans avoir été revérifié.
      logger.logWarning('Service', 'communityService.card.post', 'Community card served without this block', userId, {
        reason: error instanceof Error ? error.message : String(error),
      })
      return reads.map((read) => (read?.fresh ? (read.post ?? null) : null))
    }
  }
  return Promise.all(
    reads.map(async (read, index) => {
      if (!read) return null
      if (read.post !== undefined && (read.fresh || read.post === null || !isReportedPost(read.post, reported))) return read.post
      // Signalé depuis sa mise en cache, ou illisible : recalculé une fois (le nouveau calcul écarte les posts signalés).
      await redis.del(read.key).catch(() => false)
      return part<FeedNetworkPost | null>(userId, 'post', null, async () => {
        const again = await cachedTopPost(userId, version, communities[index], now)
        if (!again.post || again.fresh) return again.post ?? null
        // Gardé par un autre entre-temps : revérifié (cas rare, une requête pour ce post seul).
        const stillReported = await feedReportService.reportedByAnyoneAmong(feedReportUris([again.post]))
        return isReportedPost(again.post, stillReported) ? null : again.post
      })
    }),
  )
}

/**
 * La liste commune des comptes influents d'une communauté (189) : gardée une heure par version et par
 * communauté, pour toute la plateforme ; jamais montrée telle quelle (`influencersOf`).
 */
async function topCandidates(version: number | null, community: number): Promise<CommunityCandidate[]> {
  const key = candidatesKey(version, community)
  const raw = await readShared(
    key,
    COMMUNITY_CANDIDATES_TTL_SECONDS,
    async () => JSON.stringify(await pgSearchRepository.communityTopCandidates(community, COMMUNITY_CANDIDATES_LIMIT)),
    CANDIDATES_LOCK,
  )
  try {
    const value = JSON.parse(raw) as CommunityCandidate[]
    if (Array.isArray(value)) return value
  } catch {
    // Illisible : effacée ci-dessous, recalculée au prochain appel.
  }
  await redis.del(key).catch(() => false)
  throw new Error(`Unreadable community candidates: ${key}`)
}

/**
 * Les comptes influents de communautés, pour une lectrice (14/12) : la liste commune de chacune
 * (une heure), puis UN appel pour ce qui est à elle — droit d'apparaître relu, elle-même retirée, ses
 * suivis, sa relation, les relations en commun (189). Une lecture en échec laisse les communautés
 * concernées sans comptes influents ; `onFail` le dit (rien n'est gardé).
 */
async function influencersOf(
  userId: string,
  version: number | null,
  communities: readonly number[],
  onFail: () => void,
): Promise<Map<number, CommunityInfluencer[]>> {
  const lists = await mapWithConcurrency(communities, COMMUNITY_CARDS_CONCURRENCY, (community) =>
    part<CommunityCandidate[]>(userId, 'candidates', [], () => topCandidates(version, community), onFail),
  )
  const candidates = communities.flatMap((community, index) => lists[index].map((c) => ({ ...c, community })))
  const rows = await part<Array<SearchAccountRow & { followers: number }>>(userId, 'influencers', [], () =>
    pgSearchRepository.communityTopAccountsAmong(userId, candidates, COMMUNITY_INFLUENCERS_LIMIT), onFail)
  // Des lignes de recherche (S8) : ce qu'elles affichent ; les comptes s'ouvrent avec la carte.
  const accounts = rows.length > 0 ? await toSearchAccountsWithNetworks(userId, rows, 'communityService.influencers') : []
  const out = new Map<number, CommunityInfluencer[]>(communities.map((community) => [community, []]))
  rows.forEach((row, index) => {
    if (row.community != null) out.get(row.community)?.push({ ...accounts[index], followers: row.followers })
  })
  return out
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
  const [stats, tops] = await Promise.all([
    part(userId, 'share', null, () => shareOf(userId), fail),
    influencersOf(userId, version, communities, fail),
  ])
  const value: PersonalCards = {
    shares: communities.map((community) => [community, communityShare(stats, community)]),
    influencers: communities.map((community) => [community, tops.get(community) ?? []]),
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
      checkedTopPosts(userId, version, [community], now).then(([post]) => post),
      // Sans la migration 189 : les fonctions n'existent pas, la fiche part sans ce bloc.
      (async () => {
        // D'abord ceux de la vue Liste (`community:cards:<membre>:<version>`, même âge, mêmes règles) : la
        // fiche ouverte depuis la liste ou la carte ne relance pas le calcul (charge, 15/12/2026).
        const listed = version != null ? (await readPersonal(userId, version))?.influencers.find(([id]) => id === community) : undefined
        if (listed && Array.isArray(listed[1])) return listed[1]
        let failed = false
        return cachedInfluencers(
          influencersKey(userId, version, String(community)),
          async () => (await influencersOf(userId, version, [community], () => { failed = true })).get(community) ?? [],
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
   * les comptes influents (189 : la liste commune de chaque communauté, une heure, puis un appel pour
   * ce qui est à moi). Aucun bloc n'est bloquant, comme la fiche. Sans version en cours : 503.
   */
  async cards(userId: string, now = Date.now()): Promise<CommunityCardsResponse> {
    const graph = await graphMapService.communities()
    if (!graph) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    const ids = graph.communities.map((c) => c.id)
    const [mine, posts] = await Promise.all([
      personal(userId, graph.version.id, ids),
      checkedTopPosts(userId, graph.version.id, ids, now),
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
