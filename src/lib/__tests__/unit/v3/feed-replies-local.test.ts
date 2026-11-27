import { describe, expect, it } from 'vitest'
import { parseRepliesLocal, REPLIES_LOCAL_TTL_MS, sentRepliesFor, withDeletedReply, withSentReplies, type FeedReply } from '@/lib/v3/feedReplies'

/** Ce que l'appareil garde après une réponse envoyée ou supprimée, en attendant le service (27/11). */
const reply = (uri: string): FeedReply => ({
  platform: 'bluesky', uri, parentUri: null, depth: 1, url: '', createdAt: '2026-11-27T10:00:00Z', available: true,
  handle: null, displayName: null, avatarUrl: null, text: 'Merci !', mine: true, member: false, followed: false, likes: null, liked: false, media: [],
})

describe('les réponses gardées sur l’appareil (27/11)', () => {
  const now = Date.parse('2026-11-27T12:00:00Z')

  it('une réponse envoyée revient pour son post (ou son jumeau), pas pour un autre', () => {
    const store = withSentReplies({ sent: [], deleted: [] }, 'at://post', [reply('at://r1')], now)
    expect(sentRepliesFor(store, ['at://post'])).toHaveLength(1)
    expect(sentRepliesFor(store, ['https://jumeau', 'at://post'])).toHaveLength(1)
    expect(sentRepliesFor(store, ['at://autre'])).toHaveLength(0)
  })

  it('supprimée : elle ne revient plus, et reste marquée partie', () => {
    const store = withDeletedReply(withSentReplies({ sent: [], deleted: [] }, 'at://post', [reply('at://r1')], now), 'at://r1', now)
    expect(sentRepliesFor(store, ['at://post'])).toEqual([])
    expect(store.deleted.map((entry) => entry.uri)).toEqual(['at://r1'])
  })

  it('relu sans confiance ; plus de 30 min : oublié', () => {
    const store = withDeletedReply(withSentReplies({ sent: [], deleted: [] }, 'at://post', [reply('at://r1')], now), 'at://r2', now)
    const raw = JSON.stringify(store)
    expect(parseRepliesLocal(raw, now + 60_000).sent).toHaveLength(1)
    expect(parseRepliesLocal(raw, now + REPLIES_LOCAL_TTL_MS + 1)).toEqual({ sent: [], deleted: [] })
    expect(parseRepliesLocal('pas du json', now)).toEqual({ sent: [], deleted: [] })
    expect(parseRepliesLocal(JSON.stringify({ sent: [{ post: 1 }], deleted: [{ uri: 3 }] }), now)).toEqual({ sent: [], deleted: [] })
  })
})

describe('ses propres réponses reconnues par l’app (27/11)', () => {
  const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
  const base = (over: Partial<FeedReply>): FeedReply => ({ ...reply('x'), mine: false, ...over })
  const response = (replies: FeedReply[]) => ({ threads: [], replies })

  it('Bluesky : une réponse de son dépôt ; Mastodon : son pseudo ou son adresse sur son instance', async () => {
    const { withOwnReplies } = await import('@/lib/v3/feedReplies')
    const accounts = { blueskyDid: DID, mastodon: { username: 'Flora', host: 'piaille.fr' } }
    const out = withOwnReplies(
      response([
        base({ uri: `at://${DID}/app.bsky.feed.post/3lmine` }),
        base({ uri: 'at://did:plc:someone00000000000000000/app.bsky.feed.post/3lother' }),
        base({ platform: 'mastodon', uri: 'https://piaille.fr/@flora/1', handle: 'flora@piaille.fr', url: 'https://piaille.fr/@flora/1' }),
        base({ platform: 'mastodon', uri: 'https://piaille.fr/@flora/2', handle: null, url: 'https://piaille.fr/@flora/2' }),
        base({ platform: 'mastodon', uri: 'https://mamot.fr/@flora/3', handle: 'flora@mamot.fr', url: 'https://mamot.fr/@flora/3' }),
        base({ uri: `at://${DID}/app.bsky.feed.post/3lgone`, available: false }),
      ]),
      accounts,
    )
    expect(out.replies.map((r) => r.mine)).toEqual([true, false, true, true, false, false])
  })

  it('sans compte connu : rien ne change ; ce que le service dit reste', async () => {
    const { withOwnReplies } = await import('@/lib/v3/feedReplies')
    const input = response([base({ mine: true, uri: 'at://did:plc:someone00000000000000000/app.bsky.feed.post/3l' })])
    expect(withOwnReplies(input, { blueskyDid: null, mastodon: null })).toBe(input)
    expect(withOwnReplies(input, { blueskyDid: DID, mastodon: null }).replies[0].mine).toBe(true)
  })
})

describe('la réponse affichée tout de suite et celle relue par le service : une seule (27/11)', () => {
  it('reconnue par son adresse web même quand les clés diffèrent (uri ActivityPub d’avant)', async () => {
    const { mergeLocalReplies } = await import('@/lib/v3/feedReplies')
    const local = { ...reply('https://mastodon.social/users/openportability/statuses/1'), platform: 'mastodon' as const, url: 'https://mastodon.social/@openportability/1' }
    const served = { ...local, uri: 'https://mastodon.social/@openportability/1', mine: false }
    expect(mergeLocalReplies([served], [local])).toEqual([served])
  })
})
