import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { toFeedPost, toFeedQuote } from '@/lib/v3/feed'
import {
  FEED_VIDEO_PLAY_EVENTS,
  HLS_LIGHT_CONFIG,
  isHlsUrl,
  mediaPlayUrl,
  youtubeEmbedUrl,
  youtubeVideoId,
} from '@/lib/v3/feedVideo'
import { isUmamiEventName } from '@/lib/v3/umami'

/** Lire une vidéo dans le feed (17/11) : l'adresse à lire, YouTube, où le lecteur existe. */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

const PLAYLIST = 'https://video.bsky.app/watch/did%3Aplc%3Aalice/bafyvid/playlist.m3u8'
const STILL = 'https://video.bsky.app/watch/did%3Aplc%3Aalice/bafyvid/thumbnail.jpg'

const RAW_BLUESKY = {
  platform: 'bluesky',
  uri: 'at://did:plc:alice/app.bsky.feed.post/3lpost',
  url: 'https://bsky.app/profile/did:plc:alice/post/3lpost',
  handle: 'alice.bsky.social',
  text: 'Ma vidéo',
  created_at: '2026-11-17T11:07:21Z',
  likes: 1,
  reposts: 0,
  replies: 0,
}

describe('mediaPlayUrl', () => {
  it('rend l’adresse https d’une vidéo', () => {
    expect(mediaPlayUrl({ type: 'video/*', play: PLAYLIST })).toBe(PLAYLIST)
    expect(mediaPlayUrl({ type: 'VIDEO/mp4', play: 'https://cdn.mamot.fr/v.mp4' })).toBe('https://cdn.mamot.fr/v.mp4')
  })

  it('rien pour une image, une adresse http, absente ou mal formée', () => {
    expect(mediaPlayUrl({ type: 'image/*', play: PLAYLIST })).toBeNull()
    expect(mediaPlayUrl({ type: null, play: PLAYLIST })).toBeNull()
    expect(mediaPlayUrl({ type: 'video/*', play: 'http://cdn.mamot.fr/v.mp4' })).toBeNull()
    expect(mediaPlayUrl({ type: 'video/*', play: 'javascript:alert(1)' })).toBeNull()
    expect(mediaPlayUrl({ type: 'video/*', play: 42 })).toBeNull()
    expect(mediaPlayUrl({ type: 'video/*' })).toBeNull()
  })
})

describe('toFeedPost, le média vidéo', () => {
  it('garde `play` d’une vidéo, en https', () => {
    const post = toFeedPost({ ...RAW_BLUESKY, media: [{ url: STILL, alt: 'un chat', type: 'video/*', play: PLAYLIST }] })
    expect(post?.media).toEqual([{ url: STILL, alt: 'un chat', type: 'video/*', play: PLAYLIST }])
  })

  it('pas de `play` pour une image, une vidéo sans adresse, ou une adresse refusée', () => {
    const post = toFeedPost({
      ...RAW_BLUESKY,
      media: [
        { url: STILL, alt: null, type: 'image/jpeg', play: PLAYLIST },
        { url: STILL, alt: null, type: 'video/*' },
        { url: STILL, alt: null, type: 'video/*', play: 'http://cdn/v.mp4' },
      ],
    })
    expect(post?.media.map((media) => 'play' in media)).toEqual([false, false, false])
  })

  it('le post cité garde aussi `play` (sa carte ne lit pas, mais la forme est la même)', () => {
    const quote = toFeedQuote(
      {
        status: 'available',
        uri: 'at://did:plc:bob/app.bsky.feed.post/q',
        url: 'https://bsky.app/profile/did:plc:bob/post/q',
        handle: 'bob.bsky.social',
        text: 'cité',
        created_at: '2026-11-17T10:00:00Z',
        media: [{ url: STILL, type: 'video/*', play: PLAYLIST }],
      },
      'bluesky',
    )
    expect(quote && quote.status === 'available' ? quote.media[0]?.play : null).toBe(PLAYLIST)
  })
})

describe('isHlsUrl', () => {
  it('un flux Bluesky, pas un fichier Mastodon', () => {
    expect(isHlsUrl(PLAYLIST)).toBe(true)
    expect(isHlsUrl('https://cdn.mamot.fr/media_attachments/files/1/original/a.mp4')).toBe(false)
    expect(isHlsUrl('https://cdn.example/a.mp4?x=.m3u8')).toBe(false)
    expect(isHlsUrl('pas une adresse')).toBe(false)
  })
})

describe('youtubeVideoId, youtubeEmbedUrl', () => {
  it('lit les formes d’adresse de YouTube', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeVideoId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })

  it('refuse un autre hôte, http, un identifiant mal formé', () => {
    expect(youtubeVideoId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(youtubeVideoId('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(youtubeVideoId('https://www.youtube.com/watch?v=court')).toBeNull()
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ"><script>')).toBeNull()
    expect(youtubeVideoId('https://www.youtube.com/channel/UCabc')).toBeNull()
    expect(youtubeVideoId(null)).toBeNull()
  })

  it('le lecteur intégré, sans cookie, lancé au tap', () => {
    expect(youtubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0',
    )
    expect(youtubeEmbedUrl('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull()
  })
})

describe('mémoire et Umami', () => {
  it('le tampon de hls.js est plafonné', () => {
    expect(HLS_LIGHT_CONFIG.maxBufferLength).toBeLessThanOrEqual(10)
    expect(HLS_LIGHT_CONFIG.maxMaxBufferLength).toBeLessThanOrEqual(20)
    expect(HLS_LIGHT_CONFIG.backBufferLength).toBe(0)
  })

  it('les noms des taps et de l’échec sont dans la liste fermée', () => {
    for (const name of Object.values(FEED_VIDEO_PLAY_EVENTS)) expect(isUmamiEventName(name)).toBe(true)
    expect(isUmamiEventName('feed_video_play_error')).toBe(true)
  })
})

describe('où le lecteur existe (17/11 : jamais dans l’admin)', () => {
  const FEED_SCREEN = read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')

  it('l’écran Feeds pose le provider et allume la lecture', () => {
    expect(FEED_SCREEN).toContain('<FeedVideoPlaybackProvider')
    expect(FEED_SCREEN.match(/\bplayVideos\b/g)?.length).toBe(2)
  })

  it('la fiche d’un post, les cartes de profil, la recherche de posts (ProfilePostCard) lisent aussi les vidéos (30/11)', () => {
    const card = read('src/components/v3/relations/ProfilePostCard.tsx')
    expect(card).toContain('<FeedVideoPlaybackProvider>')
    expect(card.match(/\bplayVideos\b/g)?.length).toBe(2)
  })

  it('une seule vidéo à la fois dans toute l’app : lancer une vidéo arrête celle des autres providers', () => {
    const player = read('src/components/v3/feed/FeedVideoPlayer.tsx')
    expect(player).toContain('window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: id }))')
    expect(player).toContain('if ((event as CustomEvent<string>).detail !== id) setActive(null)')
  })

  it.each([
    'src/components/v3/feed/FeedQuoteCard.tsx',
  ])('%s ne lit pas les vidéos', (path) => {
    const source = read(path)
    expect(source).not.toMatch(/\bplayVideos\b/)
    expect(source).not.toContain('FeedVideoPlaybackProvider')
    expect(source).not.toMatch(/PostMedia[^>]*\bplay=/)
  })

  it('hls.js est chargé au premier tap seulement, en version légère', () => {
    const player = read('src/components/v3/feed/FeedVideoPlayer.tsx')
    expect(player).toContain("import('hls.js/light')")
    expect(player).not.toMatch(/^import .*hls\.js/m)
  })
})
