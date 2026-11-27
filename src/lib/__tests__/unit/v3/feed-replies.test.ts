import { describe, expect, it } from 'vitest'
import {
  hasMoreOnNetwork,
  isReplyTargetUri,
  localReply,
  mergeLocalReplies,
  replyNetworks,
  repliesPending,
  repliesTotal,
  toFeedReplies,
  toFeedReply,
  sortReplies,
  threadCountWithLocal,
  visibleReplies,
  withLikedReplies,
  type FeedReply,
} from '@/lib/v3/feedReplies'

const at = (rkey: string) => `at://did:plc:alice/app.bsky.feed.post/${rkey}`
const raw = (uri: string, extra: Record<string, unknown> = {}) => ({
  platform: 'bluesky', uri, parent_uri: null, depth: 1, url: 'https://bsky.app/profile/x/post/y',
  created_at: '2026-11-26T10:00:00Z', available: true, handle: 'alice.bsky.social', text: 'salut', ...extra,
})
const shown = (uri: string, extra: Partial<FeedReply> = {}): FeedReply => ({
  platform: 'bluesky', uri, parentUri: null, depth: 1, url: 'https://x/y', createdAt: '2026-11-26T10:00:00Z',
  available: true, handle: 'a', displayName: null, avatarUrl: null, text: 't', mine: false, member: false, followed: false, likes: 0, liked: false, media: [], ...extra,
})

describe('réponses d’un post — règles pures', () => {
  it('les adresses acceptées : at-uri d’un post Bluesky, https Mastodon', () => {
    expect(isReplyTargetUri('bluesky', at('3lx'))).toBe(true)
    expect(isReplyTargetUri('bluesky', 'at://did:plc:alice/app.bsky.feed.like/3lx')).toBe(false)
    expect(isReplyTargetUri('mastodon', 'https://piaille.fr/@bob/1')).toBe(true)
    expect(isReplyTargetUri('mastodon', 'http://piaille.fr/@bob/1')).toBe(false)
    expect(isReplyTargetUri('mastodon', 'https://user:pw@piaille.fr/@bob/1')).toBe(false)
    expect(isReplyTargetUri('mastodon', at('3lx'))).toBe(false)
  })

  it('une réponse indisponible ne garde rien de son auteur ; une réponse mal formée est écartée', () => {
    const r = toFeedReply(raw(at('1'), { available: false, handle: 'leak', text: 'leak' }))
    expect(r).toMatchObject({ available: false, handle: null, text: '', mine: false })
    expect(toFeedReply(raw(at('2'), { depth: 2 }))).toBeNull() // niveau 2 sans parent
    expect(toFeedReply(raw(at('3'), { url: 'javascript:alert(1)' }))).toBeNull()
    expect(toFeedReply(raw(at('4'), { avatar_url: 'http://x/a.png' }))?.avatarUrl).toBeNull()
    expect(toFeedReply(raw(at('5'), { member: true }))?.member).toBe(true)
    expect(toFeedReply(raw(at('6'), { available: false, member: true }))?.member).toBe(false)
  })

  it('un fil relu dont le reste ne se lit pas ici n’est pas « en attente » ; un service d’avant : jamais lu = en attente', () => {
    const read = toFeedReplies({ threads: [{ platform: 'mastodon', uri: 'm', replies: 1, checked_at: '2026-11-26T10:00:00Z', pending: false }], replies: [] })
    expect(repliesPending(read)).toBe(false)
    const due = toFeedReplies({ threads: [{ platform: 'mastodon', uri: 'm', replies: 2, checked_at: '2026-11-26T10:00:00Z', pending: true }], replies: [] })
    expect(repliesPending(due)).toBe(true)
    const old = toFeedReplies({ threads: [{ platform: 'bluesky', uri: 'b', replies: 1, checked_at: '2026-11-26T10:00:00Z' }], replies: [] })
    expect(repliesPending(old)).toBe(false)
  })

  it('total, suite sur le réseau, fil jamais lu', () => {
    const data = toFeedReplies({
      threads: [{ platform: 'bluesky', uri: 'p', replies: 5, checked_at: null }, { platform: 'mastodon', uri: 'm', replies: 1, checked_at: '2026-11-26T10:00:00Z' }],
      replies: [raw(at('1')), raw('https://m.a/@b/1', { platform: 'mastodon', url: 'https://m.a/@b/1' })],
    })
    expect(repliesTotal(data)).toBe(6)
    expect(hasMoreOnNetwork(data, 'bluesky')).toBe(true)
    expect(hasMoreOnNetwork(data, 'mastodon')).toBe(false)
    expect(repliesPending(data)).toBe(true)
  })

  it('les réseaux d’une réponse au post : ceux du post et du jumeau que la personne a liés', () => {
    const targets = [{ platform: 'bluesky' as const, uri: 'b' }, { platform: 'mastodon' as const, uri: 'm' }]
    expect(replyNetworks(targets, { bluesky: true, mastodon: true }).map((t) => t.platform)).toEqual(['bluesky', 'mastodon'])
    expect(replyNetworks(targets, { bluesky: false, mastodon: true }).map((t) => t.platform)).toEqual(['mastodon'])
  })

  it('la réponse de la personne s’affiche tout de suite, à sa place, puis la version du service la remplace', () => {
    const server = [shown('a'), shown('a1', { depth: 2, parentUri: 'a' }), shown('b')]
    const toA = localReply({ network: 'bluesky', uri: 'mine1', url: null }, { uri: 'a', depth: 1 }, { handle: null, displayName: null, avatarUrl: null }, 'oui')!
    const toA1 = localReply({ network: 'bluesky', uri: 'mine2', url: null }, { uri: 'a1', depth: 2, parentUri: 'a' }, { handle: null, displayName: null, avatarUrl: null }, 'oui')!
    const toPost = localReply({ network: 'bluesky', uri: 'mine3', url: null }, { uri: 'p', depth: 0 }, { handle: null, displayName: null, avatarUrl: null }, 'oui')!
    expect(toA1).toMatchObject({ depth: 2, parentUri: 'a', mine: true })
    expect(mergeLocalReplies(server, [toA, toA1, toPost]).map((r) => r.uri)).toEqual(['a', 'a1', 'mine1', 'mine2', 'b', 'mine3'])
    expect(mergeLocalReplies([...server, shown('mine1', { depth: 2, parentUri: 'a' })], [toA]).filter((r) => r.uri === 'mine1')).toHaveLength(1)
  })

  it('sous le post : les 3 premières, puis « Voir les N autres » ; une réponse signalée part avec les siennes', () => {
    const all = [shown('a'), shown('a1', { depth: 2, parentUri: 'a' }), shown('b'), shown('c'), shown('d')]
    expect(visibleReplies(all, false)).toEqual({ shown: all.slice(0, 3), more: 2 })
    expect(visibleReplies(all, true).more).toBe(0)
    const { shown: kept, more } = visibleReplies(all, false, new Set(['a']))
    expect(kept.map((r) => r.uri)).toEqual(['b', 'c', 'd'])
    expect(more).toBe(0)
  })

  it('le tri : vos suivis devant, puis la plus récente en haut (ou les plus aimées) ; les réponses d’une réponse restent sous elle, dans l’ordre du temps', () => {
    const t = (h: number) => new Date(Date.UTC(2026, 10, 26, h)).toISOString()
    const all = [
      shown('old', { createdAt: t(8), likes: 9 }),
      shown('old-2', { depth: 2, parentUri: 'old', createdAt: t(12) }),
      shown('old-1', { depth: 2, parentUri: 'old', createdAt: t(10) }),
      shown('new', { createdAt: t(11), likes: 1 }),
      shown('friend', { createdAt: t(7), likes: 0, followed: true }),
    ]
    expect(sortReplies(all, 'recent').map((r) => r.uri)).toEqual(['friend', 'new', 'old', 'old-1', 'old-2'])
    expect(sortReplies(all, 'liked').map((r) => r.uri)).toEqual(['friend', 'old', 'old-1', 'old-2', 'new'])
  })

  it('♡, images et « vous suivez » lus dans la réponse du service ; ♡ posés depuis l’app', () => {
    const r = toFeedReply(raw(at('7'), { likes: 4, followed: true, media: [{ url: 'https://cdn.bsky.app/a.jpg', alt: 'x', type: 'image/jpeg' }, { url: 'javascript:1' }] }))!
    expect(r).toMatchObject({ likes: 4, followed: true, liked: false })
    expect(r.media).toHaveLength(1)
    expect(toFeedReply(raw(at('8'), { likes: -1 }))?.likes).toBeNull()
    const data = withLikedReplies(toFeedReplies({ threads: [], replies: [raw(at('9')), raw(at('10'))] }), new Set([at('10')]))
    expect(data.replies.map((x) => x.liked)).toEqual([false, true])
  })
  it('le 💬 : le nombre du réseau, corrigé de ce que la personne vient de faire et qu’il ne rend pas encore', () => {
    const served = [shown('a'), shown('b'), shown('b1', { depth: 2, parentUri: 'b' })]
    const none = new Set<string>()
    const now = Date.parse('2026-11-26T10:00:30Z')
    const count = (n: number, s: FeedReply[], local: FeedReply[], deleted: Set<string>, at = now) => threadCountWithLocal(n, 'bluesky', s, local, deleted, at)
    expect(count(2, served, [], none)).toBe(2)
    // Au-delà de 2 min, le réseau la compte déjà (jamais servie : au-delà des 100, sous avertissement).
    expect(count(2, served, [shown('mine', { url: 'https://x/mine' })], none, now + 5 * 60_000)).toBe(2)
    // Sa réponse directe pas encore rendue : +1 ; déjà rendue (par clé ou par adresse) : rien.
    expect(count(2, served, [shown('mine', { url: 'https://x/mine' })], none)).toBe(3)
    expect(count(2, served, [shown('a')], none)).toBe(2)
    expect(count(2, [shown('a', { url: 'https://m/1' })], [shown('ap', { url: 'https://m/1' })], none)).toBe(2)
    // Une réponse à une réponse, ou sur l'autre réseau, ne compte pas dans le 💬 du post.
    expect(count(2, served, [shown('m2', { depth: 2, parentUri: 'a', url: 'https://x/m2' }), shown('m3', { platform: 'mastodon', url: 'https://x/m3' })], none)).toBe(2)
    // Supprimée d'ici, encore rendue par le réseau : −1 ; jamais sous 0.
    expect(count(2, served, [], new Set(['a']))).toBe(1)
    expect(count(0, served, [], new Set(['a', 'b']))).toBe(0)
  })
})
