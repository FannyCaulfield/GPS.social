import { describe, expect, it } from 'vitest'
import { blueskyBotAccount, mastodonBotAccount } from '@/lib/v3/botAccounts'

describe('botAccounts (Accompagnement personnalisé)', () => {
  it('nomme et lie le compte Bluesky du bot', () => {
    expect(blueskyBotAccount('@gps.bsky.social')).toEqual({ label: '@gps.bsky.social', href: 'https://bsky.app/profile/gps.bsky.social' })
    expect(blueskyBotAccount('')).toBeNull()
    expect(blueskyBotAccount(undefined)).toBeNull()
    expect(blueskyBotAccount('javascript:alert(1)')).toBeNull()
  })

  it('nomme et lie le compte Mastodon du bot (compte@instance)', () => {
    expect(mastodonBotAccount('gps@mastodon.social')).toEqual({ label: '@gps@mastodon.social', href: 'https://mastodon.social/@gps' })
    expect(mastodonBotAccount('gps')).toBeNull()
    expect(mastodonBotAccount('gps@evil.example/../x')).toBeNull()
  })
})
