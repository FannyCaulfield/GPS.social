import { Agent } from '@atproto/api'
import logger from '@/lib/log_utils'
import { ApiError } from '@/lib/api-errors'
import { pgAccountRepository } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository'
import { pgFeedActionsRepository, type DBFeedAction } from '@/lib/repositories/network/pg-feed-actions-repository'
import { createBlueskyOAuthClient } from '@/lib/services/blueskyOAuthClient'
import { checkRateLimit, consumeRateLimit } from '@/lib/services/rateLimitService'
import { recordMemberHistory } from '@/lib/services/memberHistoryService'
import { assertSafeMastodonHost, MastodonHostError } from '@/lib/validation/mastodon-host'
import type { FeedAction, FeedActionState, FeedPlatform } from '@/lib/types/feedActions'
import {
  BLUESKY_INDEXING_GRACE_MS,
  bareHost,
  isBlueskyReauthError,
  isInstanceDownError,
  retryAfterSeconds,
  sameMastodonStatus,
} from '@/lib/v3/feedActions'
import { MASTODON_LIKE_SCOPE, MASTODON_REPOST_SCOPE, mastodonScopeAllows } from '@/lib/v3/mastodonScopes'
import { blueskyPostUrl, feedHistoryKind, mastodonAuthor } from '@/lib/v3/memberHistory'
import { readResponseJson } from '@/lib/security/boundedResponse'

/**
 * Liker et partager un post du feed avec le compte de la personne (F10, 06/10/2026).
 *
 * On agit sur le réseau du `uri` reçu, avec le compte que la personne y a lié — c'est l'écran qui
 * choisit entre le post et son jumeau. Chaque fonction rend l'état APRÈS l'action (true = liké /
 * partagé) ou lève une ApiError : réseau non lié, reconnexion requise, droit manquant, post
 * introuvable, quota, panne.
 *
 * `network.feed_actions` garde ce qui a été fait ici, pour l'affichage. Elle ne décide jamais du
 * résultat : une lecture ou une écriture de cette table qui échoue est journalisée, l'action sur
 * le réseau, elle, est faite. Ses lignes de plus de 30 jours sont effacées à chaque écriture de la
 * personne (13/11/2026 ; les comptes inactifs : `network.purge_feed_actions`, 136).
 *
 * Le journal de « Votre historique » (`network.member_history`, 136) garde chaque geste que le
 * réseau a fait — un ♡ ↻ ou leur annulation —, avec l'adresse du post et le compte de son auteur,
 * jamais son texte. Rien n'y est écrit quand le réseau n'a rien eu à faire (déjà liké, annulation
 * de rien). Jamais bloquant non plus.
 */

const SOURCE = 'FeedAction'
const NETWORK_TIMEOUT_MS = 10_000
/** Durée de vie d'une ligne de network.feed_actions (13/11/2026). */
export const FEED_ACTIONS_KEEP_DAYS = 30

interface ActionInput {
  userId: string
  action: FeedAction
  uri: string
  undo: boolean
}

export const providerMissing = (network: FeedPlatform) =>
  new ApiError(400, 'ERR_AUTH_PROVIDER_MISSING', `No ${network} account linked`, { network })

export const reauthRequired = (network: FeedPlatform) =>
  new ApiError(401, 'ERR_AUTH_REAUTH_REQUIRED', `${network} session expired - please reconnect your account`, {
    network,
    requiresReauth: true,
    providers: [network],
  })

export const postNotFound = (network: FeedPlatform) =>
  new ApiError(404, 'ERR_FEED_POST_NOT_FOUND', 'Post not found or action not allowed', { network })

export const networkUnavailable = (network: FeedPlatform) =>
  new ApiError(502, 'ERR_FEED_NETWORK_UNAVAILABLE', `${network} did not respond`, { network })

export const rateLimited = (network: FeedPlatform, retryAfter: number) =>
  new ApiError(429, 'ERR_FEED_NETWORK_RATE_LIMITED', `${network} rate limit reached`, { network, retryAfter })

// ---------------------------------------------------------------------------------------------
// La trace des actions (network.feed_actions) — jamais bloquante
// ---------------------------------------------------------------------------------------------

async function readTrace(input: ActionInput): Promise<DBFeedAction | null> {
  try {
    return await pgFeedActionsRepository.get(input.userId, input.uri, input.action)
  } catch (error) {
    logger.logError(SOURCE, 'readTrace', error instanceof Error ? error : new Error(String(error)), input.userId)
    return null
  }
}

async function writeTrace(input: ActionInput, platform: FeedPlatform, active: boolean, recordUri: string | null): Promise<void> {
  try {
    if (active) {
      await pgFeedActionsRepository.record(input.userId, platform, input.uri, input.action, recordUri)
    } else {
      await pgFeedActionsRepository.remove(input.userId, input.uri, input.action)
    }
    // La table ne sert qu'à colorer ♡ ↻ : au-delà de 30 jours, plus rien (13/11/2026).
    await pgFeedActionsRepository.purgeOlderThan(input.userId, FEED_ACTIONS_KEEP_DAYS)
  } catch (error) {
    // L'action est faite sur le réseau : on ne la fait pas échouer pour une trace d'affichage.
    logger.logError(SOURCE, 'writeTrace', error instanceof Error ? error : new Error(String(error)), input.userId, {
      platform,
      action: input.action,
      active,
    })
  }
}

/** Le geste, au journal de « Votre historique » : seulement quand le réseau l'a fait. */
async function writeHistory(input: ActionInput, platform: FeedPlatform, post: { url: string | null; author: string | null }): Promise<void> {
  await recordMemberHistory({
    userId: input.userId,
    kind: feedHistoryKind(input.action, input.undo),
    platform,
    uri: input.uri,
    url: post.url,
    author: post.author,
  })
}

// ---------------------------------------------------------------------------------------------
// Bluesky
// ---------------------------------------------------------------------------------------------

export function blueskyError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  const status = Number((error as { status?: unknown } | null)?.status)
  if (status === 429) {
    return rateLimited('bluesky', retryAfterSeconds((error as { headers?: Record<string, string> }).headers))
  }
  if (status === 401 || isBlueskyReauthError(error)) return reauthRequired('bluesky')
  if (status === 400 || status === 404) return postNotFound('bluesky')
  return networkUnavailable('bluesky')
}

async function blueskyAction(input: ActionInput): Promise<boolean> {
  const { userId, action, uri, undo } = input

  const account = await pgAccountRepository.getProviderAccount('bluesky', userId)
  const did = account?.provider_account_id
  if (!did) throw providerMissing('bluesky')
  if (!did.startsWith('did:')) throw reauthRequired('bluesky')

  // Quota d'écriture partagé avec le job de follow du worker (mêmes clés Redis, 3 points par
  // création). Une suppression n'est pas comptée, comme côté worker.
  if (!undo) {
    const quota = await checkRateLimit(userId, 1)
    if (!quota.allowed) throw rateLimited('bluesky', quota.retryAfterSeconds ?? 3600)
  }

  try {
    // Session OAuth de la personne (DPoP) : jamais un jeton en Bearer. Le verrou de
    // rafraîchissement est dans le client.
    const client = await createBlueskyOAuthClient()
    const session = await client.restore(did)
    if (!session) throw reauthRequired('bluesky')
    const agent = new Agent(session)

    // Le `cid` n'est pas gardé par le service feed : il se lit ici, avec l'état de la personne.
    const { data } = await agent.getPosts({ uris: [uri] })
    const post = data.posts.find((candidate) => candidate.uri === uri)
    if (!post) throw postNotFound('bluesky')

    const existing = action === 'like' ? post.viewer?.like : post.viewer?.repost
    const trace = await readTrace(input)
    const handle = typeof post.author?.handle === 'string' ? post.author.handle : null
    const historyPost = { url: blueskyPostUrl(uri, handle), author: handle }

    if (undo) {
      // `viewer` peut ne pas encore connaître une action toute fraîche : la trace garde l'adresse
      // de l'enregistrement créé. Supprimer un enregistrement absent n'est pas une erreur.
      const recordUri = existing ?? trace?.record_uri
      if (recordUri) {
        if (action === 'like') await agent.deleteLike(recordUri)
        else await agent.deleteRepost(recordUri)
      }
      await writeTrace(input, 'bluesky', false, null)
      if (recordUri) await writeHistory(input, 'bluesky', historyPost)
      return false
    }

    // Déjà fait (ici ou sur Bluesky), ou fait à l'instant et pas encore indexé : pas de doublon.
    const justDone = !!trace && Date.now() - new Date(trace.created_at).getTime() < BLUESKY_INDEXING_GRACE_MS
    if (existing || justDone) {
      await writeTrace(input, 'bluesky', true, existing ?? trace?.record_uri ?? null)
      return true
    }

    const created = action === 'like' ? await agent.like(uri, post.cid) : await agent.repost(uri, post.cid)
    await consumeRateLimit(userId, 1)
    await writeTrace(input, 'bluesky', true, created.uri)
    await writeHistory(input, 'bluesky', historyPost)
    return true
  } catch (error) {
    const mapped = blueskyError(error)
    if (!(error instanceof ApiError)) {
      logger.logWarning(SOURCE, 'bluesky', `${action}${undo ? ' (undo)' : ''} failed: ${error instanceof Error ? error.message : String(error)}`, userId, {
        code: mapped.code,
      })
    }
    throw mapped
  }
}

// ---------------------------------------------------------------------------------------------
// Mastodon
// ---------------------------------------------------------------------------------------------

export async function mastodonFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) })
  } catch {
    throw networkUnavailable('mastodon')
  }
}

/** Ce qui vaut pour tout appel à l'instance de la personne. 429 = attendre, JAMAIS se reconnecter. */
export function throwForMastodonStatus(response: Response): void {
  if (response.status === 401) throw reauthRequired('mastodon')
  if (response.status === 429) throw rateLimited('mastodon', retryAfterSeconds(response.headers))
  if (response.status >= 500) throw networkUnavailable('mastodon')
}

export async function scopeMissing(host: string, scope: string): Promise<ApiError> {
  // Un compte venu par la carte Fediverse (Misskey, Pixelfed…) n'a que `read`, et s'y reconnecter
  // redonnerait `read` : rien pour eux en v1 (décidé le 06/10/2026). Une instance Mastodon passée
  // par cette carte se reconnecte, elle, par la carte Mastodon.
  const fediverse = await pgFediverseInstanceRepository.getInstance(host).catch(() => null)
  const canReconnect = !fediverse || fediverse.instance_type === 'mastodon'
  return new ApiError(403, 'ERR_FEED_SCOPE_MISSING', `Token lacks ${scope}`, { network: 'mastodon', scope, canReconnect })
}

/**
 * L'instance de la personne ne trouve pas le statut : on demande à l'instance DE L'AUTEUR, sans
 * jeton, pour dire lequel des cas c'est (même partage que le job de follow, 30/09) — supprimé,
 * vivant mais injoignable d'ici, instance qui ne sert plus, ou panne passagère.
 */
export async function diagnoseMissingStatus(uri: string, personHost: string): Promise<ApiError> {
  const authorHost = new URL(uri).hostname.toLowerCase()
  if (authorHost === personHost) return postNotFound('mastodon')

  try {
    await assertSafeMastodonHost(authorHost)
  } catch (error) {
    if (error instanceof MastodonHostError) {
      return new ApiError(502, 'ERR_FEED_INSTANCE_DOWN', 'Author instance does not resolve', { network: 'mastodon', host: authorHost })
    }
    return networkUnavailable('mastodon')
  }

  let response: Response
  try {
    response = await fetch(uri, {
      headers: { Accept: 'application/activity+json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    })
  } catch (error) {
    return isInstanceDownError(error)
      ? new ApiError(502, 'ERR_FEED_INSTANCE_DOWN', 'Author instance is down', { network: 'mastodon', host: authorHost })
      : networkUnavailable('mastodon')
  }

  if (response.status === 404 || response.status === 410) return postNotFound('mastodon')
  if (response.status >= 500) return networkUnavailable('mastodon')
  return new ApiError(502, 'ERR_FEED_POST_UNREACHABLE', 'Post exists but is unreachable from this instance', {
    network: 'mastodon',
    host: authorHost,
    from: personHost,
  })
}

/** Ce qu'on lit d'un statut rendu par la recherche de l'instance de la personne. */
export interface MastodonSearchStatus {
  id?: unknown
  url?: string | null
  uri?: string | null
  favourited?: boolean | null
  reblogged?: boolean | null
  bookmarked?: boolean | null
  account?: { acct?: string | null } | null
}

/**
 * Le statut `uri` tel que l'instance DE LA PERSONNE le connaît (l'identifiant d'un statut est local
 * à chaque instance) : recherche `resolve=true`, et seulement si le statut rendu est bien celui
 * demandé. Introuvable : le cas est tranché par l'instance de l'auteur (`diagnoseMissingStatus`).
 * Partagé par ♡ ↻ et par la réponse à un post (`feedComposeService`).
 */
export async function findMastodonStatus(
  origin: string,
  headers: Record<string, string>,
  host: string,
  uri: string,
): Promise<MastodonSearchStatus & { id: string | number }> {
  const search = new URLSearchParams({ q: uri, resolve: 'true', type: 'statuses', limit: '5' })
  const found = await mastodonFetch(`${origin}/api/v2/search?${search.toString()}`, { headers })
  throwForMastodonStatus(found)
  if (found.status === 403) throw await scopeMissing(host, 'read:search')
  if (!found.ok) throw networkUnavailable('mastodon')

  const body = await readResponseJson(found).catch(() => null) as { statuses?: MastodonSearchStatus[] } | null
  const status = (body?.statuses ?? []).find((candidate) => sameMastodonStatus(candidate, uri))
  if (!status || (typeof status.id !== 'string' && typeof status.id !== 'number')) {
    throw await diagnoseMissingStatus(uri, host)
  }
  return status as MastodonSearchStatus & { id: string | number }
}

async function mastodonAction(input: ActionInput): Promise<boolean> {
  const { userId, action, uri, undo } = input

  const account = await pgAccountRepository.getProviderAccount('mastodon', userId)
  if (!account) throw providerMissing('mastodon')

  const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId)
  const host = bareHost(socialAccounts.find((social) => social.provider === 'mastodon')?.instance)
  if (!host) throw providerMissing('mastodon')
  if (!account.access_token) throw reauthRequired('mastodon')

  // Les droits du jeton sont ceux de l'autorisation, gardés dans accounts.scope.
  const neededScope = action === 'like' ? MASTODON_LIKE_SCOPE : MASTODON_REPOST_SCOPE
  if (!mastodonScopeAllows(account.scope, neededScope)) throw await scopeMissing(host, neededScope)

  // L'appel porte le jeton : l'hôte passe la garde d'adresses (une instance qui n'en sort pas
  // est traitée comme une instance qui ne répond pas).
  try {
    await assertSafeMastodonHost(host)
  } catch {
    throw networkUnavailable('mastodon')
  }
  const origin = `https://${host}`
  const headers = { Authorization: `Bearer ${account.access_token}`, Accept: 'application/json' }

  const status = await findMastodonStatus(origin, headers, host, uri)

  const verb = action === 'like' ? (undo ? 'unfavourite' : 'favourite') : (undo ? 'unreblog' : 'reblog')
  const done = await mastodonFetch(`${origin}/api/v1/statuses/${encodeURIComponent(String(status.id))}/${verb}`, {
    method: 'POST',
    headers,
  })
  throwForMastodonStatus(done)
  if (done.status === 403) {
    const refusal = await readResponseJson(done).catch(() => null) as { error?: unknown } | null
    if (typeof refusal?.error === 'string' && refusal.error.toLowerCase().includes('scope')) {
      throw await scopeMissing(host, neededScope)
    }
    throw postNotFound('mastodon')
  }
  // 404 : supprimé ou devenu privé ; 422 : action refusée pour ce statut (partage d'un post privé).
  if (done.status === 404 || done.status === 422) throw postNotFound('mastodon')
  if (!done.ok) throw networkUnavailable('mastodon')

  await writeTrace(input, 'mastodon', !undo, null)
  // L'instance dit si c'était déjà fait (`favourited`, `reblogged` du statut trouvé) : un geste
  // qui ne change rien n'entre pas au journal. Inconnu : on l'écrit.
  const before = action === 'like' ? status.favourited : status.reblogged
  if (typeof before !== 'boolean' || before === undo) {
    await writeHistory(input, 'mastodon', {
      url: typeof status.url === 'string' && status.url ? status.url : null,
      author: mastodonAuthor(status.account?.acct, host),
    })
  }
  return !undo
}

// ---------------------------------------------------------------------------------------------

export const feedActionService = {
  /** Rend l'état après l'action : true = liké / partagé. Lève une ApiError sinon. */
  async perform(userId: string, action: FeedAction, platform: FeedPlatform, uri: string, undo = false): Promise<boolean> {
    const input: ActionInput = { userId, action, uri, undo }
    return platform === 'bluesky' ? blueskyAction(input) : mastodonAction(input)
  },

  /**
   * Pour la route qui servira le feed (F6) : ce que la personne a fait DEPUIS L'APP sur ces posts.
   * Un `uri` absent du résultat = rien de fait ici.
   */
  async statesFor(userId: string, uris: string[]): Promise<Record<string, FeedActionState>> {
    const rows = await pgFeedActionsRepository.listForUris(userId, [...new Set(uris)])
    const states: Record<string, FeedActionState> = {}
    for (const row of rows) {
      const state = (states[row.uri] ??= { liked: false, reposted: false })
      if (row.action === 'like') state.liked = true
      else state.reposted = true
    }
    return states
  },
}
