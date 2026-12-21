import logger from '../log_utils'
import { redis } from '../redis'
import { feedApiRepository } from '../repositories/content/feed-api-repository'
import { pgViewerCommunityRepository } from '../repositories/graph/pg-viewer-community-repository'
import { pgVideoAuthorRepository } from '../repositories/network/pg-video-author-repository'
import { communityCatalogService } from './communityCatalogService'
import { graphMapService } from './graphMapService'
import { memberJobsFingerprint, viewerCommunityKey } from './memberPlaceCache'
import type { FeedActionState } from '../types/feedActions'
import type { FeedAuthorPositions, FeedCommunitiesResponse, FeedMode, FeedPost, FeedResponse } from '../types/feed'
import {
  buildFeedMeta,
  feedActionUris,
  feedApiParams,
  publicAccountIdOf,
  videoAuthorUsernames,
  withPublicAccountBadges,
  toFeedPost,
  videoAuthorKey,
  videoAuthorUsername,
  withActionStates,
  withPublicAccountAuthorKeys,
  withVideoAuthorKeys,
  withoutUnbadgedAuthors,
  type FeedRequestKind,
} from '../v3/feed'
import { DEFAULT_CERTIFIER_FILTER, isDefaultCertifierFilter, verifiedTierFor } from '../v3/memberBadge'
import { certifierFilterOf } from './certifierService'
import { feedReportUris, withoutReportedPosts } from '../v3/feedReport'
import { feedActionService } from './feedActionService'
import { pgFeedBookmarksRepository } from '../repositories/network/pg-feed-bookmarks-repository'
import { feedBookmarkUris, withBookmarkStates } from '../v3/feedBookmarks'
import { withAuthorProofs } from './feedAuthorProof'
import { feedReportService } from './feedReportService'
import { postIdentitiesOf } from './memberIdentityService'
import { publicAccountBadgesOf } from './publicAccountBadgeService'
import { withPostIdentities } from '../v3/feedIdentity'
import { replyUris, toFeedReplies, withLikedReplies, withOwnReplies, type FeedRepliesResponse, type OwnReplyAccounts } from '../v3/feedReplies'
import { pgSocialAccountRepository } from '../repositories/auth/pg-social-account-repository'
import { pgAccountRepository } from '../repositories/auth/pg-account-repository'
import type { FeedFilterNetwork, NetworkSelection } from '../v3/networkFilter'

/** 10 min : la communauté d'une personne ne change que si elle lie ou délie un compte. */
const VIEWER_COMMUNITY_TTL_SECONDS = 600
/** Par version du graphe (C6) : après un recalcul, le numéro de ma communauté change. */

/** Jamais bloquant : sans l'état, les posts sont servis avec des boutons vides. */
async function actionStates(userId: string, posts: FeedPost[]): Promise<Record<string, FeedActionState>> {
  const uris = feedActionUris(posts)
  if (uris.length === 0) return {}
  try {
    return await feedActionService.statesFor(userId, uris)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Feed action states unavailable: ${message}`, userId)
    return {}
  }
}

/**
 * Les signets de la personne parmi ces posts (167). Jamais bloquant : sans la réponse (167 pas
 * appliquée, base lente), les posts sont servis avec un bouton signet vide.
 */
async function bookmarkedUris(userId: string, posts: FeedPost[]): Promise<Set<string>> {
  const uris = feedBookmarkUris(posts)
  if (uris.length === 0) return new Set()
  try {
    return new Set(await pgFeedBookmarksRepository.listForUris(userId, uris))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Feed bookmark states unavailable: ${message}`, userId)
    return new Set()
  }
}

/**
 * Les posts que la personne a signalés (F15 C2a), pour les lui cacher. Jamais bloquant : sans la
 * réponse (061 pas appliquée, base lente), le feed est servi entier.
 */
async function reportedUris(userId: string, posts: FeedPost[]): Promise<Set<string>> {
  const uris = feedReportUris(posts)
  if (uris.length === 0) return new Set()
  try {
    return await feedReportService.reportedAmong(userId, uris)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Feed reports unavailable: ${message}`, userId)
    return new Set()
  }
}

/**
 * La carte de la personne morale derrière chaque vidéo (Y3, 27/10) : pseudo X → clé de la
 * carte de la recherche. Jamais bloquant : sans la réponse, les vidéos sont servies sans clé (leur
 * en-tête n'ouvre rien, le tap ouvre toujours la vidéo).
 */
async function videoAuthorKeys(userId: string, posts: FeedPost[]): Promise<Map<string, string>> {
  const usernames = [
    ...new Set(
      posts
        // Une vidéo de membre (022) n'a pas de personne morale : son `handle` est celui de son compte.
        .flatMap(post => (post.platform === 'youtube' && !post.author ? [videoAuthorUsername(post.handle)] : []))
        .filter((u): u is string => u !== null),
    ),
  ]
  if (usernames.length === 0) return new Map()
  try {
    const keys = new Map<string, string>()
    for (const row of await pgVideoAuthorRepository.findByXUsernames(usernames)) {
      const key = videoAuthorKey(row)
      if (key) keys.set(row.username, key)
    }
    return keys
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Video authors unavailable: ${message}`, userId)
    return new Map()
  }
}

/**
 * La carte de la personne morale derrière ses posts Bluesky et Mastodon (13/11 ; le service pose son
 * id, migration 029) : id → clé de la carte de la recherche. Jamais bloquant : sans la réponse, ses
 * posts sont servis sans clé (l'en-tête ouvre la carte d'auteur, vide).
 */
async function publicAccountAuthorKeys(userId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  try {
    const keys = new Map<string, string>()
    for (const row of await pgVideoAuthorRepository.findPublicAccountsByIds(ids)) {
      const key = videoAuthorKey(row)
      if (key) keys.set(row.id, key)
    }
    return keys
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Public account authors unavailable: ${message}`, userId)
    return new Map()
  }
}

/**
 * Desktop DK4 : la place sur la carte des auteurs des posts servis (121). Jamais bloquant : sans la
 * réponse (121 absente, base lente au-delà de 3 s, erreur), le feed est servi avec `positions: null`
 * — la carte n'allume rien.
 */
async function authorPositions(userId: string, posts: FeedPost[]): Promise<FeedAuthorPositions | null> {
  try {
    return await graphMapService.feedAuthors(userId, posts)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'feedService.getFeed', `Feed author positions unavailable: ${message}`, userId)
    return null
  }
}

/**
 * L'état ♡ ↻ et signet de la personne sur des posts lus hors du feed (le dernier post d'une carte
 * de profil, 27/11 : ses boutons sont ceux du feed). Jamais bloquant, comme pour le feed.
 */
/** Les comptes de la personne pour reconnaître ses réponses (27/11). Jamais bloquant. */
async function ownReplyAccounts(userId: string): Promise<OwnReplyAccounts> {
  try {
    // Le DID comme le reste de l'app le lit (♡ ↻, réponses) : `"next-auth".accounts`.
    const [accounts, blueskyAccount] = await Promise.all([
      pgSocialAccountRepository.getSocialAccountsByUserId(userId),
      pgAccountRepository.getProviderAccount('bluesky', userId).catch(() => null),
    ])
    const bluesky = blueskyAccount ?? accounts.find((account) => account.provider === 'bluesky')
    const mastodon = accounts.find((account) => account.provider === 'mastodon')
    const host = mastodon?.instance ? mastodon.instance.replace(/^https?:\/\//i, '').replace(/\/+$/, '') : null
    return {
      blueskyDid: bluesky?.provider_account_id ?? null,
      mastodon: mastodon?.username && host ? { username: mastodon.username, host } : null,
    }
  } catch {
    return { blueskyDid: null, mastodon: null }
  }
}

export async function withViewerStates(userId: string, posts: FeedPost[]): Promise<FeedPost[]> {
  if (posts.length === 0) return posts
  const [states, bookmarks] = await Promise.all([actionStates(userId, posts), bookmarkedUris(userId, posts)])
  return withBookmarkStates(withActionStates(posts, states), bookmarks)
}

export const feedService = {
  /**
   * Ma communauté dans le graphe, ou null sans pont vers lui ou si elle est masquée (159 : Feeds la
   * traite comme « sans communauté », le Global). Cache Redis 10 min par personne (la communauté
   * brute : le masquage se lit à chaque appel).
   */
  async getViewerCommunity(userId: string): Promise<number | null> {
    const [community, hidden] = await Promise.all([this.rawViewerCommunity(userId), communityCatalogService.hidden()])
    return community !== null && hidden.has(community) ? null : community
  },

  /**
   * Ma communauté dans le graphe, masquée comprise, ou null sans place : celle de ma place (185,
   * `network.member_place` : mon compte X lié, sinon mes abonnements). Redis 10 min sous l'empreinte
   * de mes jobs (`memberPlaceCache`) ; empreinte illisible : lue sans cache.
   */
  async rawViewerCommunity(userId: string): Promise<number | null> {
    const [version, fingerprint] = await Promise.all([graphMapService.currentVersion(), memberJobsFingerprint(userId)])
    const key = fingerprint !== null ? viewerCommunityKey(version?.id ?? null, userId, fingerprint) : null
    const cached = key ? await redis.get(key) : null
    if (cached) {
      try {
        const value = (JSON.parse(cached) as { community?: unknown }).community
        if (value === null || Number.isInteger(value)) return value as number | null
      } catch {
        // Entrée illisible : on relit la base.
      }
    }

    const community = await pgViewerCommunityRepository.resolveViewerCommunity(userId)
    if (key) await redis.set(key, JSON.stringify({ community }), VIEWER_COMMUNITY_TTL_SECONDS)
    return community
  },

  /**
   * Les pastilles : les communautés de la version en cours (le catalogue, C6 : `graph.communities`,
   * Redis par version), la mienne d'abord. Aucun numéro codé : la liste suit un recalcul.
   */
  async listCommunities(userId: string): Promise<FeedCommunitiesResponse> {
    const [mine, ids] = await Promise.all([this.getViewerCommunity(userId), this.graphCommunities()])
    const ordered = mine !== null && ids.includes(mine) ? [mine, ...ids.filter(id => id !== mine)] : ids
    return { mine, communities: ordered.map(id => ({ id, mine: id === mine })) }
  },

  /** Les numéros de la version en cours. Catalogue illisible : une erreur (la route rend 500). */
  async graphCommunities(): Promise<number[]> {
    const catalog = await communityCatalogService.current()
    if (!catalog) throw new Error('Community catalog unavailable')
    return catalog.communities.map(c => c.id)
  },

  /**
   * Un feed, prêt pour l'écran. `userId` vient de la session : c'est lui, et lui seul, qui est
   * envoyé au service comme `viewer`.
   * - Personnel : `viewer` + `fallback=1` ; vide → le Global, `meta.fallbackReason` dit pourquoi.
   * - Communauté : l'id demandé, sinon la mienne ; sans communauté → le Global (`no_community`).
   *   Une communauté demandée sans post récent n'est PAS remplacée : liste vide et son état.
   * Les posts que la personne a signalés sont retirés (F15 C2a).
   * Lève `FeedApiError` (repository) : c'est la route qui la traduit.
   */
  async getFeed(userId: string, mode: FeedMode, community?: number, options: { positions?: boolean; verified?: boolean; networks?: NetworkSelection<FeedFilterNetwork> } = {}): Promise<FeedResponse> {
    let request: FeedRequestKind
    if (mode === 'community') {
      // Une communauté masquée (159) demandée par son numéro : comme aucune (la mienne, sinon le Global).
      const asked = community !== undefined && (await communityCatalogService.hidden()).has(community) ? undefined : community
      request = { mode, community: asked ?? (await this.getViewerCommunity(userId)) }
    } else {
      request = { mode }
    }

    // Le feed « vérifiés » (08/12) : filtré par le service, jamais ici (200 posts filtrés en laisseraient trop peu).
    // Les plateformes (17/12) : de même, filtrées par le service (un classement par plateforme).
    // Les certificateurs (21/12) : le classement « tous » pour qui a coché un émetteur non reconnu ; puis, pour
    // qui a changé le défaut, les auteurs que son choix prive de badge retirés ici (withoutUnbadgedAuthors).
    const certifiers = options.verified === true ? await certifierFilterOf(userId, 'feedService.getFeed') : DEFAULT_CERTIFIER_FILTER
    const result = await feedApiRepository.fetchFeed(
      feedApiParams(request, userId, options.verified === true, options.networks ?? null, verifiedTierFor(certifiers)),
    )

    const posts: FeedPost[] = []
    // Le post d'une personne morale (service, 029) : son id, gardé côté serveur (jamais servi).
    const publicAccountByUri = new Map<string, string>()
    for (const raw of result.posts) {
      const post = toFeedPost(raw)
      if (!post) continue
      posts.push(post)
      const publicAccountId = publicAccountIdOf(raw)
      if (publicAccountId) publicAccountByUri.set(post.uri, publicAccountId)
    }
    if (posts.length < result.posts.length) {
      logger.logWarning(
        'Service',
        'feedService.getFeed',
        `${result.posts.length - posts.length} of ${result.posts.length} feed posts dropped (unknown platform, no uri or no date)`,
        userId,
      )
    }

    // Un post signalé par la personne (ou dont le jumeau l'est) lui est caché, à elle seule.
    // L'auteur membre : son nom et sa photo partout les mêmes (identité, 29/10 ; 102).
    // Le badge Certifié / Vérifié d'une personne morale (08/12) : par son id, ou par son pseudo X (vidéos).
    const [states, bookmarks, reported, authors, publicAuthors, identities, publicBadges] = await Promise.all([
      actionStates(userId, posts),
      bookmarkedUris(userId, posts),
      reportedUris(userId, posts),
      videoAuthorKeys(userId, posts),
      publicAccountAuthorKeys(userId, [...new Set(publicAccountByUri.values())]),
      postIdentitiesOf(userId, posts, 'feedService.getFeed'),
      publicAccountBadgesOf(userId, { ids: [...new Set(publicAccountByUri.values())], twitterUsernames: videoAuthorUsernames(posts) }, 'feedService.getFeed'),
    ])
    const shown = withoutReportedPosts(posts, reported)
    // La preuve de chaque auteur servi : sa carte ne s'ouvre qu'avec elle.
    const keyed = withPublicAccountAuthorKeys(withVideoAuthorKeys(withBookmarkStates(withActionStates(shown, states), bookmarks), authors), publicAccountByUri, publicAuthors)
    const served = withoutUnbadgedAuthors(
      withAuthorProofs(userId, withPostIdentities(withPublicAccountBadges(keyed, publicAccountByUri, publicBadges), identities)),
      options.verified === true && !isDefaultCertifierFilter(certifiers),
    )

    const response: FeedResponse = {
      mode,
      posts: served,
      meta: buildFeedMeta(request, result.headers, posts.length),
    }
    // Desktop (DK4) : seulement les auteurs des posts servis à cette personne, après les clés des
    // personnes morales des vidéos ; le mobile ne le demande pas (aucune lecture de plus).
    if (options.positions) response.positions = await authorPositions(userId, served)
    return response
  },

  /**
   * Les réponses d'un post et de son jumeau (26/11) : ce que le service feed garde
   * (`GET /feed/replies`), le texte Mastodon nettoyé, sans les réponses que la personne a
   * signalées (ni leurs réponses). Les signalements illisibles ne bloquent pas : tout est servi.
   */
  async getReplies(userId: string, uris: string[]): Promise<FeedRepliesResponse> {
    const [body, accounts] = await Promise.all([feedApiRepository.fetchReplies(uris, userId), ownReplyAccounts(userId)])
    const first = withOwnReplies(toFeedReplies(body), accounts)
    if (first.replies.length === 0) return first
    let reported = new Set<string>()
    try {
      reported = await feedReportService.reportedAmong(userId, first.replies.map((r) => r.uri))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.logWarning('Service', 'feedService.getReplies', `Reported replies unavailable: ${message}`, userId)
    }
    const replies = reported.size ? withOwnReplies(toFeedReplies(body, reported), accounts) : first
    // Les ♡ posés depuis l'app sur ces réponses (comme sur un post). Jamais bloquant.
    try {
      const states = (await feedActionService.statesFor(userId, replyUris(replies))) ?? {}
      const liked = new Set(Object.entries(states).filter(([, state]) => state.liked).map(([uri]) => uri))
      return withLikedReplies(replies, liked)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.logWarning('Service', 'feedService.getReplies', `Reply like states unavailable: ${message}`, userId)
      return replies
    }
  },
}
