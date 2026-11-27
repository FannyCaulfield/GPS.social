import { describe, expect, it } from 'vitest'
import { BLUESKY_REQUESTED_SCOPE, blueskyScopeAllowsBookmarks } from '@/lib/auth/bluesky-scopes'
import { MASTODON_APP_SCOPES, MASTODON_BOOKMARK_SCOPE, mastodonScopeAllows } from '@/lib/v3/mastodonScopes'
import type { FeedPost } from '@/lib/types/feed'
import { appendBookmarks, applyBookmark, bookmarkNotice, bookmarkStatusKey, isBookmarked, planBookmark } from '@/lib/v3/feedBookmarkScreen'
import {
  FeedBookmarkBodySchema,
  blueskyPreview,
  bookmarkStatusCode,
  bookmarkStatusFromError,
  decodeBookmarkCursor,
  encodeBookmarkCursor,
  feedBookmarkUris,
  mastodonAuthorFromUri,
  mastodonPreview,
  mastodonStatusLocation,
  undoKeepsBookmark,
  withBookmarkStates,
  youtubePreview,
} from '@/lib/v3/feedBookmarks'

/** Les signets (26/11/2026) — règles pures : droits, corps, curseur, états, adresses, relecture. */

const AT_URI = 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/3lpost'
const STATUS_URL = 'https://mamot.fr/@mediapart/113000000000000042'
const VIDEO_URL = 'https://www.youtube.com/watch?v=abcdefghijk'

describe('droits des signets', () => {
  it('Bluesky : les deux procédures de l’AppView sont demandées, et lues dans les droits d’une session', () => {
    expect(BLUESKY_REQUESTED_SCOPE).toContain('rpc:app.bsky.bookmark.createBookmark?aud=did:web:api.bsky.app%23bsky_appview')
    expect(BLUESKY_REQUESTED_SCOPE).toContain('rpc:app.bsky.bookmark.deleteBookmark?aud=did:web:api.bsky.app%23bsky_appview')
    expect(blueskyScopeAllowsBookmarks(BLUESKY_REQUESTED_SCOPE)).toBe(true)
    expect(blueskyScopeAllowsBookmarks('atproto transition:generic')).toBe(true)
    // Rendu par le serveur avec `#` décodé : même droit.
    expect(blueskyScopeAllowsBookmarks('atproto rpc:app.bsky.bookmark.createBookmark?aud=did:web:api.bsky.app#bsky_appview rpc:app.bsky.bookmark.deleteBookmark?aud=did:web:api.bsky.app#bsky_appview')).toBe(true)
    // Une session d'avant les signets, ou à moitié.
    expect(blueskyScopeAllowsBookmarks('atproto repo:app.bsky.feed.like?action=create')).toBe(false)
    expect(blueskyScopeAllowsBookmarks('atproto rpc:app.bsky.bookmark.createBookmark?aud=x')).toBe(false)
    expect(blueskyScopeAllowsBookmarks(undefined)).toBeNull()
    expect(blueskyScopeAllowsBookmarks('')).toBeNull()
  })

  it('Mastodon : write:bookmarks demandé ; `write` le couvre ; les droits d’avant non', () => {
    expect(MASTODON_APP_SCOPES.split(' ')).toContain(MASTODON_BOOKMARK_SCOPE)
    expect(mastodonScopeAllows('read write', MASTODON_BOOKMARK_SCOPE)).toBe(true)
    expect(mastodonScopeAllows('read write:follows write:statuses write:media write:favourites', MASTODON_BOOKMARK_SCOPE)).toBe(false)
  })
})

describe('corps de POST /api/contents/bookmark', () => {
  it('un post Bluesky, Mastodon ou une vidéo YouTube ; rien d’autre', () => {
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI }).success).toBe(true)
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'mastodon', uri: STATUS_URL, undo: true }).success).toBe(true)
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'youtube', uri: VIDEO_URL }).success).toBe(true)
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'youtube', uri: 'https://youtu.be/abcdefghijk' }).success).toBe(false)
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'bluesky', uri: STATUS_URL }).success).toBe(false)
    expect(FeedBookmarkBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, extra: 1 }).success).toBe(false)
  })
})

describe('curseur de la liste', () => {
  it('aller-retour, sans `=` ; refuse ce qui n’en est pas un', () => {
    const cursor = encodeBookmarkCursor(new Date('2026-11-26T10:00:00.000Z'), VIDEO_URL)
    expect(cursor).not.toMatch(/[=+/]/)
    expect(decodeBookmarkCursor(cursor)).toEqual({ at: '2026-11-26T10:00:00.000Z', uri: VIDEO_URL })
    expect(decodeBookmarkCursor(undefined)).toBeNull()
    expect(decodeBookmarkCursor('abc')).toBe('invalid')
    expect(decodeBookmarkCursor('a=b')).toBe('invalid')
  })
})

describe('états d’un signet', () => {
  it('le code de chaque état, et l’état tiré d’une erreur du réseau', () => {
    expect(bookmarkStatusCode('sent', null)).toBeNull()
    expect(bookmarkStatusCode('local_only', null)).toBeNull()
    expect(bookmarkStatusCode('scope_missing', null)).toBe('ERR_FEED_SCOPE_MISSING')
    expect(bookmarkStatusCode('failed', 'ERR_FEED_POST_NOT_FOUND')).toBe('ERR_FEED_POST_NOT_FOUND')
    expect(bookmarkStatusCode('failed', null)).toBe('ERR_FEED_NETWORK_UNAVAILABLE')
    expect(bookmarkStatusFromError('ERR_AUTH_REAUTH_REQUIRED')).toBe('reauth_required')
    expect(bookmarkStatusFromError('ERR_FEED_NETWORK_RATE_LIMITED')).toBe('failed')
  })

  it('retirer : seul un réseau muet garde le signet', () => {
    expect(undoKeepsBookmark('ERR_FEED_NETWORK_UNAVAILABLE')).toBe(true)
    expect(undoKeepsBookmark('ERR_FEED_NETWORK_RATE_LIMITED')).toBe(true)
    expect(undoKeepsBookmark('ERR_FEED_POST_NOT_FOUND')).toBe(false)
    expect(undoKeepsBookmark('ERR_AUTH_PROVIDER_MISSING')).toBe(false)
    expect(undoKeepsBookmark('ERR_FEED_SCOPE_MISSING')).toBe(false)
  })
})

describe('adresses Mastodon', () => {
  it('hôte, identifiant et compte, des deux formes d’adresse', () => {
    expect(mastodonStatusLocation(STATUS_URL)).toEqual({ host: 'mamot.fr', id: '113000000000000042', account: 'mediapart' })
    expect(mastodonStatusLocation('https://piaille.fr/users/fanny/statuses/42')).toEqual({ host: 'piaille.fr', id: '42', account: 'fanny' })
    expect(mastodonStatusLocation('http://mamot.fr/@x/1')).toBeNull()
    expect(mastodonAuthorFromUri(STATUS_URL)).toBe('mediapart@mamot.fr')
    expect(mastodonAuthorFromUri('https://mamot.fr/@x@autre.social/1')).toBe('x@autre.social')
  })
})

describe('ce que la liste relit', () => {
  it('Bluesky : auteur, texte, première image ; jamais une adresse http', () => {
    expect(blueskyPreview({
      author: { handle: 'a.bsky.social', displayName: 'A', avatar: 'http://x/a.jpg' },
      record: { text: 'Salut', createdAt: '2026-11-26T09:00:00Z' },
      embed: { images: [{ thumb: 'https://cdn.bsky.app/t.jpg', alt: 'chat' }] },
    })).toEqual({ displayName: 'A', handle: 'a.bsky.social', avatarUrl: null, text: 'Salut', createdAt: '2026-11-26T09:00:00Z', media: { url: 'https://cdn.bsky.app/t.jpg', alt: 'chat', type: null } })
  })

  it('Mastodon : HTML nettoyé, compte complété de l’instance', () => {
    const preview = mastodonPreview({ content: '<p>Un</p><p>Deux</p>', account: { acct: 'mediapart', display_name: 'Mediapart' } }, 'mamot.fr')
    expect(preview).toMatchObject({ text: 'Un\n\nDeux', handle: 'mediapart@mamot.fr', displayName: 'Mediapart', media: null })
  })

  it('YouTube : titre et chaîne ; sans titre, rien', () => {
    const video = 'https://www.youtube.com/watch?v=abcdefghijk'
    expect(youtubePreview({ title: 'Vidéo', author_name: 'Chaîne', thumbnail_url: 'https://i.ytimg.com/x.jpg' }, video)).toMatchObject({ text: 'Vidéo', displayName: 'Chaîne', media: { url: 'https://i.ytimg.com/x.jpg', type: 'video/youtube' } })
    // Sans réponse de YouTube : la vignette de l'identifiant, la chaîne gardée au signet, pas de titre.
    expect(youtubePreview(null, video, 'CNRS')).toEqual({ displayName: 'CNRS', handle: null, avatarUrl: null, text: '', createdAt: null, media: { url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', alt: null, type: 'video/youtube' } })
    // Une adresse qui n'est pas une vidéo, sans oEmbed : rien à montrer.
    expect(youtubePreview(null, 'https://www.youtube.com/@cnrs')).toBeNull()
  })
})

describe('le feed', () => {
  const post = (uri: string, twin: string | null): FeedPost => ({
    platform: 'bluesky', uri, url: 'https://bsky.app/x', handle: 'h', displayName: null, avatarUrl: null, text: '', createdAt: '2026-11-26T09:00:00Z',
    likes: 0, reposts: 0, replies: 0, media: [], actions: { liked: false, reposted: false },
    twin: twin ? { platform: 'mastodon', uri: twin, url: twin, actions: { liked: false, reposted: false } } : null,
  })
  const video: FeedPost = {
    platform: 'youtube', uri: VIDEO_URL, url: VIDEO_URL, handle: '', displayName: 'C', avatarUrl: null, text: 'T', createdAt: '2026-11-26T09:00:00Z',
    likes: 0, reposts: 0, replies: 0, media: [], actions: { liked: false, reposted: false }, twin: null, author: null, authorKey: null, views: null, channelHandle: null,
  }

  it('lit l’état des posts, des jumeaux et des vidéos, et le pose sur chacun', () => {
    expect(feedBookmarkUris([post(AT_URI, STATUS_URL), video])).toEqual([AT_URI, STATUS_URL, VIDEO_URL])
    const [p, v] = withBookmarkStates([post(AT_URI, STATUS_URL), video], new Set([STATUS_URL, VIDEO_URL]))
    expect(p.bookmarked).toBe(false)
    expect(p.platform !== 'youtube' && p.twin?.bookmarked).toBe(true)
    expect(v.bookmarked).toBe(true)
  })
})

describe('le bouton signet à l’écran', () => {
  const base = {
    url: 'https://x', handle: 'h', displayName: null, avatarUrl: null, text: '', createdAt: '2026-11-26T09:00:00Z',
    likes: 0, reposts: 0, replies: 0, media: [], actions: { liked: false, reposted: false },
  }
  const withTwin = (bookmarked = false, twinBookmarked = false): FeedPost => ({
    ...base, platform: 'bluesky', uri: AT_URI, bookmarked,
    twin: { platform: 'mastodon', uri: STATUS_URL, url: STATUS_URL, actions: { liked: false, reposted: false }, bookmarked: twinBookmarked },
  })
  const video: FeedPost = { ...base, platform: 'youtube', uri: VIDEO_URL, twin: null, author: null, authorKey: null, views: null, channelHandle: null }
  const both = { bluesky: true, mastodon: true }
  const none = { bluesky: false, mastodon: false }

  it('plein si le post ou son jumeau est en signet', () => {
    expect(isBookmarked(withTwin())).toBe(false)
    expect(isBookmarked(withTwin(false, true))).toBe(true)
    expect(isBookmarked({ ...video, bookmarked: true })).toBe(true)
  })

  it('poser : le post et son jumeau sur les réseaux liés ; aucun réseau lié → le post seul, jamais « Connecter »', () => {
    expect(planBookmark(withTwin(), both)).toEqual({ undo: false, targets: [
      { platform: 'bluesky', uri: AT_URI, source: 'post' },
      { platform: 'mastodon', uri: STATUS_URL, source: 'twin' },
    ] })
    expect(planBookmark(withTwin(), { bluesky: false, mastodon: true }).targets).toEqual([{ platform: 'mastodon', uri: STATUS_URL, source: 'twin' }])
    expect(planBookmark(withTwin(), none).targets).toEqual([{ platform: 'bluesky', uri: AT_URI, source: 'post' }])
    expect(planBookmark(video, none)).toEqual({ undo: false, targets: [{ platform: 'youtube', uri: VIDEO_URL, source: 'post' }] })
  })

  it('retirer : partout où il est, lié ou non', () => {
    expect(planBookmark(withTwin(false, true), none)).toEqual({ undo: true, targets: [{ platform: 'mastodon', uri: STATUS_URL, source: 'twin' }] })
    expect(planBookmark({ ...video, bookmarked: true }, none).undo).toBe(true)
  })

  it('pose l’état sur le post ou le jumeau', () => {
    const post = applyBookmark(withTwin(), 'twin', true)
    expect(post.platform !== 'youtube' && post.twin?.bookmarked).toBe(true)
    expect(applyBookmark(video, 'post', true).bookmarked).toBe(true)
  })

  it('ce qu’on dit après : se reconnecter d’abord, puis un réseau muet ; rien pour YouTube, un réseau pas lié ou le Fediverse', () => {
    const r = (platform: any, network: any, canReconnect = false, code: string | null = null) => ({ platform, network, code, canReconnect })
    expect(bookmarkNotice([r('bluesky', 'sent'), r('mastodon', 'scope_missing', true, 'ERR_FEED_SCOPE_MISSING')])).toEqual({ kind: 'reconnect', network: 'mastodon', code: 'ERR_FEED_SCOPE_MISSING' })
    expect(bookmarkNotice([r('bluesky', 'failed', false, 'ERR_FEED_NETWORK_UNAVAILABLE')])).toEqual({ kind: 'failed', network: 'bluesky', code: 'ERR_FEED_NETWORK_UNAVAILABLE' })
    expect(bookmarkNotice([r('youtube', 'local_only'), r('bluesky', 'not_linked'), r('mastodon', 'scope_missing', false)])).toBeNull()
  })

  it('la liste : où en est chaque signet, et une page de plus sans doublon', () => {
    expect(bookmarkStatusKey({ platform: 'youtube', network: 'local_only' })).toBe('localOnly')
    expect(bookmarkStatusKey({ platform: 'bluesky', network: 'sent' })).toBe('sent')
    expect(bookmarkStatusKey({ platform: 'mastodon', network: 'scope_missing' })).toBe('notSent')
    expect(bookmarkStatusKey({ platform: 'mastodon', network: 'not_linked' })).toBe('notLinked')
    const e = (uri: string) => ({ platform: 'bluesky' as const, uri, url: null, author: null, bookmarkedAt: '2026-11-26T09:00:00Z', network: 'sent' as const, code: null, post: null })
    expect(appendBookmarks([e('a'), e('b')], [e('b'), e('c')]).map((x) => x.uri)).toEqual(['a', 'b', 'c'])
  })
})
