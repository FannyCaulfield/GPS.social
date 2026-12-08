import { describe, expect, it } from 'vitest'
import { mapScreenKey } from '@/lib/repositories/graph/pg-graph-map-repository'
import { mapScreenFollowableIds, mapScreenSearchAccount } from '@/components/v3/map/MapSelectionSheet'
import { feedPostIsOrganisation, toFeedPost } from '@/lib/v3/feed'
import { searchProfilePlaceholder } from '@/lib/v3/searchScreen'
import type { GraphMapScreenAccount } from '@/lib/types/graphMap'
import type { SearchAccount } from '@/lib/types/search'

/**
 * Les personnes morales dans le « @ » et l'étiquette « Organisation » (08/12, 181) : la clé d'une ligne,
 * les identités qu'on peut suivre, le niveau passé à la ligne et à la carte de profil, et le post d'une
 * organisation reconnu dans le feed.
 */

const ID = '22222222-2222-2222-2222-222222222222'
const member: GraphMapScreenAccount = {
  key: `i:${ID}`, identityId: ID, level: 'graph', name: 'Marie', handle: 'marie.bsky.social', handleNetwork: 'bluesky',
  avatarUrl: null, community: 3, x: 0.4, y: 0.3, picked: 'top',
}
const organisation: GraphMapScreenAccount = {
  key: 'x:1234567', identityId: null, level: 'legal', name: 'Radio France', handle: 'radiofrance.fr', handleNetwork: 'bluesky',
  avatarUrl: null, community: 2, x: 0.5, y: 0.3, picked: 'top',
}

describe('la clé d’une ligne du « @ » (181)', () => {
  it('une identité : i:<uuid> ; une personne morale sans identité : sa clé x:, sans identité', () => {
    expect(mapScreenKey(ID, `i:${ID}`)).toEqual({ key: `i:${ID}`, identityId: ID })
    // Une base d'avant 181 ne rend pas person_key : l'identité suffit.
    expect(mapScreenKey(ID, null)).toEqual({ key: `i:${ID}`, identityId: ID })
    expect(mapScreenKey(null, 'x:1234567')).toEqual({ key: 'x:1234567', identityId: null })
    // Les comptes X de test ont un id négatif ; un id récent a 19 chiffres.
    expect(mapScreenKey(null, 'x:-42')).toEqual({ key: 'x:-42', identityId: null })
    expect(mapScreenKey(null, 'x:1866123456789012345')).toEqual({ key: 'x:1866123456789012345', identityId: null })
  })

  it('illisibles : écartées', () => {
    expect(mapScreenKey(null, null)).toBeNull()
    expect(mapScreenKey(null, 'x:abc')).toBeNull()
    expect(mapScreenKey(null, `i:${ID}`)).toBeNull()
    expect(mapScreenKey('pas-un-uuid', null)).toBeNull()
    expect(mapScreenKey(null, 'x:9999999999999999999')).toBeNull()
  })
})

describe('la liste du « @ » avec des organisations', () => {
  it('seules les identités se cochent et se suivent', () => {
    expect(mapScreenFollowableIds([member, organisation])).toEqual([ID])
    expect(mapScreenFollowableIds([organisation])).toEqual([])
  })

  it('la ligne garde le niveau : `legal` donne l’étiquette « Organisation » et la carte d’une personne morale', () => {
    expect(mapScreenSearchAccount(organisation)).toMatchObject({ id: 'x:1234567', identityId: null, level: 'legal' })
    expect(mapScreenSearchAccount(member)).toMatchObject({ id: `i:${ID}`, identityId: ID, level: 'graph' })
  })

  it('la carte de profil, le temps d’être lue, sait que c’est une organisation', () => {
    const account: SearchAccount = {
      id: 'x:1', identityId: null, handle: 'radiofrance.fr', handleNetwork: 'bluesky', name: 'Radio France', avatarUrl: null,
      community: 2, relation: null, level: 'legal', networks: ['bluesky'],
    }
    expect(searchProfilePlaceholder(account).level).toBe('legal')
  })
})

describe('le post d’une organisation (feed, recherche, 💬)', () => {
  const raw = {
    platform: 'bluesky', uri: 'at://did:plc:a/app.bsky.feed.post/1', url: 'https://bsky.app/profile/a/post/1', handle: 'radiofrance.fr',
    created_at: '2026-12-08T10:00:00Z', text: 'Bonjour',
  }

  it('un post rendu avec son public_account_id : organisation ; sans : un membre', () => {
    const org = toFeedPost({ ...raw, public_account_id: '6f1c0f7e-6b0c-4b9d-9a8a-0d8c2f8e1a11' })
    expect(org).not.toBeNull()
    expect(feedPostIsOrganisation(org!)).toBe(true)
    const memberPost = toFeedPost(raw)
    expect(memberPost && 'organisation' in memberPost).toBe(false)
    expect(feedPostIsOrganisation(memberPost!)).toBe(false)
  })

  it('une vidéo sans compte auteur membre : organisation ; celle d’un membre : non', () => {
    const video = {
      platform: 'youtube', uri: 'https://www.youtube.com/watch?v=abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk',
      handle: 'radiofrance', created_at: '2026-12-08T10:00:00Z', text: 'Une vidéo',
    }
    const org = toFeedPost(video)
    expect(org?.platform).toBe('youtube')
    expect(feedPostIsOrganisation(org!)).toBe(true)
    const mine = toFeedPost({ ...video, author_platform: 'bluesky', author_id: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' })
    expect(mine?.platform === 'youtube' && mine.author !== null).toBe(true)
    expect(feedPostIsOrganisation(mine!)).toBe(false)
  })
})
