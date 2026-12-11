import { describe, expect, it } from 'vitest'
import { blueskyPostRef, blueskyViewToFeedPost, decodePostId, encodePostId, feedPostPagePath, mastodonStatusToFeedPost, postPagePath, postRefNetwork } from '@/lib/v3/postView'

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

describe('le tap sur un post ouvre sa fiche (30/11)', () => {
  const AT = 'at://did:plc:abc123/app.bsky.feed.post/3kxyz'
  it('Bluesky : son at-uri, sinon son adresse bsky.app', () => {
    expect(feedPostPagePath({ platform: 'bluesky', uri: AT, url: 'https://bsky.app/profile/a.bsky.social/post/3kxyz' })).toBe(`/app/post/${encodePostId(AT)}`)
    const web = 'https://bsky.app/profile/a.bsky.social/post/3kxyz'
    expect(feedPostPagePath({ platform: 'bluesky', uri: 'pas-une-uri', url: web })).toBe(`/app/post/${encodePostId(web)}`)
  })
  it('Mastodon : son adresse web, sinon son uri', () => {
    const web = 'https://mastodon.social/@alice/113456789'
    const ap = 'https://mastodon.social/users/alice/statuses/113456789'
    expect(feedPostPagePath({ platform: 'mastodon', uri: ap, url: web })).toBe(`/app/post/${encodePostId(web)}`)
    expect(feedPostPagePath({ platform: 'mastodon', uri: ap, url: null })).toBe(`/app/post/${encodePostId(ap)}`)
  })
  it('YouTube : pas de fiche, le lien vers YouTube reste', () => {
    expect(feedPostPagePath({ platform: 'youtube', uri: 'https://www.youtube.com/watch?v=abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk' })).toBeNull()
  })
})

describe('la fiche lit images et post cité comme le feed (30/11)', () => {
  const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
  const QUOTED = 'at://did:plc:quotedquotedquotedquoted/app.bsky.feed.post/3lquoted'
  const base = {
    uri: AT,
    author: { did: DID, handle: 'rfi.fr', displayName: 'RFI' },
    record: { text: 'La Thaïlande vote une loi', createdAt: '2026-11-30T09:00:00Z' },
  }
  const viewRecord = {
    $type: 'app.bsky.embed.record#viewRecord',
    uri: QUOTED,
    author: { did: 'did:plc:quotedquotedquotedquoted', handle: 'ldh.bsky.social', displayName: 'LDH' },
    value: { text: 'Le post cité', createdAt: '2026-11-29T09:00:00Z' },
    labels: [],
    embeds: [{ $type: 'app.bsky.embed.images#view', images: [{ fullsize: 'https://cdn.bsky.app/q.jpg', alt: 'Q' }] }],
  }

  it('Bluesky, carte de lien : sa vignette, son titre en texte alternatif', () => {
    const post = blueskyViewToFeedPost({
      ...base,
      embed: { $type: 'app.bsky.embed.external#view', external: { uri: 'https://www.rfi.fr/x', title: 'Un air pur', description: '', thumb: 'https://cdn.bsky.app/t.jpg' } },
    })
    expect(post).toMatchObject({ media: [{ url: 'https://cdn.bsky.app/t.jpg', alt: 'Un air pur', type: null }] })
    expect(post).not.toHaveProperty('quote')
  })

  it('Bluesky, vidéo : image fixe, repère vidéo, flux https ; sans vignette, rien', () => {
    const embed = { $type: 'app.bsky.embed.video#view', thumbnail: 'https://video.bsky.app/t.jpg', playlist: 'https://video.bsky.app/p.m3u8', alt: 'V' }
    expect(blueskyViewToFeedPost({ ...base, embed })).toMatchObject({ media: [{ url: 'https://video.bsky.app/t.jpg', type: 'video/*', play: 'https://video.bsky.app/p.m3u8' }] })
    expect(blueskyViewToFeedPost({ ...base, embed: { ...embed, thumbnail: undefined } })).toMatchObject({ media: [] })
  })

  it('Bluesky, citation : le post cité en entier, ses images ; avec média, la vidéo du post qui cite', () => {
    const quote = blueskyViewToFeedPost({ ...base, embed: { $type: 'app.bsky.embed.record#view', record: viewRecord } })
    expect(quote).toMatchObject({
      media: [],
      quote: {
        status: 'available', platform: 'bluesky', uri: QUOTED, url: 'https://bsky.app/profile/did%3Aplc%3Aquotedquotedquotedquoted/post/3lquoted',
        handle: 'ldh.bsky.social', displayName: 'LDH', text: 'Le post cité', media: [{ url: 'https://cdn.bsky.app/q.jpg' }],
      },
    })
    const withMedia = blueskyViewToFeedPost({
      ...base,
      embed: {
        $type: 'app.bsky.embed.recordWithMedia#view',
        record: { $type: 'app.bsky.embed.record#view', record: viewRecord },
        media: { $type: 'app.bsky.embed.video#view', thumbnail: 'https://video.bsky.app/t.jpg', playlist: 'https://video.bsky.app/p.m3u8' },
      },
    })
    expect(withMedia).toMatchObject({ media: [{ url: 'https://video.bsky.app/t.jpg', type: 'video/*' }], quote: { status: 'available', uri: QUOTED } })
  })

  it('Bluesky, citation non montrable : supprimée, auteur réservé aux connectés, labels, détachée ; une liste citée n’est pas une citation', () => {
    const cite = (record: unknown) => blueskyViewToFeedPost({ ...base, embed: { $type: 'app.bsky.embed.record#view', record } }) as { quote?: unknown }
    expect(cite({ $type: 'app.bsky.embed.record#viewNotFound', uri: QUOTED, notFound: true }).quote).toEqual({ status: 'unavailable', platform: 'bluesky', uri: QUOTED, url: expect.any(String), reason: 'deleted' })
    expect(cite({ ...viewRecord, author: { ...viewRecord.author, labels: [{ val: '!no-unauthenticated' }] } }).quote).toMatchObject({ status: 'unavailable', reason: 'login_required' })
    expect(cite({ ...viewRecord, labels: [{ val: 'porn' }] }).quote).toMatchObject({ status: 'unavailable', reason: 'restricted' })
    expect(cite({ ...viewRecord, value: { ...viewRecord.value, labels: { values: [{ val: 'nudity' }] } } }).quote).toMatchObject({ status: 'unavailable', reason: 'restricted' })
    const detached = cite({ $type: 'app.bsky.embed.record#viewDetached', uri: QUOTED, detached: true }).quote
    expect(detached).toMatchObject({ status: 'unavailable' })
    expect(detached).not.toHaveProperty('reason')
    expect(cite({ $type: 'app.bsky.graph.defs#listView', uri: 'at://did:plc:x/app.bsky.graph.list/3l' })).not.toHaveProperty('quote')
  })

  it('Bluesky : un self-label du record retire le post lui-même', () => {
    expect(blueskyViewToFeedPost({ ...base, record: { ...base.record, labels: { values: [{ val: 'sexual' }] } } })).toBe('restricted')
  })

  const status = {
    uri: MASTO, url: 'https://piaille.fr/@flora/113000000000000042', content: '<p>Un post</p>', created_at: '2026-11-27T09:00:00Z',
    visibility: 'public', sensitive: false, spoiler_text: '', account: { acct: 'flora', display_name: 'Flora' }, media_attachments: [] as unknown[],
  }

  it('Mastodon, médias : image (l’original), GIF par son image fixe, vidéo à lire, audio ignoré', () => {
    const post = mastodonStatusToFeedPost({
      ...status,
      media_attachments: [
        { type: 'image', url: 'https://files.piaille.fr/i.png', preview_url: 'https://files.piaille.fr/i_small.png', description: 'I' },
        { type: 'gifv', url: 'https://files.piaille.fr/g.mp4', preview_url: 'https://files.piaille.fr/g.png' },
        { type: 'video', url: 'https://files.piaille.fr/v.mp4', preview_url: 'https://files.piaille.fr/v.png' },
        { type: 'audio', url: 'https://files.piaille.fr/a.mp3', preview_url: 'https://files.piaille.fr/a.png' },
      ],
    }, 'piaille.fr')
    expect(post).toMatchObject({
      media: [
        { url: 'https://files.piaille.fr/i.png', alt: 'I', type: null },
        { url: 'https://files.piaille.fr/g.png', type: null },
        { url: 'https://files.piaille.fr/v.png', type: 'video/*', play: 'https://files.piaille.fr/v.mp4' },
      ],
    })
    expect((post as { media: unknown[] }).media).toHaveLength(3)
  })

  it('Mastodon, citation : acceptée et publique → le statut cité ; sinon non disponible, avec sa raison quand on la sait', () => {
    const quoted = {
      url: 'https://mamot.fr/@lea/1', uri: 'https://mamot.fr/users/lea/statuses/1', content: '<p>Cité &amp; lu</p>', created_at: '2026-11-26T09:00:00Z',
      visibility: 'public', sensitive: false, account: { acct: 'lea@mamot.fr', display_name: 'Léa' },
      media_attachments: [{ type: 'image', url: 'https://mamot.fr/q.png' }],
    }
    const quote = (q: unknown) => (mastodonStatusToFeedPost({ ...status, quote: q }, 'piaille.fr') as { quote?: unknown }).quote
    expect(quote({ state: 'accepted', quoted_status: quoted })).toEqual({
      status: 'available', platform: 'mastodon', uri: 'https://mamot.fr/@lea/1', url: 'https://mamot.fr/@lea/1', handle: 'lea@mamot.fr',
      displayName: 'Léa', text: 'Cité & lu', createdAt: '2026-11-26T09:00:00Z', media: [{ url: 'https://mamot.fr/q.png', alt: null, type: null }],
    })
    expect(quote({ state: 'accepted', quoted_status: { ...quoted, account: { acct: 'lea' } } })).toMatchObject({ handle: 'lea@piaille.fr' })
    expect(quote({ state: 'accepted', quoted_status: { ...quoted, sensitive: true } })).toMatchObject({ status: 'unavailable', reason: 'restricted' })
    expect(quote({ state: 'accepted', quoted_status: { ...quoted, visibility: 'unlisted' } })).toMatchObject({ status: 'unavailable', reason: 'restricted' })
    expect(quote({ state: 'deleted', quoted_status_id: '9' })).toEqual({ status: 'unavailable', platform: 'mastodon', uri: 'https://piaille.fr/@flora/113000000000000042#quote-9', url: null, reason: 'deleted' })
    const pending = quote({ state: 'pending', quoted_status: quoted })
    expect(pending).toMatchObject({ status: 'unavailable', url: 'https://mamot.fr/@lea/1' })
    expect(pending).not.toHaveProperty('reason')
    expect(quote(undefined)).toBeUndefined()
  })
})
