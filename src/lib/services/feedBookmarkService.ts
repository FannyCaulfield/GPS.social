import { Agent } from '@atproto/api'
import logger from '@/lib/log_utils'
import { ApiError } from '@/lib/api-errors'
import { blueskyScopeAllowsBookmarks } from '@/lib/auth/bluesky-scopes'
import { pgAccountRepository } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { pgFeedBookmarksRepository, type DBFeedBookmark } from '@/lib/repositories/network/pg-feed-bookmarks-repository'
import { createBlueskyOAuthClient, getStoredBlueskySession } from '@/lib/services/blueskyOAuthClient'
import {
  blueskyError,
  diagnoseMissingStatus,
  mastodonFetch,
  networkUnavailable,
  postNotFound,
  providerMissing,
  reauthRequired,
  scopeMissing,
  throwForMastodonStatus,
  type MastodonSearchStatus,
} from '@/lib/services/feedActionService'
import { recordMemberHistory } from '@/lib/services/memberHistoryService'
import { readResponseJson } from '@/lib/security/boundedResponse'
import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import type { FeedPlatform } from '@/lib/types/feedActions'
import {
  BOOKMARK_PENDING_STATUSES,
  type BookmarkNetworkStatus,
  type BookmarkPlatform,
  type BookmarkRights,
  type FeedBookmarkEntry,
  type FeedBookmarkPreview,
  type FeedBookmarkResponse,
  type FeedBookmarksResponse,
  type BookmarkUnavailable,
  type FeedBookmarksSendResponse,
} from '@/lib/types/feedBookmarks'
import { bareHost, sameMastodonStatus } from '@/lib/v3/feedActions'
import {
  BOOKMARKS_PAGE_SIZE,
  BOOKMARKS_SEND_BATCH,
  blueskyPreview,
  bookmarkStatusCode,
  bookmarkStatusFromError,
  encodeBookmarkCursor,
  mastodonAuthorFromUri,
  mastodonPreview,
  mastodonStatusLocation,
  undoKeepsBookmark,
  youtubePreview,
} from '@/lib/v3/feedBookmarks'
import { MASTODON_BOOKMARK_SCOPE, mastodonScopeAllows } from '@/lib/v3/mastodonScopes'
import { blueskyPostUrl, mastodonAuthor } from '@/lib/v3/memberHistory'

/**
 * Les signets (26/11/2026, règles du chantier) — état : docs/etat/ETAT_signets.md.
 *
 * - **Toujours gardé chez gps.social**, tout de suite (network.feed_bookmarks, 167) : ce que le
 *   réseau répond ne fait jamais échouer un signet posé. La ligne dit ce qu'il en est sur le réseau.
 * - **Envoyé aussi au réseau** quand la session en a le droit : Bluesky
 *   (`app.bsky.bookmark.createBookmark`, procédure de l'AppView par le PDS), Mastodon
 *   (`POST /api/v1/statuses/:id/bookmark`, `write:bookmarks`). Le droit se lit AVANT d'appeler
 *   le réseau quand on le connaît : Bluesky, les droits gardés avec la session (`tokenSet.scope`) ;
 *   Mastodon, `"next-auth".accounts.scope`.
 * - **YouTube : chez gps.social seulement** (`local_only`).
 * - Retirer : chez nous toujours, sur le réseau quand il y avait été posé (`sent`) ; un réseau muet
 *   (panne, quota) garde le signet pour un nouvel essai (`undoKeepsBookmark`).
 * - On agit sur l'`uri` reçu, comme ♡ ↻ : l'écran choisit le post et/ou son jumeau.
 * - Au journal de « Votre historique » : `bookmark` quand le signet est créé chez nous, `unbookmark`
 *   quand il y est retiré (rien quand il y était déjà, ou n'y était pas). Jamais le texte du post.
 * - La liste relit chaque post au réseau, sans jeton (AppView publique, instance de l'auteur,
 *   oEmbed de YouTube) : on ne garde pas le texte. Un post qui ne se relit plus : `post: null`, et
 *   `unavailable` dit si le réseau le dit supprimé (`removed`) ou n'a pas répondu (`unknown`).
 *   Une vidéo YouTube garde sa vignette (tirée de son identifiant) même sans réponse de YouTube.
 */

const SOURCE = 'FeedBookmark'
const PREVIEW_TIMEOUT_MS = 4_000

type Outcome = {
  status: BookmarkNetworkStatus
  error: string | null
  canReconnect: boolean
  cid?: string | null
  url?: string | null
  author?: string | null
}

function outcomeFromError(error: unknown): Outcome {
  const api = error instanceof ApiError ? error : networkUnavailable('bluesky')
  const status = bookmarkStatusFromError(api.code)
  const canReconnect = status === 'reauth_required' || (status === 'scope_missing' && api.contexte.canReconnect !== false)
  return { status, error: status === 'failed' ? api.code : null, canReconnect }
}

function warn(method: string, userId: string, error: unknown, extra: Record<string, unknown> = {}) {
  if (error instanceof ApiError) return
  logger.logWarning(SOURCE, method, error instanceof Error ? error.message : String(error), userId, extra)
}

// ---------------------------------------------------------------------------------------------
// Lectures publiques (sans jeton) : la liste, et l'auteur d'un signet gardé sans le réseau
// ---------------------------------------------------------------------------------------------

/**
 * Une lecture publique : le corps JSON, ou le statut HTTP du refus (null : pas de réponse —
 * délai, redirection, réseau). Le statut dit « supprimé » (404, 410…) ou « muet » (le reste).
 */
type PublicRead = { ok: true; body: unknown } | { ok: false; status: number | null }

async function publicRead(url: string): Promise<PublicRead> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
    })
    if (!response.ok) return { ok: false, status: response.status }
    const body = await readResponseJson(response)
    return body == null ? { ok: false, status: null } : { ok: true, body }
  } catch {
    return { ok: false, status: null }
  }
}

async function publicJson(url: string): Promise<unknown | null> {
  const read = await publicRead(url)
  return read.ok ? read.body : null
}

/**
 * Les posts Bluesky relus à l'AppView publique, et les `uri` dont elle a répondu : un post absent
 * d'une réponse est supprimé (par son auteur ou la modération, ou son compte a disparu).
 */
async function blueskyPublicPosts(uris: string[]): Promise<{ found: Map<string, unknown>; answered: Set<string> }> {
  const found = new Map<string, unknown>()
  const answered = new Set<string>()
  for (let i = 0; i < uris.length; i += 25) {
    const batch = uris.slice(i, i + 25)
    const params = new URLSearchParams()
    for (const uri of batch) params.append('uris', uri)
    const body = (await publicJson(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?${params.toString()}`)) as { posts?: Array<{ uri?: unknown }> } | null
    if (!body || !Array.isArray(body.posts)) continue
    for (const uri of batch) answered.add(uri)
    for (const post of body.posts) if (typeof post?.uri === 'string') found.set(post.uri, post)
  }
  return { found, answered }
}

/** 404 / 410 : l'instance de l'auteur dit que le statut n'existe plus. */
const MASTODON_REMOVED_STATUSES = new Set([404, 410])

async function mastodonPublicStatus(uri: string): Promise<{ status: unknown; host: string } | 'removed' | null> {
  const location = mastodonStatusLocation(uri)
  if (!location) return null
  try {
    await assertSafeMastodonHost(location.host)
  } catch {
    return null
  }
  const read = await publicRead(`https://${location.host}/api/v1/statuses/${encodeURIComponent(location.id)}`)
  if (read.ok) return { status: read.body, host: location.host }
  return read.status !== null && MASTODON_REMOVED_STATUSES.has(read.status) ? 'removed' : null
}

/**
 * oEmbed de YouTube. 400 et 404 : la vidéo n'existe plus (supprimée, ou d'une chaîne fermée) ;
 * 401 / 403 : elle est privée, ou sa chaîne interdit l'intégration — on ne sait pas, elle garde sa
 * carte. Une absence de réponse (délai, page de consentement, refus des adresses de serveur) :
 * la carte aussi, sans titre.
 */
const YOUTUBE_REMOVED_STATUSES = new Set([400, 404])

async function youtubeOembedRead(uri: string): Promise<PublicRead> {
  return publicRead(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(uri)}`)
}

async function youtubeOembed(uri: string): Promise<unknown | null> {
  const read = await youtubeOembedRead(uri)
  if (!read.ok) logger.logWarning(SOURCE, 'youtubeOembed', `oEmbed de YouTube sans réponse (${read.status ?? 'aucune'})`, undefined, { status: read.status })
  return read.ok ? read.body : null
}

// ---------------------------------------------------------------------------------------------
// Bluesky
// ---------------------------------------------------------------------------------------------

interface BlueskyContext {
  agent: Agent
}

/** La session Bluesky de la personne, si elle a le droit des signets ; lève sinon (ApiError). */
async function blueskyContext(userId: string): Promise<BlueskyContext> {
  const account = await pgAccountRepository.getProviderAccount('bluesky', userId)
  const did = account?.provider_account_id
  if (!did) throw providerMissing('bluesky')
  if (!did.startsWith('did:')) throw reauthRequired('bluesky')

  // Les droits gardés avec la session (vérité après chaque rafraîchissement), sinon ceux du compte.
  const stored = await getStoredBlueskySession(did)
  if (!stored) throw reauthRequired('bluesky')
  const allowed = blueskyScopeAllowsBookmarks(stored?.tokenSet?.scope ?? account?.scope)
  if (allowed === false) {
    throw new ApiError(403, 'ERR_FEED_SCOPE_MISSING', 'Session lacks bookmark scope', { network: 'bluesky', scope: 'rpc:app.bsky.bookmark.createBookmark', canReconnect: true })
  }

  const client = await createBlueskyOAuthClient()
  const session = await client.restore(did)
  if (!session) throw reauthRequired('bluesky')
  return { agent: new Agent(session) }
}

/** Un 403 du PDS sur une procédure de signet = droit absent de la session. */
function blueskyBookmarkError(error: unknown): ApiError {
  const status = Number((error as { status?: unknown } | null)?.status)
  if (status === 403) {
    return new ApiError(403, 'ERR_FEED_SCOPE_MISSING', 'Session lacks bookmark scope', { network: 'bluesky', scope: 'rpc:app.bsky.bookmark.createBookmark', canReconnect: true })
  }
  return blueskyError(error)
}

async function blueskySend(userId: string, uri: string): Promise<Outcome> {
  try {
    const { agent } = await blueskyContext(userId)
    const { data } = await agent.getPosts({ uris: [uri] })
    const post = data.posts.find((candidate) => candidate.uri === uri)
    if (!post) throw postNotFound('bluesky')
    const handle = typeof post.author?.handle === 'string' ? post.author.handle : null
    // Déjà en signet sur Bluesky (ici ou ailleurs) : rien à créer.
    if (post.viewer?.bookmarked !== true) {
      await agent.app.bsky.bookmark.createBookmark({ uri, cid: post.cid })
    }
    return { status: 'sent', error: null, canReconnect: false, cid: post.cid, author: handle, url: blueskyPostUrl(uri, handle) }
  } catch (error) {
    warn('bluesky', userId, error)
    const outcome = outcomeFromError(blueskyBookmarkError(error))
    // Gardé sans le réseau : l'auteur et le cid se lisent quand même, sans jeton.
    const post = (await blueskyPublicPosts([uri])).found.get(uri) as { cid?: unknown; author?: { handle?: unknown } } | undefined
    const handle = typeof post?.author?.handle === 'string' ? post.author.handle : null
    return { ...outcome, cid: typeof post?.cid === 'string' ? post.cid : null, author: handle, url: blueskyPostUrl(uri, handle) }
  }
}

/** Lève une ApiError quand le réseau n'a pas pu retirer le signet. */
async function blueskyRemove(userId: string, uri: string): Promise<void> {
  try {
    const { agent } = await blueskyContext(userId)
    await agent.app.bsky.bookmark.deleteBookmark({ uri })
  } catch (error) {
    warn('bluesky', userId, error, { undo: true })
    throw blueskyBookmarkError(error)
  }
}

// ---------------------------------------------------------------------------------------------
// Mastodon
// ---------------------------------------------------------------------------------------------

interface MastodonContext {
  origin: string
  host: string
  headers: Record<string, string>
}

async function mastodonContext(userId: string): Promise<MastodonContext> {
  const account = await pgAccountRepository.getProviderAccount('mastodon', userId)
  if (!account) throw providerMissing('mastodon')
  const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId)
  const host = bareHost(socialAccounts.find((social) => social.provider === 'mastodon')?.instance)
  if (!host) throw providerMissing('mastodon')
  if (!account.access_token) throw reauthRequired('mastodon')
  // Connexion d'avant les signets : sans `write:bookmarks`, sans appeler l'instance.
  if (!mastodonScopeAllows(account.scope, MASTODON_BOOKMARK_SCOPE)) throw await scopeMissing(host, MASTODON_BOOKMARK_SCOPE)
  try {
    await assertSafeMastodonHost(host)
  } catch {
    throw networkUnavailable('mastodon')
  }
  return { origin: `https://${host}`, host, headers: { Authorization: `Bearer ${account.access_token}`, Accept: 'application/json' } }
}

/** Le statut, tel que le connaît l'instance de la personne (l'identifiant est local à chaque instance). */
async function mastodonFind(context: MastodonContext, uri: string): Promise<MastodonSearchStatus & { id: string | number }> {
  const search = new URLSearchParams({ q: uri, resolve: 'true', type: 'statuses', limit: '5' })
  const found = await mastodonFetch(`${context.origin}/api/v2/search?${search.toString()}`, { headers: context.headers })
  throwForMastodonStatus(found)
  if (found.status === 403) throw await scopeMissing(context.host, 'read:search')
  if (!found.ok) throw networkUnavailable('mastodon')
  const body = (await readResponseJson(found).catch(() => null)) as { statuses?: MastodonSearchStatus[] } | null
  const status = (body?.statuses ?? []).find((candidate) => sameMastodonStatus(candidate, uri))
  if (!status || (typeof status.id !== 'string' && typeof status.id !== 'number')) throw await diagnoseMissingStatus(uri, context.host)
  return status as MastodonSearchStatus & { id: string | number }
}

async function mastodonVerb(context: MastodonContext, id: string | number, verb: 'bookmark' | 'unbookmark'): Promise<void> {
  const done = await mastodonFetch(`${context.origin}/api/v1/statuses/${encodeURIComponent(String(id))}/${verb}`, { method: 'POST', headers: context.headers })
  throwForMastodonStatus(done)
  if (done.status === 403) {
    const refusal = (await readResponseJson(done).catch(() => null)) as { error?: unknown } | null
    if (typeof refusal?.error === 'string' && refusal.error.toLowerCase().includes('scope')) throw await scopeMissing(context.host, MASTODON_BOOKMARK_SCOPE)
    throw postNotFound('mastodon')
  }
  if (done.status === 404 || done.status === 422) throw postNotFound('mastodon')
  if (!done.ok) throw networkUnavailable('mastodon')
}

async function mastodonSend(userId: string, uri: string): Promise<Outcome> {
  try {
    const context = await mastodonContext(userId)
    const status = await mastodonFind(context, uri)
    if (status.bookmarked !== true) await mastodonVerb(context, status.id, 'bookmark')
    return {
      status: 'sent',
      error: null,
      canReconnect: false,
      url: typeof status.url === 'string' && status.url ? status.url : null,
      author: mastodonAuthor(status.account?.acct, context.host) ?? mastodonAuthorFromUri(uri),
    }
  } catch (error) {
    warn('mastodon', userId, error)
    return { ...outcomeFromError(error), url: null, author: mastodonAuthorFromUri(uri) }
  }
}

async function mastodonRemove(userId: string, uri: string): Promise<void> {
  try {
    const context = await mastodonContext(userId)
    const status = await mastodonFind(context, uri)
    if (status.bookmarked !== false) await mastodonVerb(context, status.id, 'unbookmark')
  } catch (error) {
    warn('mastodon', userId, error, { undo: true })
    throw error instanceof ApiError ? error : networkUnavailable('mastodon')
  }
}

// ---------------------------------------------------------------------------------------------

async function send(userId: string, platform: BookmarkPlatform, uri: string): Promise<Outcome> {
  if (platform === 'youtube') {
    const oembed = (await youtubeOembed(uri)) as { author_name?: unknown } | null
    const author = typeof oembed?.author_name === 'string' && oembed.author_name.trim() ? oembed.author_name.trim() : null
    return { status: 'local_only', error: null, canReconnect: false, url: uri, author }
  }
  return platform === 'bluesky' ? blueskySend(userId, uri) : mastodonSend(userId, uri)
}

function rowResponse(row: DBFeedBookmark, canReconnect: boolean): FeedBookmarkResponse {
  return {
    platform: row.platform,
    uri: row.uri,
    bookmarked: true,
    network: row.network_status,
    code: bookmarkStatusCode(row.network_status, row.network_error),
    canReconnect,
  }
}

type Relu = { post: FeedBookmarkPreview | null; unavailable: BookmarkUnavailable | null }

function relu(post: FeedBookmarkPreview | null, removed = false): Relu {
  return post ? { post, unavailable: null } : { post: null, unavailable: removed ? 'removed' : 'unknown' }
}

/** Le post relu au réseau, ou pourquoi il ne l'est pas (27/11 : supprimé ≠ réseau muet). */
async function preview(row: DBFeedBookmark, bluesky: { found: Map<string, unknown>; answered: Set<string> }): Promise<Relu> {
  if (row.platform === 'bluesky') {
    if (bluesky.found.has(row.uri)) return relu(blueskyPreview(bluesky.found.get(row.uri)))
    return relu(null, bluesky.answered.has(row.uri))
  }
  if (row.platform === 'mastodon') {
    const found = await mastodonPublicStatus(row.uri)
    if (found === 'removed') return relu(null, true)
    return relu(found ? mastodonPreview(found.status, found.host) : null)
  }
  const read = await youtubeOembedRead(row.uri)
  if (!read.ok && read.status !== null && YOUTUBE_REMOVED_STATUSES.has(read.status)) return relu(null, true)
  if (!read.ok) logger.logWarning(SOURCE, 'preview', `oEmbed de YouTube sans réponse (${read.status ?? 'aucune'})`, undefined, { status: read.status })
  return relu(youtubePreview(read.ok ? read.body : null, row.uri, row.author))
}

/** Le droit d'aujourd'hui, par réseau, sans appeler le réseau (ce que la liste propose d'envoyer). */
async function rightsOf(userId: string): Promise<BookmarkRights> {
  const read = async (platform: FeedPlatform): Promise<BookmarkRights[FeedPlatform]> => {
    try {
      const account = await pgAccountRepository.getProviderAccount(platform, userId)
      if (!account) return 'not_linked'
      if (platform === 'mastodon') {
        if (!account.access_token) return 'reauth_required'
        return mastodonScopeAllows(account.scope, MASTODON_BOOKMARK_SCOPE) ? 'ok' : 'scope_missing'
      }
      const did = account.provider_account_id
      if (!did?.startsWith('did:')) return 'reauth_required'
      const stored = await getStoredBlueskySession(did)
      if (!stored) return 'reauth_required'
      const allowed = blueskyScopeAllowsBookmarks(stored?.tokenSet?.scope ?? account.scope)
      return allowed === null ? 'unknown' : allowed ? 'ok' : 'scope_missing'
    } catch {
      return 'unknown'
    }
  }
  const [bluesky, mastodon] = await Promise.all([read('bluesky'), read('mastodon')])
  return { bluesky, mastodon }
}

export const feedBookmarkService = {
  /**
   * Poser (ou retirer, `undo`) un signet. Poser rend toujours 200 dès qu'il est gardé chez nous ;
   * retirer lève une ApiError seulement quand le réseau, muet, n'a pas pu l'enlever (le signet est
   * alors gardé, pour un nouvel essai).
   */
  async perform(userId: string, platform: BookmarkPlatform, uri: string, undo = false): Promise<FeedBookmarkResponse> {
    const existing = await pgFeedBookmarksRepository.get(userId, uri)

    if (undo) {
      if (!existing) return { platform, uri, bookmarked: false, network: null, code: null, canReconnect: false }
      if (existing.network_status === 'sent' && existing.platform !== 'youtube') {
        try {
          if (existing.platform === 'bluesky') await blueskyRemove(userId, uri)
          else await mastodonRemove(userId, uri)
        } catch (error) {
          const code = error instanceof ApiError ? error.code : 'ERR_FEED_NETWORK_UNAVAILABLE'
          if (undoKeepsBookmark(code)) throw error
          // Le réseau n'y peut plus rien (compte délié, session perdue, post supprimé) : retiré chez nous.
        }
      }
      const removed = await pgFeedBookmarksRepository.remove(userId, uri)
      if (removed) {
        await recordMemberHistory({ userId, kind: 'unbookmark', platform: removed.platform, uri, url: removed.url, author: removed.author })
      }
      return { platform, uri, bookmarked: false, network: null, code: null, canReconnect: false }
    }

    // Déjà posé sur le réseau : rien à refaire.
    if (existing?.network_status === 'sent' || existing?.network_status === 'local_only') return rowResponse(existing, false)

    const outcome = await send(userId, platform, uri)
    const row = await pgFeedBookmarksRepository.upsert({
      userId,
      uri,
      platform,
      url: outcome.url ?? null,
      cid: outcome.cid ?? null,
      author: outcome.author ?? null,
      status: outcome.status,
      error: outcome.error,
    })
    if (!existing) {
      await recordMemberHistory({ userId, kind: 'bookmark', platform, uri, url: row.url, author: row.author })
    }
    return rowResponse(row, outcome.canReconnect)
  },

  /** La liste des Réglages, chaque post relu au réseau. */
  async list(userId: string, after: { at: string; uri: string } | null): Promise<FeedBookmarksResponse> {
    const rows = await pgFeedBookmarksRepository.page(userId, BOOKMARKS_PAGE_SIZE, after)
    const pageRows = rows.slice(0, BOOKMARKS_PAGE_SIZE)
    const last = pageRows[pageRows.length - 1]
    const [bluesky, counts, rights] = await Promise.all([
      blueskyPublicPosts(pageRows.filter((row) => row.platform === 'bluesky').map((row) => row.uri)),
      pgFeedBookmarksRepository.pendingCounts(userId, BOOKMARK_PENDING_STATUSES),
      rightsOf(userId),
    ])
    const bookmarks: FeedBookmarkEntry[] = await Promise.all(
      pageRows.map(async (row) => ({
        platform: row.platform,
        uri: row.uri,
        url: row.url ?? (row.platform === 'youtube' ? row.uri : null),
        author: row.author,
        bookmarkedAt: new Date(row.created_at).toISOString(),
        network: row.network_status,
        code: bookmarkStatusCode(row.network_status, row.network_error),
        ...(await preview(row, bluesky).catch((): Relu => ({ post: null, unavailable: 'unknown' }))),
      })),
    )
    return {
      bookmarks,
      nextCursor: rows.length > BOOKMARKS_PAGE_SIZE && last ? encodeBookmarkCursor(new Date(last.created_at), last.uri) : null,
      pending: { bluesky: counts.bluesky ?? 0, mastodon: counts.mastodon ?? 0 },
      rights,
    }
  },

  /**
   * Rejoue l'envoi des signets en attente d'un réseau (après une reconnexion), par lot. S'arrête
   * au premier signet que le réseau refuse pour une raison qui vaut pour tous (droit, session).
   */
  async sendPending(userId: string, platform: FeedPlatform): Promise<FeedBookmarksSendResponse> {
    const rows = await pgFeedBookmarksRepository.pendingFor(userId, platform, BOOKMARK_PENDING_STATUSES, BOOKMARKS_SEND_BATCH)
    let sent = 0
    let code: string | null = null
    for (const row of rows) {
      const outcome = await send(userId, platform, row.uri)
      await pgFeedBookmarksRepository.upsert({
        userId,
        uri: row.uri,
        platform,
        url: outcome.url ?? null,
        cid: outcome.cid ?? null,
        author: outcome.author ?? null,
        status: outcome.status,
        error: outcome.error,
      })
      if (outcome.status === 'sent') {
        sent += 1
        continue
      }
      code = bookmarkStatusCode(outcome.status, outcome.error)
      if (outcome.status !== 'failed' || outcome.error === 'ERR_FEED_NETWORK_RATE_LIMITED') break
    }
    const counts = await pgFeedBookmarksRepository.pendingCounts(userId, BOOKMARK_PENDING_STATUSES)
    return { platform, sent, remaining: counts[platform] ?? 0, code }
  },
}
