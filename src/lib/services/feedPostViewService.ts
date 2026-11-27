import { ApiError } from '@/lib/api-errors'
import { readResponseJson } from '@/lib/security/boundedResponse'
import { networkUnavailable } from '@/lib/services/feedActionService'
import { withViewerStates } from '@/lib/services/feedService'
import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import { mastodonStatusLocation } from '@/lib/v3/feedBookmarks'
import { blueskyPostRef, blueskyViewToFeedPost, mastodonStatusToFeedPost, postRefNetwork, type PostViewResponse } from '@/lib/v3/postView'

/**
 * La fiche d'un post (27/11/2026) : le post relu au réseau, sans jeton — AppView publique de
 * Bluesky, instance de l'auteur pour Mastodon (après la garde d'adresses) — puis l'état ♡ ↻ et
 * signet de la personne. Rien n'est gardé. Règles : `src/lib/v3/postView.ts`.
 */

const TIMEOUT_MS = 4_000
const APPVIEW = 'https://public.api.bsky.app/xrpc'

type Read = { ok: true; body: unknown } | { ok: false; status: number | null }

async function read(url: string): Promise<Read> {
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) return { ok: false, status: response.status }
    const body = await readResponseJson(response)
    return body == null ? { ok: false, status: null } : { ok: true, body }
  } catch {
    return { ok: false, status: null }
  }
}

const notFound = (network: 'bluesky' | 'mastodon') => new ApiError(404, 'ERR_FEED_POST_NOT_FOUND', 'Post not found', { network })

async function viewBluesky(ref: string): Promise<Omit<PostViewResponse, 'post'> & { post: PostViewResponse['post'] }> {
  const parsed = blueskyPostRef(ref)!
  let did = parsed.actor
  if (!did.startsWith('did:')) {
    const resolved = await read(`${APPVIEW}/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(did)}`)
    if (!resolved.ok) {
      if (resolved.status === 400 || resolved.status === 404) throw notFound('bluesky')
      throw networkUnavailable('bluesky')
    }
    const value = (resolved.body as { did?: unknown }).did
    if (typeof value !== 'string' || !value.startsWith('did:')) throw notFound('bluesky')
    did = value
  }
  const uri = `at://${did}/app.bsky.feed.post/${parsed.rkey}`
  const url = `https://bsky.app/profile/${encodeURIComponent(parsed.actor)}/post/${encodeURIComponent(parsed.rkey)}`
  const found = await read(`${APPVIEW}/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`)
  if (!found.ok) throw networkUnavailable('bluesky')
  const view = ((found.body as { posts?: unknown[] }).posts ?? []).find((post) => (post as { uri?: unknown })?.uri === uri)
  if (!view) return { post: null, unavailable: 'removed', url, network: 'bluesky' }
  const post = blueskyViewToFeedPost(view)
  if (post === 'restricted') return { post: null, unavailable: 'restricted', url, network: 'bluesky' }
  if (!post) throw notFound('bluesky')
  return { post, unavailable: null, url: post.url, network: 'bluesky' }
}

async function viewMastodon(ref: string): Promise<PostViewResponse> {
  const location = mastodonStatusLocation(ref)!
  try {
    await assertSafeMastodonHost(location.host)
  } catch {
    throw notFound('mastodon')
  }
  const found = await read(`https://${location.host}/api/v1/statuses/${encodeURIComponent(location.id)}`)
  if (!found.ok) {
    if (found.status === 404 || found.status === 410) return { post: null, unavailable: 'removed', url: ref, network: 'mastodon' }
    if (found.status === 401 || found.status === 403) return { post: null, unavailable: 'restricted', url: ref, network: 'mastodon' }
    throw networkUnavailable('mastodon')
  }
  const post = mastodonStatusToFeedPost(found.body, location.host)
  if (post === 'restricted') return { post: null, unavailable: 'restricted', url: ref, network: 'mastodon' }
  if (!post) throw notFound('mastodon')
  return { post, unavailable: null, url: post.url, network: 'mastodon' }
}

export const feedPostViewService = {
  /** `ref` : at-uri, adresse bsky.app, ou adresse d'un statut Mastodon (déjà décodée de l'URL). */
  async read(userId: string, ref: string): Promise<PostViewResponse> {
    const network = postRefNetwork(ref)
    if (!network) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Not a post address')
    const view = network === 'bluesky' ? await viewBluesky(ref) : await viewMastodon(ref)
    if (!view.post) return view
    const [post] = await withViewerStates(userId, [view.post])
    return { ...view, post: post && post.platform !== 'youtube' ? post : view.post }
  },
}
