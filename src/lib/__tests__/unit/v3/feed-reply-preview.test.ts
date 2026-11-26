import { describe, expect, it } from 'vitest'
import { toFeedPost, toReplyPreview } from '@/lib/v3/feed'

/** L'avant-goût des réponses sous un post replié (`reply_preview` du service, 26/11). */
describe('avant-goût des réponses', () => {
  it('nettoyé (HTML Mastodon, espaces), coupé à 280 caractères ; mal formé = rien', () => {
    expect(toReplyPreview({ platform: 'mastodon', handle: 'bob@m.a', text: '<p>Salut &amp;</p><p>merci</p>', member: true })).toMatchObject({
      text: 'Salut & merci',
      member: true,
      followed: false,
      displayName: null,
    })
    expect(toReplyPreview({ platform: 'bluesky', handle: 'a', text: 'x'.repeat(400) })?.text).toHaveLength(280)
    expect(toReplyPreview({ platform: 'bluesky', handle: 'a', text: '   ' })).toBeNull()
    expect(toReplyPreview({ platform: 'youtube', handle: 'a', text: 'x' })).toBeNull()
    expect(toReplyPreview({ platform: 'bluesky', handle: 'a', text: 'x', avatar_url: 'http://x/a.png' })?.avatarUrl).toBeNull()
  })

  it('posé sur le post du feed quand le service le donne', () => {
    const post = toFeedPost({
      platform: 'bluesky', uri: 'at://did:plc:a/app.bsky.feed.post/1', url: 'https://bsky.app/x', handle: 'a', text: 't',
      created_at: '2026-11-26T10:00:00Z', likes: 1, reposts: 0, replies: 1,
      reply_preview: { platform: 'bluesky', handle: 'alice', text: 'oui', followed: true },
    })
    expect(post && 'replyPreview' in post ? post.replyPreview : null).toMatchObject({ handle: 'alice', followed: true })
  })
})
