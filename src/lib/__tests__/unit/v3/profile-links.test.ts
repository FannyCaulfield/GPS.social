import { describe, expect, it } from 'vitest'
import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import {
  DEFAULT_PROFILE_LINK_VIEWER,
  accountHref,
  blueskyProfileUrl,
  mastodonProfileUrl,
  profileLinkViewer,
  twitterProfileUrl,
} from '@/lib/v3/profileLinks'

/** Les liens des pseudos X, Bluesky et Mastodon de la carte de profil (03/11). */

const account = (network: MyNetworkAccount['network'], handle: string | null, instance: string | null = null): MyNetworkAccount => ({
  network,
  accountId: null,
  handle,
  instance,
  followedViaGps: false,
})

describe('X', () => {
  it('le profil x.com, avec ou sans @', () => {
    expect(twitterProfileUrl('FRANCE24')).toBe('https://x.com/FRANCE24')
    expect(twitterProfileUrl('@jack_1')).toBe('https://x.com/jack_1')
  })

  it('pas de lien : vide, e-mail, trop long, caractères hors de X', () => {
    expect(twitterProfileUrl(null)).toBeNull()
    expect(twitterProfileUrl('')).toBeNull()
    expect(twitterProfileUrl('@')).toBeNull()
    expect(twitterProfileUrl('alice@gmail.com')).toBeNull()
    expect(twitterProfileUrl('a_very_long_handle_1')).toBeNull()
    expect(twitterProfileUrl('javascript:alert(1)')).toBeNull()
    expect(twitterProfileUrl('jack/../evil')).toBeNull()
  })
})

describe('Bluesky', () => {
  it('bsky.app pour une personne sur Bluesky, mu.social pour une personne sur Eurosky', () => {
    expect(blueskyProfileUrl('alice.bsky.social', 'bluesky')).toBe('https://bsky.app/profile/alice.bsky.social')
    expect(blueskyProfileUrl('@Alice.bsky.social', 'bluesky')).toBe('https://bsky.app/profile/alice.bsky.social')
    expect(blueskyProfileUrl('france24.com', 'eurosky')).toBe('https://mu.social/profile/france24.com')
  })

  it('pas de lien : vide, e-mail, DID, pas un domaine', () => {
    expect(blueskyProfileUrl(null, 'bluesky')).toBeNull()
    expect(blueskyProfileUrl('', 'bluesky')).toBeNull()
    expect(blueskyProfileUrl('alice@gmail.com', 'bluesky')).toBeNull()
    expect(blueskyProfileUrl('did:plc:abc123', 'bluesky')).toBeNull()
    expect(blueskyProfileUrl('alice', 'bluesky')).toBeNull()
    expect(blueskyProfileUrl('alice.bsky.social/../x', 'bluesky')).toBeNull()
  })
})

describe('Mastodon', () => {
  it('sans compte Mastodon chez la personne qui regarde : l’instance de la personne affichée', () => {
    expect(mastodonProfileUrl({ handle: 'alice@piaille.fr', instance: null }, null)).toBe('https://piaille.fr/@alice')
    expect(mastodonProfileUrl({ handle: '@alice', instance: 'piaille.fr' }, null)).toBe('https://piaille.fr/@alice')
    expect(mastodonProfileUrl({ handle: 'alice', instance: 'https://Piaille.fr/' }, null)).toBe('https://piaille.fr/@alice')
  })

  it('avec une instance Mastodon chez la personne qui regarde : le profil vu de chez elle', () => {
    expect(mastodonProfileUrl({ handle: 'alice@piaille.fr', instance: null }, 'mastodon.social')).toBe('https://mastodon.social/@alice@piaille.fr')
    // Même instance : l'adresse courte.
    expect(mastodonProfileUrl({ handle: 'alice@piaille.fr', instance: null }, 'piaille.fr')).toBe('https://piaille.fr/@alice')
  })

  it('pas de lien : vide, instance absente ou illisible, pseudo à plusieurs @', () => {
    expect(mastodonProfileUrl({ handle: null, instance: 'piaille.fr' }, null)).toBeNull()
    expect(mastodonProfileUrl({ handle: '', instance: 'piaille.fr' }, null)).toBeNull()
    expect(mastodonProfileUrl({ handle: 'alice', instance: null }, null)).toBeNull()
    expect(mastodonProfileUrl({ handle: 'alice', instance: 'localhost' }, null)).toBeNull()
    expect(mastodonProfileUrl({ handle: 'alice@b@piaille.fr', instance: null }, null)).toBeNull()
    expect(mastodonProfileUrl({ handle: 'al ice@piaille.fr', instance: null }, null)).toBeNull()
  })
})

describe('la personne qui regarde', () => {
  it('sans compte : bsky.app et l’instance de la personne affichée', () => {
    expect(profileLinkViewer({})).toEqual(DEFAULT_PROFILE_LINK_VIEWER)
    expect(profileLinkViewer(null)).toEqual(DEFAULT_PROFILE_LINK_VIEWER)
  })

  it('Eurosky (pseudo en .eurosky.social, résolu par la session) et son instance Mastodon', () => {
    expect(
      profileLinkViewer({ bluesky: { networkId: 'eurosky', input: 'me.eurosky.social' }, mastodon: { networkId: 'mastodon', input: 'mastodon.social' } }),
    ).toEqual({ blueskyApp: 'eurosky', mastodonInstance: 'mastodon.social' })
    expect(profileLinkViewer({ bluesky: { networkId: 'bluesky', input: 'me.bsky.social' } }).blueskyApp).toBe('bluesky')
  })

  it('une instance du Fediverse qui n’est pas un Mastodon ne sert pas d’instance de lecture', () => {
    expect(profileLinkViewer({ mastodon: { networkId: 'fediverse', input: 'pixelfed.social' } }).mastodonInstance).toBeNull()
    expect(profileLinkViewer({ mastodon: { networkId: 'mastodon', input: '' } }).mastodonInstance).toBeNull()
  })
})

describe('accountHref, la carte de profil', () => {
  const viewer = { blueskyApp: 'eurosky' as const, mastodonInstance: 'mastodon.social' }

  it('un lien par réseau', () => {
    expect(accountHref(account('twitter', '@FRANCE24'), viewer)).toBe('https://x.com/FRANCE24')
    expect(accountHref(account('bluesky', 'france24.com'), viewer)).toBe('https://mu.social/profile/france24.com')
    expect(accountHref(account('mastodon', 'alice@piaille.fr', 'piaille.fr'), viewer)).toBe('https://mastodon.social/@alice@piaille.fr')
  })

  it('un pseudo vide ou une instance absente : pas de lien', () => {
    expect(accountHref(account('twitter', null), viewer)).toBeNull()
    expect(accountHref(account('bluesky', ''), viewer)).toBeNull()
    expect(accountHref(account('mastodon', 'alice'), DEFAULT_PROFILE_LINK_VIEWER)).toBeNull()
  })
})
