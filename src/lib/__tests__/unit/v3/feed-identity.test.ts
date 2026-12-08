import { describe, expect, it } from 'vitest'
import type { FeedNetworkPost, FeedVideoPost } from '@/lib/types/feed'
import { withPublicAccountBadges } from '@/lib/v3/feed'
import { postAuthorKey, withPostIdentities } from '@/lib/v3/feedIdentity'
import type { MemberBadge } from '@/lib/v3/memberBadge'
import {
  accountOwnerKey,
  normalizeInstance,
  shownIdentity,
  withMemberIdentity,
  type MemberIdentity,
} from '@/lib/v3/memberIdentity'
import { searchAccountLabel } from '@/lib/v3/searchScreen'

/**
 * Une personne, une identité, sur les écrans (29/10 ; étape 3) : les posts, les lignes et
 * les cartes d'un membre portent le nom et la photo de son identité ; « séparément » et les
 * contacts non membres gardent l'affichage d'avant.
 */

const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const BSKY_URI = `at://${DID}/app.bsky.feed.post/3kabc`
const MASTO_URI = 'https://piaille.fr/@marcel/113'

const post = (over: Partial<FeedNetworkPost>): FeedNetworkPost => ({
  platform: 'bluesky', uri: BSKY_URI, url: 'https://bsky.app/x', handle: 'flora.bsky.social', displayName: 'Flora Bsky',
  avatarUrl: 'https://cdn.bsky.app/b.jpg', text: 't', createdAt: '2026-10-29T10:00:00Z', likes: 0, reposts: 0, replies: 0,
  media: [], actions: { liked: false, reposted: false }, twin: null, ...over,
})
const mastoPost = post({ platform: 'mastodon', uri: MASTO_URI, url: MASTO_URI, handle: 'marcel@piaille.fr', displayName: 'Marcus', avatarUrl: 'https://piaille.fr/m.png' })

const FLORA: MemberIdentity = {
  userId: '11111111-1111-4111-8111-111111111111', identityId: '22222222-2222-4222-8222-222222222222', separate: false,
  name: 'Flora F.', nameIsHandle: false, nameNetwork: 'twitter', avatarUrl: 'https://piaille.fr/m.png', badge: null,
}

describe('Identité : le compte auteur d’un post', () => {
  it('Bluesky : le DID de l’at-uri ; Mastodon : pseudo@instance, en minuscules', () => {
    expect(postAuthorKey(post({}))).toBe(`b:${DID}`)
    expect(postAuthorKey(post({ platform: 'mastodon', uri: MASTO_URI, handle: '@Marcel@Piaille.fr' }))).toBe('m:marcel@piaille.fr')
  })

  it('la vidéo d’un membre par son compte auteur ; celle d’une personne morale : rien', () => {
    const video = (author: FeedVideoPost['author']): FeedVideoPost => ({
      ...post({}), platform: 'youtube', uri: 'https://www.youtube.com/watch?v=x', twin: null, author, authorKey: null, views: null, channelHandle: null,
    })
    expect(postAuthorKey(video({ platform: 'bluesky', id: DID }))).toBe(`b:${DID}`)
    expect(postAuthorKey(video({ platform: 'mastodon', id: 'marcel@piaille.fr' }))).toBe('m:marcel@piaille.fr')
    expect(postAuthorKey(video(null))).toBeNull()
  })

  it('la clé d’un compte lié se calcule comme celle du post (instance avec https://)', () => {
    expect(accountOwnerKey({ user_id: 'u', provider: 'bluesky', provider_account_id: DID, username: 'flora.bsky.social', instance: '' })).toBe(`b:${DID}`)
    expect(accountOwnerKey({ user_id: 'u', provider: 'mastodon', provider_account_id: '1', username: 'Marcel', instance: 'https://piaille.fr/' })).toBe('m:marcel@piaille.fr')
    expect(accountOwnerKey({ user_id: 'u', provider: 'twitter', provider_account_id: '1', username: 'x', instance: '' })).toBeNull()
    expect(normalizeInstance('HTTPS://Piaille.fr//')).toBe('piaille.fr')
  })
})

describe('Identité : les posts d’une même personne', () => {
  const identities = new Map([[`b:${DID}`, FLORA], ['m:marcel@piaille.fr', FLORA]])

  it('Bluesky et Mastodon sous le même nom et la même photo ; le pseudo et le réseau de chaque post restent', () => {
    const [bsky, masto] = withPostIdentities([post({}), mastoPost], identities)
    expect([bsky.displayName, masto.displayName]).toEqual(['Flora F.', 'Flora F.'])
    expect([bsky.avatarUrl, masto.avatarUrl]).toEqual([FLORA.avatarUrl, FLORA.avatarUrl])
    expect([bsky.platform, bsky.handle]).toEqual(['bluesky', 'flora.bsky.social'])
    expect([masto.platform, masto.handle]).toEqual(['mastodon', 'marcel@piaille.fr'])
  })

  it('« séparément » : chaque post sous le compte qui l’a publié', () => {
    const separate = new Map([[`b:${DID}`, { ...FLORA, separate: true }]])
    expect(withPostIdentities([post({})], separate)[0].displayName).toBe('Flora Bsky')
  })

  it('un auteur qui n’est pas membre : inchangé', () => {
    const other = post({ uri: 'at://did:plc:zzzzzzzzzzzzzzzzzzzzzzzz/app.bsky.feed.post/1', displayName: 'Politis' })
    expect(withPostIdentities([other], identities)[0]).toEqual(other)
  })
})

describe('Identité : lignes et cartes', () => {
  const row: { id: string; name: string | null; avatarUrl: string | null; badge?: MemberBadge | null } = { id: 'i:x', name: 'Flora Bsky', avatarUrl: 'https://cdn.bsky.app/b.jpg' }

  it('un membre : le nom et la photo de son identité, même sans photo', () => {
    expect(withMemberIdentity(row, FLORA)).toEqual({ id: 'i:x', name: 'Flora F.', avatarUrl: FLORA.avatarUrl, badge: null })
    expect(withMemberIdentity(row, { ...FLORA, avatarUrl: null }).avatarUrl).toBeNull()
  })

  it('le badge (07/12) suit la personne, « séparément » compris ; rien pour un non-membre', () => {
    const badge = { level: 'certified' as const, certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: null }], domains: [] }
    expect(withMemberIdentity(row, { ...FLORA, badge }).badge).toEqual(badge)
    const separate = withMemberIdentity(row, { ...FLORA, separate: true, badge })
    expect(separate).toMatchObject({ name: row.name, avatarUrl: row.avatarUrl, badge })
    expect(withMemberIdentity(row, undefined)).toBe(row)
    const posts = withPostIdentities([post({})], new Map([[`b:${DID}`, { ...FLORA, separate: true, badge }]]))
    expect(posts[0]).toMatchObject({ displayName: 'Flora Bsky', badge })
  })

  it('« séparément » ou pas de membre : la ligne d’avant', () => {
    expect(withMemberIdentity(row, { ...FLORA, separate: true })).toBe(row)
    expect(withMemberIdentity(row, undefined)).toBe(row)
    expect(shownIdentity({ ...FLORA, separate: true })).toBeNull()
  })

  it('recherche : le nom d’un membre en texte principal, sinon le pseudo', () => {
    expect(searchAccountLabel({ identityId: 'x', handle: 'flora.bsky.social', name: 'Flora F.' })).toBe('Flora F.')
    expect(searchAccountLabel({ identityId: 'x', handle: 'flora.bsky.social', name: null })).toBe('@flora.bsky.social')
    expect(searchAccountLabel({ identityId: null, handle: null, name: 'Ambassade' })).toBe('Ambassade')
  })
})

describe('Badge d’une personne morale sur ses posts (08/12)', () => {
  const ORG = '33333333-3333-4333-8333-333333333333'
  const verified: MemberBadge = { level: 'verified', organisation: true, certifications: [], domains: [{ domain: 'lemonde.fr', path: '', via: 'bluesky_handle', verifier: null, at: null }] }
  const certified: MemberBadge = { level: 'certified', certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: null }], domains: [] }
  const badges = { byId: new Map([[ORG, verified]]), byTwitterId: new Map(), byUsername: new Map([['lemonde', verified]]) }

  it('un post Bluesky par l’id de la personne morale, une vidéo par son pseudo X ; rien pour les autres', () => {
    const video: FeedVideoPost = { ...post({}), platform: 'youtube', uri: 'https://www.youtube.com/watch?v=x', handle: '@LeMonde', twin: null, author: null, authorKey: null, views: null, channelHandle: null }
    const memberVideo: FeedVideoPost = { ...video, author: { platform: 'bluesky', id: DID } }
    const out = withPublicAccountBadges([post({}), mastoPost, video, memberVideo], new Map([[BSKY_URI, ORG]]), badges)
    expect(out.map(p => p.badge ?? null)).toEqual([verified, null, verified, null])
  })

  it('une personne morale qui est aussi membre : les deux badges réunis, certifié l’emporte, rien n’est écrasé', () => {
    const withOrg = withPublicAccountBadges([post({})], new Map([[BSKY_URI, ORG]]), badges)
    const [served] = withPostIdentities(withOrg, new Map([[`b:${DID}`, { ...FLORA, badge: certified }]]))
    expect(served.badge).toEqual({ level: 'certified', organisation: true, certifications: certified.certifications, domains: verified.domains })
    const [alone] = withPostIdentities(withOrg, new Map([[`b:${DID}`, FLORA]]))
    expect(alone.badge).toEqual(verified)
  })
})
