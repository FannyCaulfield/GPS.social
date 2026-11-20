import { describe, expect, it } from 'vitest'
import {
  FeedActionBodySchema,
  bareHost,
  isBlueskyReauthError,
  isFeedPostUri,
  isInstanceDownError,
  retryAfterSeconds,
  sameMastodonStatus,
} from '@/lib/v3/feedActions'
import {
  MASTODON_APP_SCOPES,
  MASTODON_LEGACY_SCOPES,
  mastodonScopeAllows,
  mastodonScopesCover,
} from '@/lib/v3/mastodonScopes'

/** Règles pures de F10 : forme des uri, rapprochement d'un statut, erreurs des réseaux, droits Mastodon. */

const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lxyzabc2def'

describe('uri des posts', () => {
  it('Bluesky : un at-uri de post porté par un DID', () => {
    expect(isFeedPostUri('bluesky', AT_URI)).toBe(true)
    expect(isFeedPostUri('bluesky', 'at://did:web:example.com/app.bsky.feed.post/3lxyz')).toBe(true)
    // Un handle, une autre collection, une adresse web : refusés.
    expect(isFeedPostUri('bluesky', 'at://alice.bsky.social/app.bsky.feed.post/3lxyz')).toBe(false)
    expect(isFeedPostUri('bluesky', 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.like/3lxyz')).toBe(false)
    expect(isFeedPostUri('bluesky', 'https://bsky.app/profile/alice/post/3lxyz')).toBe(false)
  })

  it('Mastodon : une adresse https, hôte nu', () => {
    expect(isFeedPostUri('mastodon', 'https://piaille.fr/@flora/113000000000000001')).toBe(true)
    expect(isFeedPostUri('mastodon', 'https://xn--bcher-kva.example/users/a/statuses/1')).toBe(true)
    expect(isFeedPostUri('mastodon', 'http://piaille.fr/@flora/1')).toBe(false)
    expect(isFeedPostUri('mastodon', 'https://piaille.fr:8443/@flora/1')).toBe(false)
    expect(isFeedPostUri('mastodon', 'https://user:pw@piaille.fr/@flora/1')).toBe(false)
    expect(isFeedPostUri('mastodon', 'https://piaille.fr/@flora/1?x=1')).toBe(false)
    expect(isFeedPostUri('mastodon', AT_URI)).toBe(false)
  })

  it('le schéma refuse un uri qui ne va pas avec le réseau, et tout champ en trop', () => {
    expect(FeedActionBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI }).success).toBe(true)
    expect(FeedActionBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, undo: true }).success).toBe(true)
    expect(FeedActionBodySchema.safeParse({ platform: 'mastodon', uri: AT_URI }).success).toBe(false)
    expect(FeedActionBodySchema.safeParse({ platform: 'twitter', uri: AT_URI }).success).toBe(false)
    expect(FeedActionBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, undo: 'true' }).success).toBe(false)
    expect(FeedActionBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, cid: 'bafy' }).success).toBe(false)
    expect(FeedActionBodySchema.safeParse({ platform: 'bluesky' }).success).toBe(false)
  })
})

describe('sameMastodonStatus', () => {
  const wanted = 'https://mamot.fr/@mediapart/113000000000000042'

  it('même adresse, à la casse et au / final près', () => {
    expect(sameMastodonStatus({ url: wanted }, wanted)).toBe(true)
    expect(sameMastodonStatus({ url: 'https://Mamot.fr/@mediapart/113000000000000042/' }, wanted)).toBe(true)
    expect(sameMastodonStatus({ uri: wanted, url: null }, wanted)).toBe(true)
  })

  it('même hôte et même identifiant sous une autre forme de chemin', () => {
    expect(sameMastodonStatus({ uri: 'https://mamot.fr/users/mediapart/statuses/113000000000000042' }, wanted)).toBe(true)
  })

  it('un autre statut qui cite l’adresse, ou le même identifiant ailleurs : non', () => {
    expect(sameMastodonStatus({ url: 'https://piaille.fr/@flora/113000000000000099' }, wanted)).toBe(false)
    expect(sameMastodonStatus({ url: 'https://piaille.fr/@x/113000000000000042' }, wanted)).toBe(false)
    expect(sameMastodonStatus({}, wanted)).toBe(false)
  })
})

describe('bareHost', () => {
  it('retire le protocole et le chemin', () => {
    expect(bareHost('https://Piaille.fr/')).toBe('piaille.fr')
    expect(bareHost('piaille.fr')).toBe('piaille.fr')
    expect(bareHost('')).toBeNull()
    expect(bareHost(null)).toBeNull()
  })
})

describe('retryAfterSeconds', () => {
  const now = Date.parse('2026-10-06T12:00:00Z')

  it('Mastodon : X-RateLimit-Reset est une date ISO', () => {
    const headers = new Headers({ 'X-RateLimit-Reset': '2026-10-06T12:04:00Z' })
    expect(retryAfterSeconds(headers, now)).toBe(240)
  })

  it('Bluesky : ratelimit-reset est une heure Unix, dans un objet simple', () => {
    expect(retryAfterSeconds({ 'ratelimit-reset': String(now / 1000 + 90) }, now)).toBe(90)
  })

  it('Retry-After l’emporte ; rien de lisible → 5 minutes ; jamais plus de 24 h', () => {
    expect(retryAfterSeconds(new Headers({ 'Retry-After': '30', 'X-RateLimit-Reset': '2026-10-06T13:00:00Z' }), now)).toBe(30)
    expect(retryAfterSeconds(undefined, now)).toBe(300)
    expect(retryAfterSeconds(new Headers({ 'X-RateLimit-Reset': '2026-10-06T11:00:00Z' }), now)).toBe(300)
    expect(retryAfterSeconds(new Headers({ 'Retry-After': '999999' }), now)).toBe(86400)
  })
})

describe('erreurs des réseaux', () => {
  it('session Bluesky perdue : reconnexion', () => {
    expect(isBlueskyReauthError(new Error('invalid_grant: refresh token revoked'))).toBe(true)
    expect(isBlueskyReauthError(new Error('The session was deleted by another process'))).toBe(true)
    expect(isBlueskyReauthError(new Error('fetch failed'))).toBe(false)
  })

  it('instance qui ne sert plus (domaine, certificat), pas une panne passagère', () => {
    expect(isInstanceDownError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))).toBe(true)
    expect(isInstanceDownError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_HAS_EXPIRED' } }))).toBe(true)
    expect(isInstanceDownError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))).toBe(false)
    expect(isInstanceDownError(new Error('The operation was aborted due to timeout'))).toBe(false)
  })
})

describe('droits Mastodon', () => {
  it('les droits d’avant F10 permettent de partager, pas de liker', () => {
    expect(mastodonScopeAllows(MASTODON_LEGACY_SCOPES, 'write:statuses')).toBe(true)
    expect(mastodonScopeAllows(MASTODON_LEGACY_SCOPES, 'write:favourites')).toBe(false)
    expect(mastodonScopeAllows(MASTODON_APP_SCOPES, 'write:favourites')).toBe(true)
  })

  it('le droit parent couvre le droit fin ; un jeton `read` (carte Fediverse) ne permet rien', () => {
    expect(mastodonScopeAllows('read write', 'write:favourites')).toBe(true)
    expect(mastodonScopeAllows('read', 'write:statuses')).toBe(false)
    expect(mastodonScopeAllows(null, 'write:statuses')).toBe(false)
    expect(mastodonScopeAllows('read', 'read:search')).toBe(true)
  })

  it('une application d’avant F10 ne couvre pas ce qu’on demande maintenant', () => {
    expect(mastodonScopesCover(MASTODON_LEGACY_SCOPES, MASTODON_APP_SCOPES)).toBe(false)
    expect(mastodonScopesCover(MASTODON_APP_SCOPES, MASTODON_APP_SCOPES)).toBe(true)
    expect(mastodonScopesCover('read write', MASTODON_APP_SCOPES)).toBe(true)
    expect(mastodonScopesCover(undefined, MASTODON_APP_SCOPES)).toBe(false)
  })
})
