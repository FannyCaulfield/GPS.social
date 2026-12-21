import { describe, expect, it } from 'vitest'
import {
  FEED_LIMIT,
  buildFeedMeta,
  feedActionUris,
  feedApiParams,
  networksApplied,
  mastodonHtmlToText,
  toFeedPost,
  videoAuthorKey,
  videoAuthorUsername,
  withActionStates,
  withVideoAuthorKeys,
  publicAccountIdOf,
  withPublicAccountAuthorKeys,
  type FeedApiHeaders,
} from '@/lib/v3/feed'

/** Lecture des feeds (F6) — règles pures : texte Mastodon, forme d'un post, `meta`, paramètres. */

const NO_HEADERS: FeedApiHeaders = {
  viewer: null, fallback: null, community: null, computedAt: null, windowPosts: null, source: null,
}
const headers = (over: Partial<FeedApiHeaders>): FeedApiHeaders => ({ ...NO_HEADERS, ...over })

const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const STATUS = 'https://mamot.fr/@mediapart/113000000000000042'

const RAW_BLUESKY = {
  platform: 'bluesky', uri: AT_URI, url: 'https://bsky.app/profile/x/post/3lpost', handle: 'mediapart.fr',
  text: 'Un <b>titre</b> & une suite', created_at: '2026-10-06T11:07:21Z',
  likes: 12, reposts: 3, replies: 1, score: 1759748841,
  post_id: 42, member_id: 7,
}

describe('mastodonHtmlToText', () => {
  it('paragraphes et <br> deviennent des retours à la ligne', () => {
    expect(mastodonHtmlToText('<p>Un</p><p>Deux<br>Trois<br />Quatre</p>')).toBe('Un\n\nDeux\nTrois\nQuatre')
  })

  it('un lien garde son adresse entière, recollée depuis les <span> masqués', () => {
    const html =
      '<p>À lire <a href="https://example.org/a/b/c" rel="nofollow"><span class="invisible">https://</span>' +
      '<span class="ellipsis">example.org/a</span><span class="invisible">/b/c</span></a></p>'
    expect(mastodonHtmlToText(html)).toBe('À lire https://example.org/a/b/c')
  })

  it('mentions et mots-dièse : le texte reste, la balise part', () => {
    const html = '<p><span class="h-card"><a href="https://piaille.fr/@flora" class="u-url mention">@<span>flora</span></a></span> <a href="https://mamot.fr/tags/climat" class="mention hashtag">#<span>climat</span></a></p>'
    expect(mastodonHtmlToText(html)).toBe('@flora #climat')
  })

  it('entités décodées, nommées et numériques', () => {
    expect(mastodonHtmlToText('<p>l&#39;&eacute;t&eacute; &amp; l&#x27;hiver &quot;ici&quot;</p>')).toBe(
      "l'&eacute;t&eacute; & l'hiver \"ici\"",
    )
  })

  it('une balise écrite par l’auteur reste du texte, une entité n’est décodée qu’une fois', () => {
    expect(mastodonHtmlToText('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp;lt;</p>')).toBe('<script>alert(1)</script> &lt;')
  })
})

describe('toFeedPost', () => {
  it('Bluesky : champs renommés, texte intact, ni score, ni post_id, ni member_id', () => {
    const post = toFeedPost(RAW_BLUESKY)
    expect(post).toEqual({
      platform: 'bluesky', uri: AT_URI, url: RAW_BLUESKY.url, handle: 'mediapart.fr',
      displayName: null, avatarUrl: null,
      text: 'Un <b>titre</b> & une suite', createdAt: '2026-10-06T11:07:21Z',
      likes: 12, reposts: 3, replies: 1, media: [],
      actions: { liked: false, reposted: false }, twin: null,
    })
  })

  it('Mastodon : texte nettoyé ; `uri`, `twin`, nom, avatar et médias gardés', () => {
    const post = toFeedPost({
      platform: 'mastodon', uri: STATUS, url: STATUS, handle: 'mediapart@mamot.fr',
      display_name: 'Mediapart', avatar_url: 'https://mamot.fr/a.png',
      text: '<p>L&#39;article</p>', created_at: '2026-10-06T11:07:12Z', likes: 1, reposts: 0, replies: 0,
      media: [{ url: 'https://mamot.fr/m.jpg', alt: 'une photo', type: 'image' }, { url: 'javascript:alert(1)' }, null],
      twin: { platform: 'bluesky', uri: AT_URI, url: RAW_BLUESKY.url },
    })
    expect(post?.text).toBe("L'article")
    expect(post?.uri).toBe(STATUS)
    expect(post?.displayName).toBe('Mediapart')
    expect(post?.avatarUrl).toBe('https://mamot.fr/a.png')
    expect(post?.media).toEqual([{ url: 'https://mamot.fr/m.jpg', alt: 'une photo', type: 'image' }])
    expect(post?.twin).toEqual({
      platform: 'bluesky', uri: AT_URI, url: RAW_BLUESKY.url, actions: { liked: false, reposted: false },
    })
  })

  it('un jumeau incomplet est ignoré, le post reste', () => {
    expect(toFeedPost({ ...RAW_BLUESKY, twin: { platform: 'mastodon', uri: STATUS } })?.twin).toBeNull()
    expect(toFeedPost({ ...RAW_BLUESKY, twin: { platform: 'threads', uri: 'x', url: STATUS } })?.twin).toBeNull()
  })

  it('compteurs absents ou absurdes → 0 ; avatar qui n’est pas une adresse http → null', () => {
    const post = toFeedPost({ ...RAW_BLUESKY, likes: null, reposts: -4, replies: 'x', avatar_url: 'data:image/png;base64,AAAA' })
    expect([post?.likes, post?.reposts, post?.replies, post?.avatarUrl]).toEqual([0, 0, 0, null])
  })

  it('non affichable → null : réseau inconnu, pas d’uri, pas de date', () => {
    expect(toFeedPost({ ...RAW_BLUESKY, platform: 'threads' })).toBeNull()
    expect(toFeedPost({ ...RAW_BLUESKY, uri: undefined })).toBeNull()
    expect(toFeedPost({ ...RAW_BLUESKY, created_at: 'hier' })).toBeNull()
    expect(toFeedPost(null)).toBeNull()
    expect(toFeedPost('post')).toBeNull()
  })
})

/** Citations (service, migration 026) : `quote` relayé, nettoyé, ou écarté sans perdre le post. */
const QUOTED_URI = 'at://did:plc:stranger/app.bsky.feed.post/q1'
const QUOTED_URL = 'https://bsky.app/profile/did:plc:stranger/post/q1'

describe('toFeedPost : le post cité (`quote`)', () => {
  it('disponible : nom, pseudo, texte, date ; rien de plus', () => {
    const post = toFeedPost({
      ...RAW_BLUESKY,
      quote: {
        status: 'available', platform: 'bluesky', uri: QUOTED_URI, url: QUOTED_URL,
        handle: 'stranger.bsky.social', display_name: 'Stranger', text: 'le texte d’origine',
        created_at: '2026-11-05T08:00:00Z', avatar_url: 'https://cdn/x.jpg',
      },
    })
    expect(post && 'quote' in post ? post.quote : undefined).toEqual({
      status: 'available', platform: 'bluesky', uri: QUOTED_URI, url: QUOTED_URL,
      handle: 'stranger.bsky.social', displayName: 'Stranger', text: 'le texte d’origine',
      createdAt: '2026-11-05T08:00:00Z', media: [],
    })
  })

  it('ses images, comme celles d’un post (adresses http(s) seulement)', () => {
    const post = toFeedPost({
      ...RAW_BLUESKY,
      quote: {
        status: 'available', platform: 'bluesky', uri: QUOTED_URI, url: QUOTED_URL, handle: 'h', text: 'x',
        created_at: '2026-11-05T08:00:00Z',
        media: [{ url: 'https://cdn.bsky.app/img/a@jpeg', alt: 'a', type: 'image/jpeg' }, { url: 'javascript:x' }],
      },
    })
    expect(post && 'quote' in post && post.quote?.status === 'available' ? post.quote.media : null).toEqual([
      { url: 'https://cdn.bsky.app/img/a@jpeg', alt: 'a', type: 'image/jpeg' },
    ])
  })

  it('Mastodon : le texte cité est nettoyé comme celui d’un post', () => {
    const post = toFeedPost({
      ...RAW_BLUESKY, platform: 'mastodon', uri: STATUS,
      quote: {
        status: 'available', platform: 'mastodon', uri: 'https://other.b/@bob/77', url: 'https://other.b/@bob/77',
        handle: 'bob@other.b', text: '<p>un</p><p>deux &amp; trois</p>', created_at: '2026-11-05T08:00:00Z',
      },
    })
    expect(post && 'quote' in post && post.quote?.status === 'available' ? post.quote.text : null).toBe('un\n\ndeux & trois')
  })

  it('non disponible : l’adresse seule, même si le service envoyait plus', () => {
    const post = toFeedPost({
      ...RAW_BLUESKY,
      quote: { status: 'unavailable', platform: 'bluesky', uri: QUOTED_URI, url: QUOTED_URL, text: 'fuite', handle: 'x' },
    })
    expect(post && 'quote' in post ? post.quote : undefined).toEqual({
      status: 'unavailable', platform: 'bluesky', uri: QUOTED_URI, url: QUOTED_URL,
    })
    const noUrl = toFeedPost({ ...RAW_BLUESKY, quote: { status: 'unavailable', uri: 'https://m.a/@x/1#quote' } })
    expect(noUrl && 'quote' in noUrl ? noUrl.quote : undefined).toEqual({
      status: 'unavailable', platform: 'bluesky', uri: 'https://m.a/@x/1#quote', url: null,
    })
  })

  it('mal formé → écarté, le post reste ; sans citation → pas de champ', () => {
    for (const quote of [
      { status: 'available', uri: QUOTED_URI, url: QUOTED_URL, text: 'x', created_at: '2026-11-05T08:00:00Z' },
      { status: 'available', uri: QUOTED_URI, url: 'javascript:x', handle: 'h', text: 'x', created_at: '2026-11-05T08:00:00Z' },
      { status: 'other', uri: QUOTED_URI },
      { status: 'unavailable' },
      'quote',
    ]) {
      const post = toFeedPost({ ...RAW_BLUESKY, quote })
      expect(post).not.toBeNull()
      expect(post && 'quote' in post).toBe(false)
    }
    expect(toFeedPost(RAW_BLUESKY)).not.toHaveProperty('quote')
  })
})

/** Une vidéo YouTube d'une personne morale, telle que le service la sert (`feed_item`, Y1). */
const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const RAW_VIDEO = {
  platform: 'youtube', uri: VIDEO_URL, url: VIDEO_URL, handle: 'FRANCE24', display_name: 'FRANCE 24',
  text: 'Le titre <b>brut</b> &amp; sans nettoyage', created_at: '2026-10-27T09:00:00Z',
  likes: 0, reposts: 0, replies: 0, score: 1761555600,
  media: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', type: 'video/youtube', alt: null }],
}

describe('toFeedPost : une vidéo YouTube (Y3)', () => {
  it('un post `youtube` : titre brut, jamais de jumeau ni d’avatar, compteurs à 0, vignette gardée', () => {
    expect(toFeedPost({ ...RAW_VIDEO, twin: { platform: 'mastodon', uri: STATUS, url: STATUS }, avatar_url: 'https://cdn/a.jpg', likes: 9 })).toEqual({
      platform: 'youtube',
      uri: VIDEO_URL,
      url: VIDEO_URL,
      handle: 'FRANCE24',
      displayName: 'FRANCE 24',
      avatarUrl: null,
      text: 'Le titre <b>brut</b> &amp; sans nettoyage',
      createdAt: '2026-10-27T09:00:00Z',
      likes: 0,
      reposts: 0,
      replies: 0,
      media: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', alt: null, type: 'video/youtube' }],
      actions: { liked: false, reposted: false },
      twin: null,
      author: null,
      authorKey: null,
      views: null,
      channelHandle: null,
    })
  })

  it('la vidéo d’un MEMBRE (022) : son compte auteur, son avatar ; identifiant hors forme → lue comme une personne morale', () => {
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const member = { ...RAW_VIDEO, author_platform: 'bluesky', author_id: did, handle: 'flora.bsky.social', avatar_url: 'https://cdn/a.jpg' }
    expect(toFeedPost(member)).toMatchObject({
      platform: 'youtube', author: { platform: 'bluesky', id: did }, handle: 'flora.bsky.social', avatarUrl: 'https://cdn/a.jpg', twin: null,
    })
    expect(toFeedPost({ ...RAW_VIDEO, author_platform: 'mastodon', author_id: 'camille@piaille.fr' })).toMatchObject({
      author: { platform: 'mastodon', id: 'camille@piaille.fr' },
    })
    expect(toFeedPost({ ...member, author_id: 'flora.bsky.social' })).toMatchObject({ author: null, avatarUrl: null })
    expect(toFeedPost({ ...member, author_platform: 'youtube' })).toMatchObject({ author: null })
    expect(toFeedPost({ ...RAW_VIDEO, author_platform: 'mastodon', author_id: 'x@javascript:alert(1)' })).toMatchObject({ author: null })
  })

  it('le pseudo de la chaîne, quand le service l’a relevé ; sinon null (jamais le pseudo X)', () => {
    expect(toFeedPost({ ...RAW_VIDEO, channel_handle: 'FRANCE24' })).toMatchObject({ channelHandle: 'FRANCE24', handle: 'FRANCE24' })
    expect(toFeedPost({ ...RAW_VIDEO, channel_handle: '@ététv' })).toMatchObject({ channelHandle: 'ététv' })
    expect(toFeedPost({ ...RAW_VIDEO, channel_handle: 'a/b' })).toMatchObject({ channelHandle: null })
    expect(toFeedPost({ ...RAW_VIDEO, channel_handle: 'ab' })).toMatchObject({ channelHandle: null })
    expect(toFeedPost(RAW_VIDEO)).toMatchObject({ channelHandle: null })
  })

  it('le nombre de vues, quand le service le connaît ; absent ou absurde → null', () => {
    expect(toFeedPost({ ...RAW_VIDEO, views: 12345 })).toMatchObject({ views: 12345 })
    expect(toFeedPost({ ...RAW_VIDEO, views: 0 })).toMatchObject({ views: 0 })
    expect(toFeedPost({ ...RAW_VIDEO, views: -3 })).toMatchObject({ views: null })
    expect(toFeedPost({ ...RAW_VIDEO, views: '12' })).toMatchObject({ views: null })
  })

  it('pseudo X absent → vide ; nom absent → null ; sans vignette → aucun média', () => {
    const { handle: _handle, display_name: _name, media: _media, ...bare } = RAW_VIDEO
    expect(toFeedPost(bare)).toMatchObject({ platform: 'youtube', handle: '', displayName: null, media: [] })
  })

  it('écartée sans adresse YouTube en https : rien à ouvrir au tap', () => {
    expect(toFeedPost({ ...RAW_VIDEO, url: 'https://example.org/watch?v=x', uri: 'https://example.org/watch?v=x' })).toBeNull()
    expect(toFeedPost({ ...RAW_VIDEO, url: 'http://www.youtube.com/watch?v=x', uri: 'http://www.youtube.com/watch?v=x' })).toBeNull()
    expect(toFeedPost({ ...RAW_VIDEO, url: 'javascript:alert(1)', uri: 'javascript:alert(1)' })).toBeNull()
    expect(toFeedPost({ ...RAW_VIDEO, uri: undefined })).toBeNull()
    expect(toFeedPost({ ...RAW_VIDEO, created_at: undefined })).toBeNull()
    // `url` absent : `uri` est la même adresse.
    expect(toFeedPost({ ...RAW_VIDEO, url: undefined })?.url).toBe(VIDEO_URL)
  })

  it('une plateforme inconnue (tiktok) reste écartée', () => {
    expect(toFeedPost({ ...RAW_VIDEO, platform: 'tiktok' })).toBeNull()
    expect(toFeedPost({ ...RAW_VIDEO, platform: 'YouTube' })).toBeNull()
  })
})

describe('la carte de la personne morale d’une vidéo', () => {
  const IDENTITY = '00000000-0000-4000-8000-000000000001'

  it('le pseudo X : minuscules, sans « @ » ni espaces ; un pseudo impossible → null', () => {
    expect(videoAuthorUsername(' @FRANCE24 ')).toBe('france24')
    expect(videoAuthorUsername('AFPfr')).toBe('afpfr')
    expect(videoAuthorUsername('')).toBeNull()
    expect(videoAuthorUsername("x' OR 1=1")).toBeNull()
  })

  it('la clé : l’identité si elle existe, sinon l’id X ; rien d’autre', () => {
    expect(videoAuthorKey({ twitter_id: '1234567', identity_id: IDENTITY })).toBe(`i:${IDENTITY}`)
    expect(videoAuthorKey({ twitter_id: '1234567', identity_id: null })).toBe('x:1234567')
    expect(videoAuthorKey({ twitter_id: 'abc', identity_id: null })).toBeNull()
  })

  it('posée sur les vidéos retrouvées seulement ; un post ne change pas', () => {
    const video = toFeedPost(RAW_VIDEO)!
    const other = toFeedPost({ ...RAW_VIDEO, uri: `${VIDEO_URL}2`, url: `${VIDEO_URL}2`, handle: 'inconnu' })!
    const post = toFeedPost(RAW_BLUESKY)!
    const [a, b, c] = withVideoAuthorKeys([video, other, post], new Map([['france24', 'x:1234567']]))
    expect(a).toMatchObject({ platform: 'youtube', authorKey: 'x:1234567' })
    expect(b).toMatchObject({ platform: 'youtube', authorKey: null })
    expect(c).toBe(post)
  })

  it('jamais sur la vidéo d’un membre, même si son pseudo ressemble à un pseudo X', () => {
    const member = toFeedPost({ ...RAW_VIDEO, author_platform: 'mastodon', author_id: 'france24@piaille.fr' })!
    const [a] = withVideoAuthorKeys([member], new Map([['france24', 'x:1234567']]))
    expect(a).toBe(member)
  })
})

describe('état des actions', () => {
  const post = toFeedPost({ ...RAW_BLUESKY, twin: { platform: 'mastodon', uri: STATUS, url: STATUS } })!
  const other = toFeedPost({ ...RAW_BLUESKY, uri: `${AT_URI}2` })!

  it('les uri demandés : ceux des posts ET de leurs jumeaux, sans doublon', () => {
    expect(feedActionUris([post, other, post])).toEqual([AT_URI, STATUS, `${AT_URI}2`])
  })

  it('jamais l’uri d’une vidéo : une vidéo n’a pas d’action', () => {
    const video = toFeedPost(RAW_VIDEO)!
    expect(feedActionUris([video])).toEqual([])
    expect(feedActionUris([post, video, other])).toEqual([AT_URI, STATUS, `${AT_URI}2`])
  })

  it('une vidéo reste sans état, même si l’uri est dans la réponse', () => {
    const video = toFeedPost(RAW_VIDEO)!
    const [served] = withActionStates([video], { [VIDEO_URL]: { liked: true, reposted: true } })
    expect(served).toMatchObject({ platform: 'youtube', actions: { liked: false, reposted: false }, twin: null })
  })

  it('posé sur le post et sur son jumeau ; un uri absent = rien', () => {
    const [first, second] = withActionStates([post, other], {
      [AT_URI]: { liked: true, reposted: false },
      [STATUS]: { liked: false, reposted: true },
    })
    expect(first.actions).toEqual({ liked: true, reposted: false })
    expect(first.twin?.actions).toEqual({ liked: false, reposted: true })
    expect(second.actions).toEqual({ liked: false, reposted: false })
  })
})

describe('feedApiParams', () => {
  it('Personnel : viewer de la session et fallback', () => {
    expect(feedApiParams({ mode: 'personal' }, 'user-1')).toEqual({ limit: FEED_LIMIT, viewer: 'user-1', fallback: true })
  })

  it('« Vérifiés » (08/12) : verified partout ; « Mes abonnements » filtré sans fallback (jamais le Global à la place)', () => {
    expect(feedApiParams({ mode: 'personal' }, 'user-1', true)).toEqual({ limit: FEED_LIMIT, viewer: 'user-1', verified: true })
    expect(feedApiParams({ mode: 'global' }, 'user-1', true)).toEqual({ limit: 200, verified: true })
    expect(feedApiParams({ mode: 'community', community: 4 }, 'user-1', true)).toEqual({ limit: 200, community: 4, verified: true })
    expect(feedApiParams({ mode: 'community', community: null }, 'user-1', true)).toEqual({ limit: 200, verified: true })
  })

  it('plateformes (18/12) : networks partout, cumulable avec verified ; « Mes abonnements » filtré sans fallback', () => {
    expect(feedApiParams({ mode: 'personal' }, 'user-1', false, ['bluesky'])).toEqual({ limit: FEED_LIMIT, viewer: 'user-1', networks: ['bluesky'] })
    expect(feedApiParams({ mode: 'global' }, 'user-1', true, ['mastodon', 'youtube'])).toEqual({ limit: 200, verified: true, networks: ['mastodon', 'youtube'] })
    expect(feedApiParams({ mode: 'community', community: 4 }, 'user-1', false, ['youtube'])).toEqual({ limit: 200, community: 4, networks: ['youtube'] })
  })

  it('networksApplied : le service redit les mêmes plateformes, sinon le filtre n’est pas appliqué', () => {
    expect(networksApplied(null, null)).toBe(true)
    expect(networksApplied(['mastodon', 'youtube'], 'youtube,mastodon')).toBe(true)
    expect(networksApplied(['mastodon'], null)).toBe(false)
    expect(networksApplied(['mastodon'], 'bluesky')).toBe(false)
    expect(networksApplied(['mastodon'], 'bluesky,mastodon,youtube')).toBe(false)
  })

  it('Global et Communauté : jamais de viewer', () => {
    expect(feedApiParams({ mode: 'global' }, 'user-1')).toEqual({ limit: 200 })
    expect(feedApiParams({ mode: 'community', community: 0 }, 'user-1')).toEqual({ limit: 200, community: 0 })
    expect(feedApiParams({ mode: 'community', community: null }, 'user-1')).toEqual({ limit: 200 })
  })
})

describe('buildFeedMeta', () => {
  it('« Vérifiés » : meta.verified seulement quand le service dit avoir filtré', () => {
    expect(buildFeedMeta({ mode: 'global' }, headers({ verified: '1' }), 3).verified).toBe(true)
    expect(buildFeedMeta({ mode: 'global' }, headers({}), 3)).not.toHaveProperty('verified')
  })

  it('Personnel servi', () => {
    const meta = buildFeedMeta(
      { mode: 'personal' },
      headers({ viewer: 'follows', computedAt: '2026-10-06T11:09:17Z', windowPosts: '1803' }),
      40,
    )
    expect(meta).toEqual({
      served: 'personal', fallbackReason: null, community: null,
      computedAt: '2026-10-06T11:09:17Z', windowPosts: 1803, snapshot: false,
    })
  })

  it.each(['no_posts', 'no_consent', 'empty'] as const)('Personnel vide (%s) → le Global, avec sa raison', reason => {
    const meta = buildFeedMeta({ mode: 'personal' }, headers({ viewer: reason, fallback: 'global' }), 40)
    expect(meta.served).toBe('global')
    expect(meta.fallbackReason).toBe(reason)
  })

  it('repli sans raison lisible → empty', () => {
    expect(buildFeedMeta({ mode: 'personal' }, headers({ fallback: 'global', viewer: 'autre' }), 3).fallbackReason).toBe('empty')
  })

  it('Global', () => {
    expect(buildFeedMeta({ mode: 'global' }, NO_HEADERS, 10)).toEqual({
      served: 'global', fallbackReason: null, community: null, computedAt: null, windowPosts: null, snapshot: false,
    })
  })

  it.each(['ranked', 'members', 'empty'] as const)('Communauté : état %s, jamais de repli', state => {
    const meta = buildFeedMeta({ mode: 'community', community: 7 }, headers({ community: state }), 0)
    expect(meta.served).toBe('community')
    expect(meta.fallbackReason).toBeNull()
    expect(meta.community).toEqual({ id: 7, state })
  })

  it('Communauté sans en-tête d’état : ranked s’il y a des posts, empty sinon', () => {
    expect(buildFeedMeta({ mode: 'community', community: 11 }, NO_HEADERS, 5).community).toEqual({ id: 11, state: 'ranked' })
    expect(buildFeedMeta({ mode: 'community', community: 11 }, NO_HEADERS, 0).community).toEqual({ id: 11, state: 'empty' })
  })

  it('Communauté sans communauté → le Global, no_community', () => {
    const meta = buildFeedMeta({ mode: 'community', community: null }, NO_HEADERS, 10)
    expect([meta.served, meta.fallbackReason, meta.community]).toEqual(['global', 'no_community', null])
  })

  it('secours, date illisible, compteur illisible', () => {
    const meta = buildFeedMeta({ mode: 'global' }, headers({ source: 'snapshot', computedAt: 'hier', windowPosts: '12a' }), 1)
    expect([meta.snapshot, meta.computedAt, meta.windowPosts]).toEqual([true, null, null])
  })
})

describe('la carte de la personne morale d’un post Bluesky ou Mastodon (13/11)', () => {
  const PA = 'aaaaaaaa-0000-4000-8000-000000000001'

  it('l’id du service : un uuid sur un post, jamais sur une vidéo ; hors forme → null', () => {
    expect(publicAccountIdOf({ ...RAW_BLUESKY, public_account_id: PA })).toBe(PA)
    expect(publicAccountIdOf({ ...RAW_BLUESKY, public_account_id: ` ${PA.toUpperCase()} ` })).toBe(PA)
    expect(publicAccountIdOf(RAW_BLUESKY)).toBeNull()
    expect(publicAccountIdOf({ ...RAW_BLUESKY, public_account_id: "1' OR 1=1" })).toBeNull()
    expect(publicAccountIdOf({ ...RAW_VIDEO, public_account_id: PA })).toBeNull()
    expect(publicAccountIdOf(null)).toBeNull()
  })

  it('la clé posée sur les posts retrouvés seulement ; les vidéos ne changent pas', () => {
    const post = toFeedPost(RAW_BLUESKY)!
    const other = toFeedPost({ ...RAW_BLUESKY, uri: `${RAW_BLUESKY.uri}2` })!
    const video = toFeedPost(RAW_VIDEO)!
    const byUri = new Map([[post.uri, PA], [other.uri, 'bbbbbbbb-0000-4000-8000-000000000002'], [video.uri, PA]])
    const [a, b, c] = withPublicAccountAuthorKeys([post, other, video], byUri, new Map([[PA, 'x:1234567']]))
    expect(a).toMatchObject({ authorKey: 'x:1234567' })
    expect(b).toBe(other)
    expect(c).toBe(video)
  })
})

