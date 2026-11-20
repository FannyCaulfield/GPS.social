import { beforeAll, describe, expect, it } from 'vitest'
import type { FeedNetworkPost, FeedVideoPost } from '@/lib/types/feed'
import {
  FEED_AUTHOR_PROOF_PATTERN,
  FEED_AUTHOR_PROOF_TTL_S,
  feedPostAuthorLookup,
  signFeedAuthorProof,
  verifyFeedAuthorProof,
  withAuthorProofs,
} from '@/lib/services/feedAuthorProof'
import { feedAuthorLookup } from '@/lib/v3/feedAuthor'
import { memberVideoAuthorPost } from '@/lib/v3/feedScreen'

/**
 * La preuve qu'un auteur a été servi : posée par GET /api/contents/feed, exigée
 * par POST /api/contents/author. Le trajet complet : la route pose la preuve sur le post, l'écran
 * renvoie le post tel quel (ou le post construit pour la vidéo d'un membre), la route de la carte
 * la vérifie sur le compte qu'elle retrouve.
 */

const NOW = Date.parse('2026-11-12T12:00:00Z')
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'

function post(over: Partial<FeedNetworkPost> = {}): FeedNetworkPost {
  return {
    platform: 'bluesky', uri: `at://${DID}/app.bsky.feed.post/3lpost`, url: 'https://bsky.app/profile/mediapart.fr/post/3lpost',
    handle: 'mediapart.fr', displayName: 'Mediapart', avatarUrl: null, text: 'Un article',
    createdAt: '2026-11-12T11:00:00Z', likes: 0, reposts: 0, replies: 0, media: [],
    actions: { liked: false, reposted: false }, twin: null,
    ...over,
  }
}

function video(over: Partial<FeedVideoPost> = {}): FeedVideoPost {
  return {
    platform: 'youtube', uri: 'https://www.youtube.com/watch?v=abc', url: 'https://www.youtube.com/watch?v=abc',
    handle: 'FRANCE24', displayName: 'FRANCE 24', avatarUrl: null, text: 'Un titre',
    createdAt: '2026-11-12T11:00:00Z', likes: 0, reposts: 0, replies: 0, media: [],
    actions: { liked: false, reposted: false }, twin: null, author: null, authorKey: 'x:1234567', views: null, channelHandle: null,
    ...over,
  }
}

/** Ce que l'écran envoie (useFeedAuthor), et ce que la route de la carte vérifie. */
function cardAccepts(sent: FeedNetworkPost, userId: string, now = NOW): boolean {
  const lookup = feedAuthorLookup(sent.platform, sent.uri, sent.handle)
  return lookup !== null && verifyFeedAuthorProof(sent.authorProof, userId, lookup, now)
}

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'
})

describe('withAuthorProofs (GET /api/contents/feed)', () => {
  it('un post Bluesky ou Mastodon : une preuve, que la carte accepte pour cette personne seulement', () => {
    const [bsky, masto] = withAuthorProofs('user-1', [
      post(),
      post({ platform: 'mastodon', uri: 'https://piaille.fr/@politis/1', url: 'https://piaille.fr/@politis/1', handle: 'politis@piaille.fr' }),
    ], NOW) as FeedNetworkPost[]
    expect(bsky.authorProof).toMatch(FEED_AUTHOR_PROOF_PATTERN)
    expect(cardAccepts(bsky, 'user-1')).toBe(true)
    expect(cardAccepts(masto, 'user-1')).toBe(true)
    expect(cardAccepts(bsky, 'user-2')).toBe(false)
  })

  it('la vidéo d’un membre : la preuve suit le post que l’écran construit pour sa carte', () => {
    const [served] = withAuthorProofs('user-1', [video({ author: { platform: 'bluesky', id: DID }, handle: 'flora.bsky.social', authorKey: null })], NOW) as FeedVideoPost[]
    const sent = memberVideoAuthorPost(served)
    expect(sent?.authorProof).toBe(served.authorProof)
    expect(cardAccepts(sent!, 'user-1')).toBe(true)

    const [mastoVideo] = withAuthorProofs('user-1', [video({ author: { platform: 'mastodon', id: 'flora@mamot.fr' }, handle: 'flora@mamot.fr', authorKey: null })], NOW) as FeedVideoPost[]
    expect(cardAccepts(memberVideoAuthorPost(mastoVideo)!, 'user-1')).toBe(true)
  })

  it('la vidéo d’une personne morale : pas de preuve (sa carte est celle de la recherche)', () => {
    const [served] = withAuthorProofs('user-1', [video()], NOW)
    expect(served.authorProof).toBeUndefined()
    expect(feedPostAuthorLookup(video())).toBeNull()
  })

  it('le post cité ne reçoit rien : sa carte ne s’ouvre pas', () => {
    const quoted = post({
      quote: {
        status: 'available', platform: 'bluesky', uri: 'at://did:plc:qqqqqqqqqqqqqqqqqqqqqqqq/app.bsky.feed.post/3lcite',
        url: 'https://bsky.app/profile/autre.bsky.social/post/3lcite', handle: 'autre.bsky.social', displayName: null,
        text: 'Le post cité', createdAt: '2026-11-12T10:00:00Z', media: [],
      },
    })
    const [served] = withAuthorProofs('user-1', [quoted], NOW) as FeedNetworkPost[]
    expect(served.quote).toEqual(quoted.quote)
    expect(JSON.stringify(served.quote)).not.toContain('authorProof')
  })
})

describe('verifyFeedAuthorProof (POST /api/contents/author)', () => {
  const lookup = feedAuthorLookup('bluesky', `at://${DID}/app.bsky.feed.post/3lpost`, 'mediapart.fr')!

  it('valable 24 h, plus après', () => {
    const proof = signFeedAuthorProof('user-1', lookup, NOW)
    expect(verifyFeedAuthorProof(proof, 'user-1', lookup, NOW + (FEED_AUTHOR_PROOF_TTL_S - 1) * 1000)).toBe(true)
    expect(verifyFeedAuthorProof(proof, 'user-1', lookup, NOW + (FEED_AUTHOR_PROOF_TTL_S + 1) * 1000)).toBe(false)
  })

  it('refusée : absente, mal formée, autre personne, autre compte, expiration ou signature retouchées', () => {
    const proof = signFeedAuthorProof('user-1', lookup, NOW)
    const [exp, sig] = proof.split('.')
    const other = feedAuthorLookup('bluesky', 'at://did:plc:zzzzzzzzzzzzzzzzzzzzzzzz/app.bsky.feed.post/3lpost', 'mediapart.fr')!
    const otherHandle = { ...lookup, username: 'autre.bsky.social' }
    expect(verifyFeedAuthorProof(undefined, 'user-1', lookup, NOW)).toBe(false)
    expect(verifyFeedAuthorProof('', 'user-1', lookup, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(`${exp}.${sig.toUpperCase()}`, 'user-1', lookup, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(proof, 'user-2', lookup, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(proof, 'user-1', other, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(proof, 'user-1', otherHandle, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(proof, 'user-1', { ...lookup, platform: 'mastodon' }, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(`${Number(exp) + 1}.${sig}`, 'user-1', lookup, NOW)).toBe(false)
    expect(verifyFeedAuthorProof(`${exp}.${'f'.repeat(64)}`, 'user-1', lookup, NOW)).toBe(false)
  })

  it('un autre secret ne signe pas pour le nôtre', () => {
    const proof = signFeedAuthorProof('user-1', lookup, NOW)
    const before = process.env.NEXTAUTH_SECRET
    process.env.NEXTAUTH_SECRET = 'autre-secret'
    try {
      expect(verifyFeedAuthorProof(proof, 'user-1', lookup, NOW)).toBe(false)
    } finally {
      process.env.NEXTAUTH_SECRET = before
    }
  })
})
