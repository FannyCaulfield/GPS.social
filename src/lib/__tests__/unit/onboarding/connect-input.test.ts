import { describe, expect, it } from 'vitest'
import { cleanBlueskyHandle, parseInstanceInput, serverNeedle } from '@/lib/onboarding/connectInput'

describe('parseInstanceInput — ce qu’on écrit dans la carte Mastodon ou Fediverse', () => {
  it.each([
    ['mastodon.social', false],
    ['  Mastodon.Social ', false],
    ['@marie@mastodon.social', true],
    ['marie@mastodon.social', true],
    ['@marie_d@Mastodon.social', true],
    ['https://mastodon.social/@marie', true],
    ['https://mastodon.social', true],
    ['mastodon.social/about?x=1', true],
    ['\u202a@marie@mastodon.social\u202c', true],
  ])('« %s » → mastodon.social', (raw, extracted) => {
    expect(parseInstanceInput(raw)).toEqual({ kind: 'host', host: 'mastodon.social', extracted })
  })

  it.each(['', '   ', '\u200b'])('rien d’écrit (« %s »)', (raw) => {
    expect(parseInstanceInput(raw)).toEqual({ kind: 'empty' })
  })

  it.each(['marie', '@marie', '@marie_d', 'hélène', '@marie@', '@marie@mastodon'])('« %s » : il manque le serveur', (raw) => {
    expect(parseInstanceInput(raw)).toEqual({ kind: 'missing_server' })
  })

  it.each(['pas une instance', 'mastodon .social', '@marie@-x.fr', 'a..b'])('« %s » : pas une adresse', (raw) => {
    expect(parseInstanceInput(raw)).toEqual({ kind: 'invalid' })
  })

  it.each([
    ['marie.bsky.social', 'bluesky', 'marie.bsky.social'],
    ['@Marie.bsky.social', 'bluesky', 'marie.bsky.social'],
    ['bsky.social', 'bluesky', null],
    ['marie@bsky.social', 'bluesky', null],
    ['marie.eurosky.social', 'eurosky', 'marie.eurosky.social'],
    ['https://bsky.app/profile/marie.fr', 'bluesky', 'marie.fr'],
    ['https://bsky.app/profile/marie.fr/post/3k', 'bluesky', 'marie.fr'],
    ['https://bsky.app/profile/did:plc:abc', 'bluesky', null],
    ['bsky.app', 'bluesky', null],
  ])('« %s » : un compte %s', (raw, networkId, handle) => {
    expect(parseInstanceInput(raw)).toEqual({ kind: 'bluesky', account: { networkId, handle } })
  })

  it('un serveur Mastodon dont le nom finit pareil n’est pas Bluesky', () => {
    expect(parseInstanceInput('notbsky.social')).toMatchObject({ kind: 'host', host: 'notbsky.social' })
  })
})

describe('serverNeedle — ce qu’on cherche dans la liste pendant la saisie', () => {
  it.each([
    ['masto', 'masto'],
    ['@marie', ''],
    ['@marie@', ''],
    ['@marie@pia', ''],
    ['marie@pia', ''],
    ['@marie@piaille.fr', ''],
    ['https://mastodon.social/@marie', 'mastodon.social'],
  ])('« %s » → « %s »', (raw, needle) => {
    expect(serverNeedle(raw)).toBe(needle)
  })
})

describe('cleanBlueskyHandle', () => {
  it.each([
    ['@Marie.bsky.social', 'marie.bsky.social'],
    ['\u202a@marie.fr\u202c', 'marie.fr'],
    ['https://bsky.app/profile/marie.fr', 'marie.fr'],
    ['marie@exemple.fr', 'marie@exemple.fr'],
    [' @ ', null],
    ['', null],
  ])('« %s » → %s', (raw, handle) => {
    expect(cleanBlueskyHandle(raw)).toBe(handle)
  })
})
