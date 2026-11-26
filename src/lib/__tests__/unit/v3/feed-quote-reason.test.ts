import { describe, expect, it } from 'vitest'
import { toFeedQuote } from '@/lib/v3/feed'

/** Un post cité non disponible dit pourquoi, quand le service le sait (26/11). */
describe('post cité non disponible : la raison', () => {
  const base = { status: 'unavailable', platform: 'bluesky', uri: 'at://did:plc:x/app.bsky.feed.post/1', url: 'https://bsky.app/profile/did:plc:x/post/1' }

  it('les trois raisons connues passent, rien d’autre', () => {
    expect(toFeedQuote({ ...base, reason: 'login_required' }, 'bluesky')).toMatchObject({ status: 'unavailable', reason: 'login_required' })
    expect(toFeedQuote({ ...base, reason: 'restricted' }, 'bluesky')).toMatchObject({ reason: 'restricted' })
    expect(toFeedQuote({ ...base, reason: 'deleted' }, 'bluesky')).toMatchObject({ reason: 'deleted' })
    expect(toFeedQuote({ ...base, reason: 'whatever' }, 'bluesky')).not.toHaveProperty('reason')
    expect(toFeedQuote(base, 'bluesky')).not.toHaveProperty('reason')
  })

  it('jamais rien de l’auteur, même si le service en envoyait', () => {
    const quote = toFeedQuote({ ...base, reason: 'login_required', handle: 'lauryanne', text: 'secret' }, 'bluesky')
    expect(quote).not.toHaveProperty('handle')
    expect(quote).not.toHaveProperty('text')
  })
})
