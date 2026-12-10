import { Agent, RichText, type AppBskyEmbedExternal, type AppBskyEmbedImages } from '@atproto/api'
import logger from '@/lib/log_utils'
import { ApiError } from '@/lib/api-errors'
import { effectiveFeedConsent } from '@/lib/consent/feedConsentPolicy'
import { redis } from '@/lib/redis'
import { pgAccountRepository } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository'
import { pgFeedPublishedPostsRepository } from '@/lib/repositories/network/pg-feed-published-posts-repository'
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository'
import { createBlueskyOAuthClient, getStoredBlueskySession } from '@/lib/services/blueskyOAuthClient'
import { blueskyScopeAllowsPostDelete } from '@/lib/auth/bluesky-scopes'
import { checkRateLimit, consumeRateLimit } from '@/lib/services/rateLimitService'
import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import type { FeedPlatform } from '@/lib/types/feedActions'
import { bareHost, isBlueskyReauthError, retryAfterSeconds } from '@/lib/v3/feedActions'
import {
  BLUESKY_MAX_GRAPHEMES,
  FEED_COMPOSE_MAX_IMAGES,
  MASTODON_DEFAULT_MAX_CHARACTERS,
  MASTODON_DEFAULT_MAX_IMAGES,
  MASTODON_DEFAULT_URL_LENGTH,
  blueskyPostUrl,
  composeLength,
  composeMaxCharacters,
  composeMaxImages,
  readMastodonLimits,
  safePostUrl,
  type FeedComposeImageType,
  type FeedComposeLimits,
  type FeedPublishResponse,
} from '@/lib/v3/feedCompose'
import { MASTODON_MEDIA_SCOPE, MASTODON_PUBLISH_SCOPE, mastodonScopeAllows } from '@/lib/v3/mastodonScopes'
import { readResponseJson } from '@/lib/security/boundedResponse'
import { findMastodonStatus, postNotFound } from '@/lib/services/feedActionService'
import { fetchYoutubeThumbnail } from '@/lib/services/youtubeThumbnail'
import { videoShareText, type VideoShareTarget } from '@/lib/v3/feedVideoShare'

/**
 * Publier un post depuis l'onglet Feeds, avec le compte de la personne (bouton +, 04/11/2026).
 *
 * Un appel = UN réseau : l'écran appelle une fois par réseau coché, en parallèle, et « Réessayer »
 * ne rejoue que le réseau en échec (même modèle que ♡ ↻, `feedActionService`). Ce qui a été repris
 * des routes `/api/share/{bluesky,mastodon}` de l'ancien front (corrigées en prod le 02/11,
 * `1c3f881e`) : session Bluesky par `restore(did)` (DPoP), jamais un jeton en Bearer ; instance
 * Mastodon lue dans `social_accounts`, jamais reçue du client ; rien de ce que le client envoie
 * n'est lu sur le disque. Ce qui change : codes `ERR_FEED_*` par cas, 429 jamais une reconnexion,
 * droits du jeton vérifiés, quota Bluesky partagé avec le worker, limite de longueur par réseau,
 * clé d'idempotence (un « Réessayer » après une réponse perdue ne republie pas).
 *
 * Ce qui est gardé d'un post publié (04/11) : une TRACE pour la recherche, sans le texte
 * ni les images — personne, réseau, adresse du post, nombre d'images, date, clé de la rédaction
 * (`network.feed_published_posts`, migration 119, sans purge, supprimée avec le compte). Et la
 * réponse du réseau 24 h dans Redis sous la clé d'idempotence, pour qu'un nouvel essai la rende.
 */

const SOURCE = 'FeedCompose'
const NETWORK_TIMEOUT_MS = 15_000
const MEDIA_TIMEOUT_MS = 30_000
const INSTANCE_LIMITS_TTL_SECONDS = 60 * 60
const PUBLISHED_TTL_SECONDS = 24 * 60 * 60
const MEDIA_POLL_ATTEMPTS = 5
const MEDIA_POLL_DELAY_MS = 1_000

export type ComposeImage = {
  bytes: Uint8Array
  type: FeedComposeImageType
  alt: string
  width: number | null
  height: number | null
}

export type PublishInput = {
  userId: string
  network: FeedPlatform
  text: string
  images: ComposeImage[]
  /** Clé d'idempotence de la rédaction (UUID du navigateur). */
  key: string
  /**
   * Une RÉPONSE (26/11) : `uri` = ce à quoi on répond (le post, son jumeau, ou une réponse), `root`
   * = le post du fil (Bluesky : `reply.root`). Même réseau que `network`. Texte seul.
   */
  replyTo?: { uri: string; root: string }
  /**
   * Partager une vidéo YouTube (10/12) : l'adresse relue par la route. Bluesky, une carte de lien
   * (`app.bsky.embed.external`, vignette téléchargée ici) ; Mastodon, l'adresse en fin de texte
   * (`videoShareText`, ajoutée par `publish`). Jamais avec des images.
   */
  link?: VideoShareTarget | null
}

const providerMissing = (network: FeedPlatform) =>
  new ApiError(400, 'ERR_AUTH_PROVIDER_MISSING', `No ${network} account linked`, { network })

const reauthRequired = (network: FeedPlatform) =>
  new ApiError(401, 'ERR_AUTH_REAUTH_REQUIRED', `${network} session expired - please reconnect your account`, {
    network,
    requiresReauth: true,
    providers: [network],
  })

const networkUnavailable = (network: FeedPlatform) =>
  new ApiError(502, 'ERR_FEED_NETWORK_UNAVAILABLE', `${network} did not respond`, { network })

const rateLimited = (network: FeedPlatform, retryAfter: number) =>
  new ApiError(429, 'ERR_FEED_NETWORK_RATE_LIMITED', `${network} rate limit reached`, { network, retryAfter })

const tooLong = (network: FeedPlatform, limit: number) =>
  new ApiError(400, 'ERR_FEED_POST_TOO_LONG', `Post exceeds ${network} limit`, { network, limit })

const mediaRejected = (network: FeedPlatform) =>
  new ApiError(422, 'ERR_FEED_MEDIA_REJECTED', `${network} refused an image`, { network })

const publishRejected = (network: FeedPlatform) =>
  new ApiError(422, 'ERR_FEED_PUBLISH_REJECTED', `${network} refused the post`, { network })

const publishedKey = (userId: string, key: string, network: FeedPlatform) => `feed:compose:${userId}:${key}:${network}`

async function readPublished(input: PublishInput): Promise<FeedPublishResponse | null> {
  const raw = await redis.get(publishedKey(input.userId, input.key, input.network)).catch(() => null)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as FeedPublishResponse
    return parsed && parsed.network === input.network && typeof parsed.uri === 'string' ? parsed : null
  } catch {
    return null
  }
}

async function rememberPublished(input: PublishInput, result: FeedPublishResponse): Promise<void> {
  // Jamais bloquant : le post est publié, la réponse part quand même.
  await redis.set(publishedKey(input.userId, input.key, input.network), JSON.stringify(result), PUBLISHED_TTL_SECONDS).catch(() => false)
  // La trace pour la recherche (119) : jamais le texte ni les images. Sans la table (migration pas
  // encore appliquée) ou en panne : au journal, le post reste publié.
  try {
    await pgFeedPublishedPostsRepository.record(input.userId, result.network, result.uri || null, result.url, input.images.length, input.key, input.replyTo?.root ?? null)
  } catch (error) {
    logger.logError(SOURCE, 'recordPublished', error instanceof Error ? error : new Error(String(error)), input.userId, { network: result.network })
  }
}

// ---------------------------------------------------------------------------------------------
// Les limites d'une instance Mastodon
// ---------------------------------------------------------------------------------------------

type MastodonLimits = NonNullable<FeedComposeLimits['mastodon']>

const DEFAULT_MASTODON_LIMITS: MastodonLimits = {
  maxCharacters: MASTODON_DEFAULT_MAX_CHARACTERS,
  urlLength: MASTODON_DEFAULT_URL_LENGTH,
  maxImages: MASTODON_DEFAULT_MAX_IMAGES,
}

/**
 * Les limites de l'instance de la personne, lues sur `/api/v2/instance` (sans jeton) après la
 * garde SSRF, gardées 1 h dans Redis. Instance muette ou refusée : les valeurs par défaut — la
 * rédaction ne se bloque jamais là-dessus, l'instance tranchera à la publication.
 */
async function mastodonInstanceLimits(host: string): Promise<MastodonLimits> {
  const cacheKey = `feed:compose:instance:${host}`
  const cached = await redis.get(cacheKey).catch(() => null)
  if (cached) {
    try {
      return readMastodonLimits(JSON.parse(cached))
    } catch {
      // relu plus bas
    }
  }
  try {
    const safeHost = await assertSafeMastodonHost(host)
    const response = await fetch(`https://${safeHost}/api/v2/instance`, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) return DEFAULT_MASTODON_LIMITS
    const body = (await readResponseJson(response).catch(() => null)) as unknown
    const limits = readMastodonLimits(body)
    await redis.set(cacheKey, JSON.stringify({ configuration: { statuses: {
      max_characters: limits.maxCharacters,
      characters_reserved_per_url: limits.urlLength,
      max_media_attachments: limits.maxImages,
    } } }), INSTANCE_LIMITS_TTL_SECONDS).catch(() => false)
    return limits
  } catch (error) {
    logger.logWarning(SOURCE, 'mastodonInstanceLimits', `instance limits unavailable: ${error instanceof Error ? error.message : String(error)}`, 'system', { host })
    return DEFAULT_MASTODON_LIMITS
  }
}

async function mastodonHost(userId: string): Promise<string | null> {
  const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId)
  return bareHost(socialAccounts.find((social) => social.provider === 'mastodon')?.instance)
}

function checkLength(network: FeedPlatform, text: string, limits: FeedComposeLimits): void {
  const max = composeMaxCharacters(network, limits)
  if (composeLength(network, text, limits) > max) throw tooLong(network, max)
}

function checkImageCount(network: FeedPlatform, images: readonly ComposeImage[], limits: FeedComposeLimits): void {
  if (images.length > composeMaxImages(network, limits)) {
    throw new ApiError(400, 'ERR_SRV_VALIDATION', `Too many images for ${network}`, { network })
  }
}

// ---------------------------------------------------------------------------------------------
// Bluesky
// ---------------------------------------------------------------------------------------------

function blueskyError(error: unknown, stage: 'media' | 'post'): ApiError {
  if (error instanceof ApiError) return error
  const status = Number((error as { status?: unknown } | null)?.status)
  if (status === 429) {
    return rateLimited('bluesky', retryAfterSeconds((error as { headers?: Record<string, string> }).headers))
  }
  if (status === 401 || isBlueskyReauthError(error)) return reauthRequired('bluesky')
  if (status === 413) return mediaRejected('bluesky')
  if (status === 400) return stage === 'media' ? mediaRejected('bluesky') : publishRejected('bluesky')
  return networkUnavailable('bluesky')
}

const BLUESKY_LIMITS: FeedComposeLimits = { bluesky: { maxCharacters: BLUESKY_MAX_GRAPHEMES, maxImages: FEED_COMPOSE_MAX_IMAGES }, mastodon: null, sharesPosts: null }

/** La vignette d'une vidéo partagée, envoyée à Bluesky ; undefined si elle manque ou si l'envoi échoue (journal). */
async function linkThumbnail(agent: Agent, link: VideoShareTarget, userId: string): Promise<AppBskyEmbedExternal.External['thumb']> {
  const thumbnail = await fetchYoutubeThumbnail(link.videoId)
  if (!thumbnail) {
    logger.logWarning(SOURCE, 'bluesky', 'link thumbnail unavailable, card sent without image', userId)
    return undefined
  }
  try {
    return (await agent.uploadBlob(thumbnail.bytes, { encoding: thumbnail.type })).data.blob
  } catch (error) {
    logger.logWarning(SOURCE, 'bluesky', `link thumbnail upload failed: ${error instanceof Error ? error.message : String(error)}`, userId)
    return undefined
  }
}

async function publishBluesky(input: PublishInput): Promise<FeedPublishResponse> {
  const { userId, text, images } = input

  const account = await pgAccountRepository.getProviderAccount('bluesky', userId)
  const did = account?.provider_account_id
  if (!did) throw providerMissing('bluesky')
  if (!did.startsWith('did:')) throw reauthRequired('bluesky')

  checkLength('bluesky', text, BLUESKY_LIMITS)
  checkImageCount('bluesky', images, BLUESKY_LIMITS)

  // Quota d'écriture partagé avec le job de follow du worker (mêmes clés Redis) : un post compte
  // comme une création.
  const quota = await checkRateLimit(userId, 1)
  if (!quota.allowed) throw rateLimited('bluesky', quota.retryAfterSeconds ?? 3600)

  let stage: 'media' | 'post' = 'media'
  try {
    const client = await createBlueskyOAuthClient()
    const session = await client.restore(did)
    if (!session) throw reauthRequired('bluesky')
    const agent = new Agent(session)

    // Une vidéo partagée : sa vignette, jamais bloquante (sans elle, la carte part sans image).
    const thumb = input.link ? await linkThumbnail(agent, input.link, userId) : undefined

    const embedded: AppBskyEmbedImages.Image[] = []
    for (const image of images) {
      const uploaded = await agent.uploadBlob(image.bytes, { encoding: image.type })
      embedded.push({
        alt: image.alt,
        image: uploaded.data.blob,
        ...(image.width && image.height ? { aspectRatio: { width: image.width, height: image.height } } : {}),
      })
    }

    // Une réponse : les `cid` du post du fil et de ce à quoi on répond se lisent au réseau (le
    // service feed ne les garde pas). Absent (supprimé, bloqué) : rien n'est publié.
    let reply: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } } | undefined
    if (input.replyTo) {
      const wanted = [...new Set([input.replyTo.root, input.replyTo.uri])]
      let found: Array<{ uri: string; cid: string }> = []
      try {
        found = (await agent.getPosts({ uris: wanted })).data.posts
      } catch (error) {
        throw blueskyError(error, 'post')
      }
      const root = found.find((post) => post.uri === input.replyTo!.root)
      const parent = found.find((post) => post.uri === input.replyTo!.uri)
      if (!root || !parent) throw postNotFound('bluesky')
      reply = { root: { uri: root.uri, cid: root.cid }, parent: { uri: parent.uri, cid: parent.cid } }
    }

    stage = 'post'
    // Liens, mentions et mots-dièse cliquables (facets). Une mention qui ne se résout pas reste du texte.
    const richText = new RichText({ text })
    try {
      await richText.detectFacets(agent)
    } catch {
      richText.detectFacetsWithoutResolution()
    }

    const created = await agent.post({
      text: richText.text,
      ...(richText.facets?.length ? { facets: richText.facets } : {}),
      ...(embedded.length ? { embed: { $type: 'app.bsky.embed.images', images: embedded } } : {}),
      ...(input.link
        ? {
            embed: {
              $type: 'app.bsky.embed.external',
              external: { uri: input.link.url, title: input.link.title, description: input.link.description, ...(thumb ? { thumb } : {}) },
            } satisfies AppBskyEmbedExternal.Main,
          }
        : {}),
      ...(reply ? { reply } : {}),
      createdAt: new Date().toISOString(),
    })
    await consumeRateLimit(userId, 1)
    return { network: 'bluesky', uri: created.uri, url: blueskyPostUrl(created.uri) }
  } catch (error) {
    const mapped = blueskyError(error, stage)
    if (!(error instanceof ApiError)) {
      logger.logWarning(SOURCE, 'bluesky', `publish failed at ${stage}: ${error instanceof Error ? error.message : String(error)}`, userId, { code: mapped.code })
    }
    throw mapped
  }
}

// ---------------------------------------------------------------------------------------------
// Mastodon
// ---------------------------------------------------------------------------------------------

async function mastodonFetch(url: string, init: RequestInit, timeoutMs = NETWORK_TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    throw networkUnavailable('mastodon')
  }
}

/** Ce qui vaut pour tout appel à l'instance de la personne. 429 = attendre, JAMAIS se reconnecter. */
function throwForMastodonStatus(response: Response): void {
  if (response.status === 401) throw reauthRequired('mastodon')
  if (response.status === 429) throw rateLimited('mastodon', retryAfterSeconds(response.headers))
  if (response.status >= 500) throw networkUnavailable('mastodon')
}

async function scopeMissing(host: string, scope: string): Promise<ApiError> {
  // Un compte venu par la carte Fediverse (Misskey, Pixelfed…) n'a que `read`, et s'y reconnecter
  // redonnerait `read` (même règle que ♡ ↻).
  const fediverse = await pgFediverseInstanceRepository.getInstance(host).catch(() => null)
  const canReconnect = !fediverse || fediverse.instance_type === 'mastodon'
  return new ApiError(403, 'ERR_FEED_SCOPE_MISSING', `Token lacks ${scope}`, { network: 'mastodon', scope, canReconnect })
}

async function refusedForScope(response: Response, host: string, scope: string): Promise<ApiError | null> {
  if (response.status !== 403) return null
  const refusal = (await readResponseJson(response).catch(() => null)) as { error?: unknown } | null
  return typeof refusal?.error === 'string' && refusal.error.toLowerCase().includes('scope') ? scopeMissing(host, scope) : null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function uploadMastodonMedia(origin: string, host: string, token: string, image: ComposeImage): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([image.bytes as BlobPart], { type: image.type }), `image.${image.type.split('/')[1]}`)
  form.append('description', image.alt)

  const response = await mastodonFetch(`${origin}/api/v2/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }, MEDIA_TIMEOUT_MS)
  throwForMastodonStatus(response)
  const scope = await refusedForScope(response, host, MASTODON_MEDIA_SCOPE)
  if (scope) throw scope
  if (response.status === 413 || response.status === 422 || response.status === 403) throw mediaRejected('mastodon')
  if (!response.ok) throw networkUnavailable('mastodon')

  const media = (await readResponseJson(response).catch(() => null)) as { id?: unknown } | null
  const id = typeof media?.id === 'string' || typeof media?.id === 'number' ? String(media.id) : null
  if (!id) throw networkUnavailable('mastodon')

  // 202 : l'instance traite encore l'image ; un statut qui la joint trop tôt serait refusé (422).
  if (response.status === 202) {
    for (let attempt = 0; attempt < MEDIA_POLL_ATTEMPTS; attempt += 1) {
      await sleep(MEDIA_POLL_DELAY_MS)
      const check = await mastodonFetch(`${origin}/api/v1/media/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
      throwForMastodonStatus(check)
      if (check.status === 200) return id
      if (check.status !== 206) throw mediaRejected('mastodon')
    }
    throw networkUnavailable('mastodon')
  }
  return id
}

async function publishMastodon(input: PublishInput): Promise<FeedPublishResponse> {
  const { userId, text, images, key } = input

  const account = await pgAccountRepository.getProviderAccount('mastodon', userId)
  if (!account) throw providerMissing('mastodon')
  const host = await mastodonHost(userId)
  if (!host) throw providerMissing('mastodon')
  if (!account.access_token) throw reauthRequired('mastodon')

  // Les droits du jeton sont ceux de l'autorisation (accounts.scope) : `write:statuses` et
  // `write:media` sont demandés depuis le premier jour — seul un compte Fediverse (`read`) bute ici.
  if (!mastodonScopeAllows(account.scope, MASTODON_PUBLISH_SCOPE)) throw await scopeMissing(host, MASTODON_PUBLISH_SCOPE)
  if (images.length > 0 && !mastodonScopeAllows(account.scope, MASTODON_MEDIA_SCOPE)) throw await scopeMissing(host, MASTODON_MEDIA_SCOPE)

  const limits: FeedComposeLimits = { bluesky: null, mastodon: await mastodonInstanceLimits(host), sharesPosts: null }
  checkLength('mastodon', text, limits)
  checkImageCount('mastodon', images, limits)

  const origin = `https://${host}`
  const token = account.access_token

  const mediaIds: string[] = []
  for (const image of images) mediaIds.push(await uploadMastodonMedia(origin, host, token, image))

  // Une réponse : l'identifiant d'un statut est local à chaque instance, on demande le sien à
  // l'instance de la personne (comme ♡ ↻), après la garde d'adresses (l'appel porte le jeton).
  let inReplyToId: string | null = null
  if (input.replyTo) {
    try {
      await assertSafeMastodonHost(host)
    } catch {
      throw networkUnavailable('mastodon')
    }
    const parent = await findMastodonStatus(origin, { Authorization: `Bearer ${token}`, Accept: 'application/json' }, host, input.replyTo.uri)
    inReplyToId = String(parent.id)
  }

  const response = await mastodonFetch(`${origin}/api/v1/statuses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      // Mastodon garde la clé 1 h : le même envoi rejoué rend le même statut, sans doublon.
      'Idempotency-Key': key,
    },
    // Public seulement en v1 (04/11).
    body: JSON.stringify({
      status: text,
      visibility: 'public',
      ...(mediaIds.length ? { media_ids: mediaIds } : {}),
      ...(inReplyToId ? { in_reply_to_id: inReplyToId } : {}),
    }),
  })
  throwForMastodonStatus(response)
  const scope = await refusedForScope(response, host, MASTODON_PUBLISH_SCOPE)
  if (scope) throw scope
  // Le statut auquel on répond a disparu entre la recherche et l'envoi.
  if (inReplyToId && response.status === 404) throw postNotFound('mastodon')
  if (response.status === 403 || response.status === 422) {
    const body = (await readResponseJson(response).catch(() => null)) as { error?: unknown } | null
    if (typeof body?.error === 'string' && /character limit|too long/i.test(body.error)) throw tooLong('mastodon', limits.mastodon!.maxCharacters)
    throw publishRejected('mastodon')
  }
  if (!response.ok) throw networkUnavailable('mastodon')

  const status = (await readResponseJson(response).catch(() => null)) as { uri?: unknown; url?: unknown } | null
  // La clé du service feed (27/11) : l'adresse web du statut, sinon son uri ActivityPub
  // (`mastodon_status_key`). Avec l'uri seule, la réponse affichée tout de suite ne se reconnaissait
  // pas dans celle relue par le service : vue deux fois (Fanny, 27/11).
  const url = safePostUrl(status?.url) ?? safePostUrl(typeof status?.uri === 'string' ? status.uri : null)
  const uri = url ?? (typeof status?.uri === 'string' ? status.uri : null)
  // Publié mais corps illisible : on le dit publié (republier ferait un doublon).
  return { network: 'mastodon', uri: uri ?? '', url }
}

// ---------------------------------------------------------------------------------------------
// Supprimer une de SES réponses (27/11, décidé par Fanny)
// ---------------------------------------------------------------------------------------------

const BLUESKY_POST_URI = /^at:\/\/(did:[a-z]+:[A-Za-z0-9._:%-]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9._~:-]{1,512})$/

const blueskyDeleteScopeMissing = () =>
  new ApiError(403, 'ERR_FEED_SCOPE_MISSING', 'Session lacks post delete scope', { network: 'bluesky', scope: 'repo:app.bsky.feed.post?action=delete', canReconnect: true })

/**
 * Bluesky : seulement un post du dépôt de la personne (le DID de l'`uri` est le sien ; sinon 404,
 * comme un post inconnu). Le droit se lit dans les scopes gardés avec la session ; une session
 * d'avant le 27/11 ne l'a pas → `ERR_FEED_SCOPE_MISSING`, `canReconnect`. Un post déjà supprimé :
 * `deleteRecord` réussit quand même.
 */
async function deleteBluesky(userId: string, uri: string): Promise<void> {
  const account = await pgAccountRepository.getProviderAccount('bluesky', userId)
  const did = account?.provider_account_id
  if (!did) throw providerMissing('bluesky')
  if (!did.startsWith('did:')) throw reauthRequired('bluesky')
  const match = BLUESKY_POST_URI.exec(uri)
  if (!match || match[1] !== did) throw postNotFound('bluesky')

  const stored = await getStoredBlueskySession(did)
  if (!stored) throw reauthRequired('bluesky')
  if (blueskyScopeAllowsPostDelete(stored?.tokenSet?.scope ?? account?.scope) === false) throw blueskyDeleteScopeMissing()

  try {
    const client = await createBlueskyOAuthClient()
    const session = await client.restore(did)
    if (!session) throw reauthRequired('bluesky')
    const agent = new Agent(session)
    await agent.com.atproto.repo.deleteRecord({ repo: did, collection: 'app.bsky.feed.post', rkey: match[2] })
  } catch (error) {
    if (Number((error as { status?: unknown } | null)?.status) === 403) throw blueskyDeleteScopeMissing()
    const mapped = blueskyError(error, 'post')
    if (!(error instanceof ApiError)) {
      logger.logWarning(SOURCE, 'bluesky', `reply delete failed: ${error instanceof Error ? error.message : String(error)}`, userId, { code: mapped.code })
    }
    throw mapped
  }
}

/** L'identifiant d'un statut dans son adresse, quand elle est sur `host` (les formes de Mastodon, GoToSocial, Pleroma). */
const MASTODON_STATUS_PATHS = [/^\/@[^/]+\/([A-Za-z0-9]+)\/?$/, /^\/users\/[^/]+\/statuses\/([A-Za-z0-9]+)\/?$/, /^\/@[^/]+\/statuses\/([A-Za-z0-9]+)\/?$/, /^\/notice\/([A-Za-z0-9]+)\/?$/]

export function mastodonLocalStatusId(uri: string, host: string): string | null {
  try {
    const url = new URL(uri)
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== host.toLowerCase()) return null
    for (const pattern of MASTODON_STATUS_PATHS) {
      const match = pattern.exec(url.pathname)
      if (match) return match[1]
    }
  } catch {
    // Pas une adresse : pas d'identifiant.
  }
  return null
}

/**
 * Mastodon : `DELETE /api/v1/statuses/:id` sur l'instance de la personne (`write:statuses`, là
 * depuis toujours). Sa réponse est sur SON instance : l'identifiant se lit dans l'adresse, sans
 * recherche ; sinon le statut est résolu par la recherche (comme ♡ ↻). L'instance refuse le statut
 * d'un autre (404 / 403) : rien n'est supprimé. **Un statut introuvable n'est jamais un succès**
 * (vu par Fanny le 27/11 : « supprimée » ici, toujours là sur Mastodon — la recherche ne l'avait pas
 * trouvé, et c'était compté comme déjà supprimé).
 */
async function deleteMastodon(userId: string, uri: string): Promise<void> {
  const account = await pgAccountRepository.getProviderAccount('mastodon', userId)
  if (!account) throw providerMissing('mastodon')
  const host = await mastodonHost(userId)
  if (!host) throw providerMissing('mastodon')
  if (!account.access_token) throw reauthRequired('mastodon')
  if (!mastodonScopeAllows(account.scope, MASTODON_PUBLISH_SCOPE)) throw await scopeMissing(host, MASTODON_PUBLISH_SCOPE)
  try {
    await assertSafeMastodonHost(host)
  } catch {
    throw networkUnavailable('mastodon')
  }
  const origin = `https://${host}`
  const headers = { Authorization: `Bearer ${account.access_token}`, Accept: 'application/json' }
  const id = mastodonLocalStatusId(uri, host) ?? String((await findMastodonStatus(origin, headers, host, uri)).id)
  const response = await mastodonFetch(`${origin}/api/v1/statuses/${encodeURIComponent(id)}`, { method: 'DELETE', headers })
  throwForMastodonStatus(response)
  const scope = await refusedForScope(response, host, MASTODON_PUBLISH_SCOPE)
  if (scope) throw scope
  if (response.status === 404 || response.status === 403) throw postNotFound('mastodon')
  if (!response.ok) throw networkUnavailable('mastodon')
}

export const feedComposeService = {
  /** Les limites des réseaux liés, et si la personne partage ses posts (le message de succès). */
  async limits(userId: string): Promise<FeedComposeLimits> {
    const [bluesky, mastodon, consent] = await Promise.all([
      pgAccountRepository.getProviderAccount('bluesky', userId).catch(() => null),
      mastodonHost(userId).catch(() => null),
      pgConsentRepository.getFeedConsentState(userId).catch(() => null),
    ])
    return {
      bluesky: bluesky?.provider_account_id ? { maxCharacters: BLUESKY_MAX_GRAPHEMES, maxImages: FEED_COMPOSE_MAX_IMAGES } : null,
      mastodon: mastodon ? await mastodonInstanceLimits(mastodon) : null,
      sharesPosts: consent ? effectiveFeedConsent(consent) : null,
    }
  },

  /**
   * Répond sur UN réseau (26/11) : le même chemin que publier (droits, longueur, images avec leur
   * description, quota Bluesky, clé d'idempotence, réponse gardée 24 h, trace sans le texte),
   * Mastodon en public.
   */
  async reply(input: PublishInput & { replyTo: { uri: string; root: string } }): Promise<FeedPublishResponse> {
    return feedComposeService.publish(input)
  },

  /** Supprime une réponse de la personne sur UN réseau ; lève une ApiError sinon. Rien n'est gardé. */
  async deleteReply(userId: string, network: FeedPlatform, uri: string): Promise<void> {
    if (network === 'bluesky') await deleteBluesky(userId, uri)
    else await deleteMastodon(userId, uri)
  },

  /** Publie sur UN réseau ; rend le post publié ou lève une ApiError. */
  async publish(input: PublishInput): Promise<FeedPublishResponse> {
    const already = await readPublished(input)
    if (already) return already
    // Une vidéo partagée : le texte du réseau (Mastodon, l'adresse à la fin), compté et envoyé tel quel.
    const sent = input.link ? { ...input, text: videoShareText(input.network, input.text, input.link.url) } : input
    const result = sent.network === 'bluesky' ? await publishBluesky(sent) : await publishMastodon(sent)
    await rememberPublished(input, result)
    return result
  },
}
