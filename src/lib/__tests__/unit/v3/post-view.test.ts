import { describe, expect, it } from 'vitest'
import { blueskyPostRef, blueskyViewToFeedPost, decodePostId, encodePostId, mastodonStatusToFeedPost, postPagePath, postRefNetwork } from '@/lib/v3/postView'

/** La fiche d'un post, `/app/post/<id>` (27/11). */
const AT = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const MASTO = 'https://piaille.fr/users/flora/statuses/113000000000000042'

describe('la fiche d’un post (27/11)', () => {
  it('l’identifiant d’URL : base64url sans « = » ni « -- », aller-retour exact (accents compris)', () => {
    for (const ref of [AT, MASTO, 'https://mamot.fr/@élodie/1234567']) {
      const id = encodePostId(ref)
      expect(id).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(id).not.toContain('=')
      expect(decodePostId(id)).toBe(ref)
    }
    expect(decodePostId('pas=valide')).toBeNull()
    expect(decodePostId('abc')).toBeNull()
  })

  it('les adresses : at-uri et bsky.app → Bluesky ; un statut → Mastodon ; YouTube, X : rien', () => {
    expect(blueskyPostRef(AT)).toEqual({ actor: 'did:plc:abcdefghijklmnopqrstuvwx', rkey: '3lpost' })
    expect(blueskyPostRef('https://bsky.app/profile/ldh.bsky.social/post/3lpost')).toEqual({ actor: 'ldh.bsky.social', rkey: '3lpost' })
    expect(postRefNetwork(AT)).toBe('bluesky')
    expect(postRefNetwork(MASTO)).toBe('mastodon')
    expect(postRefNetwork('https://mastodon.social/@flora/113000000000000042')).toBe('mastodon')
    expect(postRefNetwork('https://www.youtube.com/watch?v=abcdefghijk')).toBeNull()
    expect(postRefNetwork('https://x.com/flora/status/123')).toBeNull()
    expect(postPagePath(AT)).toBe(`/app/post/${encodePostId(AT)}`)
    expect(postPagePath('https://www.youtube.com/watch?v=abcdefghijk')).toBeNull()
    expect(postPagePath(null)).toBeNull()
  })

  it('Bluesky : la carte du feed, images, compteurs ; ce que le feed ne montre pas → restricted', () => {
    const view = {
      uri: AT,
      author: { handle: 'ldh.bsky.social', displayName: 'LDH', avatar: 'https://cdn.bsky.app/a.jpg' },
      record: { text: 'Bonjour', createdAt: '2026-11-27T09:00:00Z' },
      likeCount: 3, repostCount: 1, replyCount: 2,
      embed: { images: [{ fullsize: 'https://cdn.bsky.app/i.jpg', alt: 'Une image' }] },
    }
    expect(blueskyViewToFeedPost(view)).toMatchObject({
      platform: 'bluesky', uri: AT, url: 'https://bsky.app/profile/ldh.bsky.social/post/3lpost', handle: 'ldh.bsky.social',
      text: 'Bonjour', likes: 3, reposts: 1, replies: 2, media: [{ url: 'https://cdn.bsky.app/i.jpg', alt: 'Une image' }], twin: null,
    })
    expect(blueskyViewToFeedPost({ ...view, author: { ...view.author, labels: [{ val: '!no-unauthenticated' }] } })).toBe('restricted')
    expect(blueskyViewToFeedPost({ ...view, labels: [{ val: 'porn' }] })).toBe('restricted')
    expect(blueskyViewToFeedPost({ uri: 'https://pas-une-at-uri' })).toBeNull()
  })

  it('Mastodon : HTML nettoyé, public et non listé ; sensible, avertissement, privé → restricted', () => {
    const status = {
      uri: MASTO, url: 'https://piaille.fr/@flora/113000000000000042', content: '<p>Un &amp; deux</p>', created_at: '2026-11-27T09:00:00Z',
      visibility: 'public', sensitive: false, spoiler_text: '', favourites_count: 4, reblogs_count: 0, replies_count: 1,
      account: { acct: 'flora', display_name: 'Flora' }, media_attachments: [],
    }
    // La clé du service (l'adresse web), pas l'uri ActivityPub : ses réponses se lisent par elle.
    expect(mastodonStatusToFeedPost(status, 'piaille.fr')).toMatchObject({ platform: 'mastodon', uri: 'https://piaille.fr/@flora/113000000000000042', handle: 'flora@piaille.fr', text: 'Un & deux', likes: 4, replies: 1 })
    expect(mastodonStatusToFeedPost({ ...status, url: null }, 'piaille.fr')).toMatchObject({ uri: MASTO })
    expect(mastodonStatusToFeedPost({ ...status, visibility: 'unlisted' }, 'piaille.fr')).not.toBe('restricted')
    expect(mastodonStatusToFeedPost({ ...status, sensitive: true }, 'piaille.fr')).toBe('restricted')
    expect(mastodonStatusToFeedPost({ ...status, spoiler_text: 'CW' }, 'piaille.fr')).toBe('restricted')
    expect(mastodonStatusToFeedPost({ ...status, visibility: 'private' }, 'piaille.fr')).toBe('restricted')
  })
})
