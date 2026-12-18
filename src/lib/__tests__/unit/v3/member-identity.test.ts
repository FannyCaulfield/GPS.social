import { describe, expect, it } from 'vitest'
import {
  accountProfileToStore,
  httpsImageUrl,
  identityNoticeFrom,
  identityNoticeOpensOn,
  memberIdentitiesByUser,
  profileCommunityPreview,
  separateHasEffect,
  toIdentitySettings,
  toMemberIdentity,
  type MemberIdentityAccountRow,
  type MemberIdentityRow,
} from '@/lib/v3/memberIdentity'

/** Une personne, une identité (29/10 ; 102) : ce que l'app garde et ce qu'elle sert. */

const USER = '11111111-1111-4111-8111-111111111111'
const IDENTITY = '22222222-2222-4222-8222-222222222222'

function row(overrides: Partial<MemberIdentityRow> = {}): MemberIdentityRow {
  return {
    user_id: USER,
    identity_id: IDENTITY,
    separate: false,
    name: 'Flora',
    name_is_handle: false,
    name_network: 'bluesky',
    name_account_id: '33333333-3333-4333-8333-333333333333',
    avatar_url: 'https://cdn.bsky.app/img/avatar/plain/did:plc:abc/x@jpeg',
    avatar_network: 'bluesky',
    avatar_account_id: '33333333-3333-4333-8333-333333333333',
    ...overrides,
  }
}

describe('Identité : ce qu’on garde d’une connexion', () => {
  it('le nom affiché, espaces resserrés, et la photo en https', () => {
    expect(accountProfileToStore('bluesky', { displayName: '  Flora   F. ', avatar: 'https://cdn.bsky.app/a.jpg', username: 'flora.bsky.social' }))
      .toEqual({ name: 'Flora F.', avatar: 'https://cdn.bsky.app/a.jpg' })
  })

  it('un nom égal au pseudo n’est pas un nom (le callback Fediverse remplace un nom absent par le pseudo)', () => {
    expect(accountProfileToStore('mastodon', { displayName: 'marcel', avatar: null, username: 'marcel' })).toBeNull()
    expect(accountProfileToStore('mastodon', { displayName: 'Marcel', avatar: 'https://piaille.fr/a.png', username: 'marcel' }))
      .toEqual({ name: null, avatar: 'https://piaille.fr/a.png' })
    expect(accountProfileToStore('bluesky', { displayName: 'flora.bsky.social', username: 'flora.bsky.social' })).toBeNull()
  })

  it('jamais un DID, ni un nom trop long ; la photo par défaut d’une instance n’est pas une photo', () => {
    expect(accountProfileToStore('bluesky', { displayName: 'did:plc:abc', username: 'did:plc:abc' })).toBeNull()
    expect(accountProfileToStore('bluesky', { displayName: 'x'.repeat(201) })).toBeNull()
    expect(accountProfileToStore('mastodon', { displayName: 'Marcus', avatar: 'https://piaille.fr/avatars/original/missing.png', username: 'm' }))
      .toEqual({ name: 'Marcus', avatar: null })
  })

  it('rien de lisible (profil Bluesky non lu) → null : on n’efface pas ce qui est gardé', () => {
    expect(accountProfileToStore('bluesky', { displayName: undefined, avatar: undefined, username: 'did:plc:abc' })).toBeNull()
    expect(accountProfileToStore('bluesky', { displayName: '   ', avatar: 'http://insecure.example/a.jpg' })).toBeNull()
  })

  it('une photo : https seulement', () => {
    expect(httpsImageUrl('https://a.example/x.png')).toBe('https://a.example/x.png')
    expect(httpsImageUrl('http://a.example/x.png')).toBeNull()
    expect(httpsImageUrl('javascript:alert(1)')).toBeNull()
    expect(httpsImageUrl('pas une adresse')).toBeNull()
    expect(httpsImageUrl(42)).toBeNull()
  })
})

describe('Identité : la ligne de network.member_identity', () => {
  it('le nom, son réseau, la photo', () => {
    expect(toMemberIdentity(row())).toEqual({
      userId: USER,
      identityId: IDENTITY,
      separate: false,
      name: 'Flora',
      nameIsHandle: false,
      nameNetwork: 'bluesky',
      avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:abc/x@jpeg',
      badge: null,
    })
  })

  it('le nom X d’un ancien membre, la photo d’un autre compte ; « séparément » suit', () => {
    const identity = toMemberIdentity(row({ name: 'Flora (X)', name_network: 'twitter', avatar_network: 'mastodon', avatar_url: 'https://piaille.fr/a.png', separate: true }))
    expect(identity).toMatchObject({ name: 'Flora (X)', nameNetwork: 'twitter', avatarUrl: 'https://piaille.fr/a.png', separate: true })
  })

  it('jamais une photo X, ni une photo hors https', () => {
    expect(toMemberIdentity(row({ avatar_network: 'twitter', avatar_url: 'https://pbs.twimg.com/a.jpg' }))?.avatarUrl).toBeNull()
    expect(toMemberIdentity(row({ avatar_url: 'http://cdn.bsky.app/a.jpg' }))?.avatarUrl).toBeNull()
    expect(toMemberIdentity(row({ avatar_url: null, avatar_network: null }))?.avatarUrl).toBeNull()
  })

  it('un identifiant à la place du nom est dit tel', () => {
    expect(toMemberIdentity(row({ name: 'marcel@piaille.fr', name_is_handle: true, name_network: 'mastodon' })))
      .toMatchObject({ name: 'marcel@piaille.fr', nameIsHandle: true, nameNetwork: 'mastodon' })
  })

  it('incomplète → null : sans nom, réseau inconnu, DID', () => {
    expect(toMemberIdentity(row({ name: null }))).toBeNull()
    expect(toMemberIdentity(row({ name: '  ' }))).toBeNull()
    expect(toMemberIdentity(row({ name_network: 'youtube' }))).toBeNull()
    expect(toMemberIdentity(row({ name: 'did:plc:abc' }))).toBeNull()
  })

  it('par membre, la première ligne lisible', () => {
    const other = '44444444-4444-4444-8444-444444444444'
    const byUser = memberIdentitiesByUser([row({ name: null }), row(), row({ user_id: other, name: 'Autre' })])
    expect([...byUser.keys()]).toEqual([USER, other])
    expect(byUser.get(USER)?.name).toBe('Flora')
  })
})

describe('Identité : Réglages › Mon nom et ma photo', () => {
  const X = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const BSKY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const MASTO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const account = (overrides: Partial<MemberIdentityAccountRow>): MemberIdentityAccountRow => ({
    user_id: USER, identity_id: IDENTITY, account_id: X, network: 'twitter', identifier: '@flora_fgd',
    name: 'Flora X', avatar_url: null, linked_at: '2024-01-01T00:00:00Z', ...overrides,
  })
  // Rendues dans le désordre : l'écran les remet dans l'ordre de liaison.
  const accounts = [
    account({ account_id: MASTO, network: 'mastodon', identifier: 'marcus@piaille.fr', name: 'Marcus', avatar_url: 'https://piaille.fr/a.png', linked_at: '2026-10-01T00:00:00Z' }),
    account({}),
    account({ account_id: BSKY, network: 'bluesky', identifier: 'flora.bsky.social', name: null, avatar_url: 'https://cdn.bsky.app/b.jpg', linked_at: '2026-09-01T00:00:00Z' }),
  ]
  const identity = row({ name: 'Flora X', name_network: 'twitter', name_account_id: X, avatar_url: 'https://cdn.bsky.app/b.jpg', avatar_network: 'bluesky', avatar_account_id: BSKY })

  it('les noms dans l’ordre de liaison ; un compte sans nom propose son identifiant', () => {
    const settings = toIdentitySettings(identity, accounts)
    expect(settings?.nameChoices.map(choice => [choice.network, choice.label, choice.isHandle])).toEqual([
      ['twitter', 'Flora X', false],
      ['bluesky', 'flora.bsky.social', true],
      ['mastodon', 'Marcus', false],
    ])
    expect(settings).toMatchObject({ name: 'Flora X', avatarUrl: 'https://cdn.bsky.app/b.jpg', nameAccountId: X, photoAccountId: BSKY, separate: false })
  })

  it('les photos : Bluesky et Mastodon qui en ont une, jamais X', () => {
    const withXPhoto = [...accounts.slice(0, 1), account({ avatar_url: 'https://pbs.twimg.com/x.jpg' }), accounts[2]]
    expect(toIdentitySettings(identity, withXPhoto)?.photoChoices.map(choice => choice.network)).toEqual(['bluesky', 'mastodon'])
    expect(toIdentitySettings(identity, withXPhoto)?.nameChoices.find(choice => choice.network === 'twitter')?.avatarUrl).toBeNull()
  })

  it('un compte en vigueur qui n’est plus proposé n’est pas coché', () => {
    expect(toIdentitySettings(row({ name_account_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', avatar_account_id: X }), accounts))
      .toMatchObject({ nameAccountId: null, photoAccountId: null })
  })

  it('sans identité calculable : null', () => {
    expect(toIdentitySettings(undefined, accounts)).toBeNull()
    expect(toIdentitySettings(row({ name: null }), accounts)).toBeNull()
  })
})

describe('« Afficher chaque post sous le nom de son compte » : quand il change quelque chose (17/12)', () => {
  const X = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const BSKY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const MASTO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const LINKEDIN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const x = { user_id: USER, identity_id: IDENTITY, account_id: X, network: 'twitter', identifier: '@flora_fgd', name: 'Flora X', avatar_url: null, linked_at: '2024-01-01T00:00:00Z' }
  const bsky = { ...x, account_id: BSKY, network: 'bluesky', identifier: 'flora.bsky.social', name: 'Flora', avatar_url: 'https://cdn.bsky.app/b.jpg', linked_at: '2026-09-01T00:00:00Z' }
  const masto = { ...x, account_id: MASTO, network: 'mastodon', identifier: 'flora@piaille.fr', name: null, avatar_url: 'https://piaille.fr/a.png', linked_at: '2026-10-01T00:00:00Z' }
  const linkedin = { ...x, account_id: LINKEDIN, network: 'linkedin', identifier: 'flora-f', name: 'Flora F.', linked_at: '2026-11-01T00:00:00Z' }
  const effect = (accounts: MemberIdentityAccountRow[]) => {
    const settings = toIdentitySettings(row(), accounts)
    if (!settings) throw new Error('identité attendue')
    return separateHasEffect(settings)
  }

  it('X seul : aucun post dans les feeds, rien à changer', () => {
    expect(effect([x])).toBe(false)
  })

  it('LinkedIn + X : LinkedIn ne compte pas, et aucun post', () => {
    expect(effect([x, linkedin])).toBe(false)
  })

  it('Bluesky seul : l’identité est déjà celle du compte', () => {
    expect(effect([bsky])).toBe(false)
  })

  it('X + Bluesky : les posts Bluesky passeraient sous le nom X', () => {
    expect(effect([x, bsky])).toBe(true)
  })

  it('X + Bluesky sans photo ni nom : le nom change quand même', () => {
    const settings = toIdentitySettings(row(), [x, { ...bsky, name: null, avatar_url: null }])
    expect(settings?.photoChoices).toEqual([])
    expect(settings && separateHasEffect(settings)).toBe(true)
  })

  it('Bluesky + Mastodon : chaque compte a des posts', () => {
    expect(effect([bsky, masto])).toBe(true)
  })
})

describe('Identité : prévenir une fois (103)', () => {
  const choice = (id: string) => ({ id, network: 'bluesky' as const, label: id, isHandle: false, identifier: id, avatarUrl: null })
  const settings = {
    name: 'Flora F.', avatarUrl: 'https://cdn.bsky.app/b.jpg', separate: false, nameAccountId: 'a', photoAccountId: null,
    nameChoices: [choice('a'), choice('b')], photoChoices: [],
  }

  it('due à un membre dont au moins deux comptes se rejoignent, qui ne l’a pas vue', () => {
    expect(identityNoticeFrom(settings, false, true)).toEqual({ name: 'Flora F.', avatarUrl: 'https://cdn.bsky.app/b.jpg', feedConsentSeen: true })
  })

  it('pas due : déjà vue, un seul compte, « séparément », pas d’identité', () => {
    expect(identityNoticeFrom(settings, true, true)).toBeNull()
    expect(identityNoticeFrom({ ...settings, nameChoices: [choice('a')] }, false, true)).toBeNull()
    expect(identityNoticeFrom({ ...settings, separate: true }, false, true)).toBeNull()
    expect(identityNoticeFrom(null, false, true)).toBeNull()
  })

  it('jamais sur Mon nom et ma photo ; nulle part avant la sheet d’information du partage des posts (131)', () => {
    const identity = '/app/settings/identity'
    expect(identityNoticeOpensOn('/app/network', identity, false)).toBe(false)
    expect(identityNoticeOpensOn('/app/feed', identity, false)).toBe(false)
    expect(identityNoticeOpensOn('/app/feed/', identity, true)).toBe(true)
    expect(identityNoticeOpensOn('/app/settings/identity', identity, true)).toBe(false)
  })
})

describe('les étiquettes de la carte de profil, dans les Réglages (10/11)', () => {
  const tags = { community: 3, sub: '3.1' }
  it('sans nœud X dans le graphe, ou visibilité pas encore lue : rien', () => {
    expect(profileCommunityPreview(null, true)).toBeNull()
    expect(profileCommunityPreview(null, false)).toBeNull()
    expect(profileCommunityPreview(tags, null)).toBeNull()
  })
  it('pas visible sur le graphe : « pas affichée », ni communauté ni sous-communauté', () => {
    expect(profileCommunityPreview(tags, false)).toEqual({ state: 'hidden' })
  })
  it('visible : la communauté et la sous-communauté', () => {
    expect(profileCommunityPreview(tags, true)).toEqual({ state: 'shown', community: 3, sub: '3.1' })
    expect(profileCommunityPreview({ community: 3, sub: null }, true)).toEqual({ state: 'shown', community: 3, sub: null })
  })
  it('une sous-communauté d\'une autre communauté : la communauté seule', () => {
    expect(profileCommunityPreview({ community: 3, sub: '4.1' }, true)).toEqual({ state: 'shown', community: 3, sub: null })
  })
})
