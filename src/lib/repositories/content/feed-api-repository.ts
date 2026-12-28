/**
 * Client HTTP, en lecture seule, du service feed (ISCPIF) : `GET ${FEED_API_URL}/feed`,
 * `Authorization: Bearer <FEED_READ_SECRET>` (secret de LECTURE, distinct de FEED_INGEST_SECRET).
 * Contrat : NOTE_feeds_F4_2026-10-06.md. Repris de `feature/content-algo-lab`, sans `sub_community`.
 *
 * - Serveur seulement. Sans URL ou sans secret : aucun appel, erreur `not_configured`.
 * - Le secret n'est jamais journalisé : seuls un statut HTTP ou le nom d'une erreur le sont.
 * - `viewer` ne doit JAMAIS venir du navigateur : l'appelant le fixe à l'id de la session.
 * - `viewer` part dans l'en-tête de requête `X-Feed-Viewer-Id`, jamais dans l'URL (F15 C1 : une URL
 *   finit dans un journal d'accès). `X-Feed-Viewer`, lui, est un en-tête de RÉPONSE.
 */
import logger from '@/lib/log_utils'
import { outcomeOfError, recordFeedCall } from '@/lib/feedCallStats'
import { networksApplied, type FeedApiHeaders } from '@/lib/v3/feed'
import type { FeedFilterNetwork } from '@/lib/v3/networkFilter'

/** Le Personnel le plus lourd répond en 250 ms (relevé du 06/10) : au-delà de 5 s, c'est une panne. */
export const FEED_API_TIMEOUT_MS = 5_000

/** En-tête de requête qui porte l'id de la lectrice (feed Personnel). */
export const FEED_VIEWER_ID_HEADER = 'X-Feed-Viewer-Id'

export type FeedApiErrorKind =
  /** FEED_API_URL ou FEED_READ_SECRET absent. */
  | 'not_configured'
  /** 401 / 403 : le Bearer est refusé. */
  | 'unauthorized'
  /** Délai dépassé, coupure, 5xx (dont 503 `feed_unavailable`), 429, corps illisible. */
  | 'unavailable'
  /** Autre 4xx : le service refuse notre appel (422…), réessayer n'y changerait rien. */
  | 'rejected'
  /**
   * Le feed « vérifiés » demandé, et la réponse ne dit pas l'avoir filtré (`X-Feed-Verified` absent :
   * un service d'avant la migration 039, qui ignore le paramètre). Jamais un feed non filtré à la place.
   */
  | 'filter_unsupported'

export class FeedApiError extends Error {
  constructor(
    public readonly kind: FeedApiErrorKind,
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message)
    this.name = 'FeedApiError'
  }
}

export interface FetchFeedParams {
  limit: number
  /** `"next-auth".users.id` de la personne CONNECTÉE (feed Personnel). */
  viewer?: string
  community?: number
  /** Personnel vide : servir le Global plutôt qu'une liste vide. */
  fallback?: boolean
  /** Le feed « vérifiés » (08/12) : seulement les auteurs Certifiés ou Vérifiés (`verified=1`). */
  verified?: boolean
  /**
   * Avec `verified` (les certificateurs, 21/12) : `all` = le classement « tous » (`verified_tier=all`,
   * certifiés par n'importe quel émetteur), pour une lectrice qui a coché un émetteur non reconnu.
   */
  verifiedTier?: 'trusted' | 'all'
  /** Filtrer par plateforme (17/12) : les plateformes gardées (`networks=bluesky,mastodon`) ; absent = toutes. */
  /** Filtrer par plateforme (17/12) : les plateformes gardées (`networks=bluesky,mastodon`) ; absent = toutes. */
  networks?: FeedFilterNetwork[]
}

export interface FeedApiResult {
  /** Les posts tels que le service les rend (forme vérifiée par `toFeedPost`). */
  posts: unknown[]
  headers: FeedApiHeaders
}

function readConfig(): { baseUrl: string; secret: string } {
  const baseUrl = (process.env.FEED_API_URL || '').trim().replace(/\/+$/, '')
  const secret = (process.env.FEED_READ_SECRET || '').trim()
  if (!baseUrl || !secret) {
    throw new FeedApiError(
      'not_configured',
      `Feed read disabled: ${!baseUrl ? 'FEED_API_URL' : 'FEED_READ_SECRET'} is not set`,
    )
  }
  return { baseUrl, secret }
}

function kindOfStatus(status: number): FeedApiErrorKind {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status >= 500 || status === 429 || status === 408) return 'unavailable'
  return 'rejected'
}

export const feedApiRepository = {
  async fetchFeed(params: FetchFeedParams): Promise<FeedApiResult> {
    const { baseUrl, secret } = readConfig()

    const url = new URL(`${baseUrl}/feed`)
    url.searchParams.set('limit', String(params.limit))
    if (typeof params.community === 'number') url.searchParams.set('community', String(params.community))
    if (params.fallback) url.searchParams.set('fallback', '1')
    if (params.verified) url.searchParams.set('verified', '1')
    if (params.verified && params.verifiedTier === 'all') url.searchParams.set('verified_tier', 'all')
    const networks = params.networks && params.networks.length > 0 ? params.networks : null
    if (networks) url.searchParams.set('networks', networks.join(','))

    const context = { hasViewer: Boolean(params.viewer), community: params.community ?? null, verified: Boolean(params.verified), networks: networks?.join(',') ?? null }
    const headers: Record<string, string> = { Authorization: `Bearer ${secret}`, Accept: 'application/json' }
    if (params.viewer) headers[FEED_VIEWER_ID_HEADER] = params.viewer

    let response: Response
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(FEED_API_TIMEOUT_MS),
      })
    } catch (error) {
      // Le nom seulement (TimeoutError, TypeError…) : jamais l'erreur entière, ni l'URL ni l'en-tête.
      const name = error instanceof Error ? error.name : 'unknown'
      recordFeedCall('feed', outcomeOfError(error))
      logger.logWarning('FeedApi', 'fetchFeed', `Feed service unreachable (${name})`, 'system', context)
      throw new FeedApiError('unavailable', `Feed service unreachable (${name})`)
    }
    recordFeedCall('feed', response.ok || response.status === 404 ? 'ok' : 'http_error')

    if (!response.ok) {
      const kind = kindOfStatus(response.status)
      const message = `Feed service responded with status ${response.status}`
      if (kind === 'unavailable') {
        logger.logWarning('FeedApi', 'fetchFeed', message, 'system', context)
      } else {
        logger.logError(
          'FeedApi',
          'fetchFeed',
          kind === 'unauthorized' ? `${message}: FEED_READ_SECRET refused by the service` : message,
          'system',
          context,
        )
      }
      throw new FeedApiError(kind, message, response.status)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!Array.isArray(body)) {
      logger.logWarning('FeedApi', 'fetchFeed', 'Feed service body is not a JSON array', 'system', context)
      throw new FeedApiError('unavailable', 'Feed service body is not a JSON array', response.status)
    }
    const verified = response.headers.get('x-feed-verified')
    if (params.verified && verified !== '1' && verified !== 'all') {
      // Un service qui ne connaît pas le paramètre l'ignore : ce serait le feed entier sous l'interrupteur.
      logger.logWarning('FeedApi', 'fetchFeed', 'Feed service did not apply the verified filter (X-Feed-Verified missing)', 'system', context)
      throw new FeedApiError('filter_unsupported', 'Feed service did not apply the verified filter', response.status)
    }
    if (params.verified && params.verifiedTier === 'all' && verified !== 'all') {
      // Un service d'avant la migration 042 ignore `verified_tier` et sert les « reconnus » (21/12) : on les
      // sert (filtrés ensuite par le choix de la lectrice), sans les auteurs des autres émetteurs.
      logger.logWarning('FeedApi', 'fetchFeed', 'Feed service served the trusted verified ranking (verified_tier ignored)', 'system', context)
    }
    const networksHeader = response.headers.get('x-feed-networks')
    if (!networksApplied(networks, networksHeader)) {
      // De même pour les plateformes (17/12) : jamais le feed entier sous le filtre.
      logger.logWarning('FeedApi', 'fetchFeed', 'Feed service did not apply the networks filter (X-Feed-Networks missing or different)', 'system', context)
      throw new FeedApiError('filter_unsupported', 'Feed service did not apply the networks filter', response.status)
    }

    return {
      posts: body,
      headers: {
        viewer: response.headers.get('x-feed-viewer'),
        fallback: response.headers.get('x-feed-fallback'),
        community: response.headers.get('x-feed-community'),
        computedAt: response.headers.get('x-feed-computed-at'),
        windowPosts: response.headers.get('x-feed-window-posts'),
        source: response.headers.get('x-feed-source'),
        ...(verified !== null ? { verified } : {}),
        ...(networksHeader !== null ? { networks: networksHeader } : {}),
      },
    }
  },

  /**
   * Les réponses gardées d'un post et de son jumeau : `GET /feed/replies?uri=…[&uri=…]` → `{ threads,
   * replies }` (service, migration 033). `viewer` (la personne de la session, jamais le navigateur)
   * part dans l'en-tête `X-Feed-Viewer-Id` : le service marque ses propres réponses. Un service qui
   * ne connaît pas encore cette route (404) n'est pas une panne : rien de gardé.
   */
  async fetchReplies(uris: string[], viewer: string): Promise<unknown> {
    const { baseUrl, secret } = readConfig()

    // `live=1` (27/11) : le service relit le fil au réseau sur le moment (2,5 s au plus, puis ce
    // qu'il garde), avec ses règles. Un service d'avant refuse ce paramètre (422) : relu sans lui.
    const call = (live: boolean) => {
      const url = new URL(`${baseUrl}/feed/replies`)
      for (const uri of uris) url.searchParams.append('uri', uri)
      if (live) url.searchParams.set('live', '1')
      return fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json', [FEED_VIEWER_ID_HEADER]: viewer },
        cache: 'no-store',
        signal: AbortSignal.timeout(FEED_API_TIMEOUT_MS),
      })
    }

    let response: Response
    try {
      response = await call(true)
      if (response.status === 422) {
        logger.logWarning('FeedApi', 'fetchReplies', 'Feed service refuses live=1 (422): read without it', 'system')
        response = await call(false)
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown'
      recordFeedCall('replies', outcomeOfError(error))
      logger.logWarning('FeedApi', 'fetchReplies', `Feed service unreachable (${name})`, 'system')
      throw new FeedApiError('unavailable', `Feed service unreachable (${name})`)
    }
    recordFeedCall('replies', response.ok || response.status === 404 ? 'ok' : 'http_error')

    if (response.status === 404) {
      logger.logWarning('FeedApi', 'fetchReplies', 'Feed service has no /feed/replies route yet (404)', 'system')
      return { threads: [], replies: [] }
    }
    if (!response.ok) {
      const kind = kindOfStatus(response.status)
      const message = `Feed service responded with status ${response.status}`
      if (kind === 'unavailable') {
        logger.logWarning('FeedApi', 'fetchReplies', message, 'system')
      } else {
        logger.logError(
          'FeedApi',
          'fetchReplies',
          kind === 'unauthorized' ? `${message}: FEED_READ_SECRET refused by the service` : message,
          'system',
        )
      }
      throw new FeedApiError(kind, message, response.status)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      logger.logWarning('FeedApi', 'fetchReplies', 'Feed service body is not a JSON object', 'system')
      throw new FeedApiError('unavailable', 'Feed service body is not a JSON object', response.status)
    }
    return body
  },

  /**
   * Dit au service que ce fil vient de changer (27/11) : `POST /feed/replies/refresh` `{ uris }`
   * (1 ou 2 : le post et son jumeau). Après une réponse envoyée ou supprimée : la lecture suivante
   * (`live=1`) relit le fil au réseau même s'il vient d'être lu, et le prochain tour des collecteurs
   * le relit en priorité (le secours). Jamais bloquant : 2 s au plus, toute erreur (service d'avant : 404)
   * seulement au journal.
   */
  async refreshReplies(uris: string[]): Promise<void> {
    if (uris.length === 0) return
    try {
      const { baseUrl, secret } = readConfig()
      const response = await fetch(`${baseUrl}/feed/replies/refresh`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ uris: uris.slice(0, 2) }),
        cache: 'no-store',
        signal: AbortSignal.timeout(2_000),
      })
      if (!response.ok) logger.logWarning('FeedApi', 'refreshReplies', `Feed service responded with status ${response.status}`, 'system')
    } catch (error) {
      logger.logWarning('FeedApi', 'refreshReplies', `Feed service unreachable (${error instanceof Error ? error.name : 'unknown'})`, 'system')
    }
  },

  /**
   * Le dernier post d'une personne : `GET /feed/author?owner=<users.id>` → `{ post }` (F8-b,
   * PROMPT_feeds_F8b_service_dernier_post.md). `owner` vient de la base (identité → personne
   * consentante), jamais du navigateur. Rend le post tel que le service le sert (forme vérifiée
   * par `toFeedPost`), ou null : personne sans post montrable — ou service qui ne connaît pas
   * encore cette route (404), ce qui n'est pas une panne.
   */
  async fetchAuthorPost(owner: string): Promise<unknown | null> {
    const { baseUrl, secret } = readConfig()

    const url = new URL(`${baseUrl}/feed/author`)
    url.searchParams.set('owner', owner)

    let response: Response
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(FEED_API_TIMEOUT_MS),
      })
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown'
      recordFeedCall('author', outcomeOfError(error))
      logger.logWarning('FeedApi', 'fetchAuthorPost', `Feed service unreachable (${name})`, 'system')
      throw new FeedApiError('unavailable', `Feed service unreachable (${name})`)
    }
    recordFeedCall('author', response.ok || response.status === 404 ? 'ok' : 'http_error')

    if (response.status === 404) {
      logger.logWarning('FeedApi', 'fetchAuthorPost', 'Feed service has no /feed/author route yet (404)', 'system')
      return null
    }
    if (!response.ok) {
      const kind = kindOfStatus(response.status)
      const message = `Feed service responded with status ${response.status}`
      if (kind === 'unavailable') {
        logger.logWarning('FeedApi', 'fetchAuthorPost', message, 'system')
      } else {
        logger.logError(
          'FeedApi',
          'fetchAuthorPost',
          kind === 'unauthorized' ? `${message}: FEED_READ_SECRET refused by the service` : message,
          'system',
        )
      }
      throw new FeedApiError(kind, message, response.status)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      logger.logWarning('FeedApi', 'fetchAuthorPost', 'Feed service body is not a JSON object', 'system')
      throw new FeedApiError('unavailable', 'Feed service body is not a JSON object', response.status)
    }
    return (body as { post?: unknown }).post ?? null
  },

  /**
   * Les derniers posts d'une personne morale non inscrite (28/12) :
   * `GET /feed/author/posts?public_account=<consent.public_accounts.id>&limit=<n>` → `{ posts }`, les
   * plus récents d'abord. `publicAccountId` vient de la base (`getUnregisteredPublicAccount`), jamais du
   * navigateur. Un service pas encore à jour refuse le paramètre (422) ou n'a pas la route (404) : ce
   * n'est pas une panne, la carte part sans posts.
   */
  async fetchPublicAccountPosts(publicAccountId: string, limit: number): Promise<unknown[]> {
    const { baseUrl, secret } = readConfig()

    const url = new URL(`${baseUrl}/feed/author/posts`)
    url.searchParams.set('public_account', publicAccountId)
    url.searchParams.set('limit', String(limit))

    let response: Response
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(FEED_API_TIMEOUT_MS),
      })
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown'
      recordFeedCall('author', outcomeOfError(error))
      logger.logWarning('FeedApi', 'fetchPublicAccountPosts', `Feed service unreachable (${name})`, 'system')
      throw new FeedApiError('unavailable', `Feed service unreachable (${name})`)
    }
    const notReady = response.status === 404 || response.status === 422
    recordFeedCall('author', response.ok || notReady ? 'ok' : 'http_error')

    if (notReady) {
      logger.logWarning('FeedApi', 'fetchPublicAccountPosts', `Feed service does not serve public_account yet (${response.status})`, 'system')
      return []
    }
    if (!response.ok) {
      const kind = kindOfStatus(response.status)
      const message = `Feed service responded with status ${response.status}`
      if (kind === 'unavailable') {
        logger.logWarning('FeedApi', 'fetchPublicAccountPosts', message, 'system')
      } else {
        logger.logError(
          'FeedApi',
          'fetchPublicAccountPosts',
          kind === 'unauthorized' ? `${message}: FEED_READ_SECRET refused by the service` : message,
          'system',
        )
      }
      throw new FeedApiError(kind, message, response.status)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = null
    }
    const posts = body && typeof body === 'object' ? (body as { posts?: unknown }).posts : null
    if (!Array.isArray(posts)) {
      logger.logWarning('FeedApi', 'fetchPublicAccountPosts', 'Feed service body has no posts array', 'system')
      throw new FeedApiError('unavailable', 'Feed service body has no posts array', response.status)
    }
    return posts
  },
}
