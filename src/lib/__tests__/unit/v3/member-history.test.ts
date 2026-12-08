import { describe, expect, it } from 'vitest'
import {
  MEMBER_HISTORY_KINDS,
  blueskyPostUrl,
  feedHistoryKind,
  linkedAccountLabel,
  mastodonAuthor,
  signInPlatform,
} from '@/lib/v3/memberHistory'

/** « Votre historique », H2 : les règles pures du journal (network.member_history, 136). */

describe('feedHistoryKind', () => {
  it('un geste et son annulation', () => {
    expect(feedHistoryKind('like', false)).toBe('like')
    expect(feedHistoryKind('like', true)).toBe('unlike')
    expect(feedHistoryKind('repost', false)).toBe('repost')
    expect(feedHistoryKind('repost', true)).toBe('unrepost')
  })

  it('les onze sortes de la contrainte CHECK (136, 139 : sign_in, 167 : les signets, 184 : archive_delete), ni plus ni moins', () => {
    expect([...MEMBER_HISTORY_KINDS].sort()).toEqual(
      ['account_link', 'account_unlink', 'archive_delete', 'bookmark', 'identity_change', 'like', 'repost', 'sign_in', 'unbookmark', 'unlike', 'unrepost']
    )
  })

  it('le réseau d’une connexion : piaille = Mastodon, un fournisseur inconnu = rien', () => {
    expect(signInPlatform('piaille')).toBe('mastodon')
    expect(signInPlatform('fediverse')).toBe('fediverse')
    expect(signInPlatform('bluesky')).toBe('bluesky')
    expect(signInPlatform('credentials')).toBeNull()
    expect(signInPlatform(undefined)).toBeNull()
  })
})

describe('blueskyPostUrl', () => {
  const uri = 'at://did:plc:abc/app.bsky.feed.post/3lpost'

  it('sous le handle de l’auteur', () => {
    expect(blueskyPostUrl(uri, 'auteur.bsky.social')).toBe('https://bsky.app/profile/auteur.bsky.social/post/3lpost')
  })

  it('sans handle : sous le DID', () => {
    expect(blueskyPostUrl(uri, null)).toBe('https://bsky.app/profile/did%3Aplc%3Aabc/post/3lpost')
    expect(blueskyPostUrl(uri, '  ')).toBe('https://bsky.app/profile/did%3Aplc%3Aabc/post/3lpost')
  })

  it('autre chose qu’un post : null', () => {
    expect(blueskyPostUrl('at://did:plc:abc/app.bsky.feed.like/3l', 'a')).toBeNull()
    expect(blueskyPostUrl('https://bsky.app/profile/a/post/3l', 'a')).toBeNull()
  })
})

describe('mastodonAuthor', () => {
  it('garde pseudo@instance ; complète un compte de l’instance qui a répondu', () => {
    expect(mastodonAuthor('mediapart@mamot.fr', 'piaille.fr')).toBe('mediapart@mamot.fr')
    expect(mastodonAuthor('voisin', 'piaille.fr')).toBe('voisin@piaille.fr')
    expect(mastodonAuthor('@voisin', 'piaille.fr')).toBe('voisin@piaille.fr')
  })

  it('rien : null', () => {
    expect(mastodonAuthor(undefined, 'piaille.fr')).toBeNull()
    expect(mastodonAuthor('  ', 'piaille.fr')).toBeNull()
  })
})

describe('linkedAccountLabel', () => {
  it('Bluesky, X : le pseudo ; Mastodon : pseudo@instance', () => {
    expect(linkedAccountLabel({ provider: 'bluesky', username: 'alice.bsky.social', instance: '' })).toBe('alice.bsky.social')
    expect(linkedAccountLabel({ provider: 'twitter', username: '@alice' })).toBe('alice')
    expect(linkedAccountLabel({ provider: 'mastodon', username: 'alice', instance: 'https://piaille.fr' })).toBe('alice@piaille.fr')
    expect(linkedAccountLabel({ provider: 'mastodon', username: 'alice', instance: '' })).toBe('alice')
  })

  it('YouTube, LinkedIn : jamais l’e-mail ; sans pseudo : null', () => {
    expect(linkedAccountLabel({ provider: 'youtube', username: 'alice@gmail.com' })).toBeNull()
    expect(linkedAccountLabel({ provider: 'linkedin', username: 'alice@exemple.fr' })).toBeNull()
    expect(linkedAccountLabel({ provider: 'bluesky', username: null })).toBeNull()
  })
})
