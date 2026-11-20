import { describe, expect, it } from 'vitest'
import { accountHandleLabel } from '@/lib/v3/profileLinks'
import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import { memberYoutubeAccountsByIdentity, memberYoutubeLabel, toMemberYoutubeAccount, withMemberYoutubeAccount } from '@/lib/v3/memberYoutube'
import { youtubeChannelUrl } from '@/lib/v3/youtubeChannel'

/** La chaîne YouTube d'un membre sur ses cartes de profil (03/11). Jamais l'e-mail, jamais une chaîne vide. */

const CHANNEL = 'UCcvIHgbfm5QDjdvGgE6Tjcw'
const ID = '11111111-1111-4111-8111-111111111111'
const row = (over: Record<string, unknown> = {}) => ({ identity_id: ID, channel_id: CHANNEL, custom_url: '@florafougeard1408', title: 'Flora', video_count: '1', ...over })
const BSKY: MyNetworkAccount = { network: 'bluesky', accountId: 'did:plc:f', handle: 'flora.bsky.social', instance: null, followedViaGps: false }

describe('chaîne YouTube d’un membre', () => {
  it('le compte : l’id de la chaîne (le lien), le @pseudo affiché tel quel, un lien vers la chaîne', () => {
    const account = toMemberYoutubeAccount(row())!
    expect(account).toEqual({ network: 'youtube', accountId: CHANNEL, handle: '@florafougeard1408', instance: null, followedViaGps: false })
    expect(accountHandleLabel(account)).toBe('@florafougeard1408')
    expect(youtubeChannelUrl(account.accountId)).toBe(`https://www.youtube.com/channel/${CHANNEL}`)
  })

  it('une chaîne sans vidéo, au nombre inconnu ou illisible ne s’affiche pas', () => {
    for (const video_count of ['0', 0, null, 'abc', '-3']) expect(toMemberYoutubeAccount(row({ video_count }))).toBeNull()
    expect(toMemberYoutubeAccount(row({ video_count: 12 }))?.accountId).toBe(CHANNEL)
  })

  it('un id de chaîne hors forme ne s’affiche pas', () => {
    for (const channel_id of [null, 'UC123', 'javascript:alert(1)']) expect(toMemberYoutubeAccount(row({ channel_id }))).toBeNull()
  })

  it('le libellé : le @pseudo, sinon le titre ; une ancienne adresse sans « @ » n’est pas un pseudo', () => {
    expect(memberYoutubeLabel({ custom_url: null, title: '  Flora  ' })).toBe('Flora')
    expect(memberYoutubeLabel({ custom_url: 'floraf', title: 'Flora' })).toBe('Flora')
    expect(memberYoutubeLabel({ custom_url: null, title: null })).toBeNull()
  })

  it('jamais l’e-mail, même rangé dans le titre ou le pseudo', () => {
    expect(toMemberYoutubeAccount(row({ custom_url: null, title: 'flora.fougeard@gmail.com' }))).toBeNull()
    expect(toMemberYoutubeAccount(row({ custom_url: '@x@gmail.com', title: 'f@example.org' }))).toBeNull()
    expect(JSON.stringify(toMemberYoutubeAccount(row({ custom_url: 'a@b.fr', title: 'Flora' })))).not.toContain('a@b.fr')
  })

  it('par identité, la première ligne l’emporte ; ajoutée après les autres comptes, sans doublon', () => {
    const map = memberYoutubeAccountsByIdentity([row(), row({ channel_id: 'UCQfwfsi5VrQ8yKZ-UWmAEFg' }), row({ identity_id: 'other', video_count: '0' })])
    expect([...map.keys()]).toEqual([ID])
    const account = map.get(ID)!
    const item = { accounts: [BSKY] }
    expect(withMemberYoutubeAccount(item, account).accounts).toEqual([BSKY, account])
    expect(withMemberYoutubeAccount({ accounts: [BSKY, account] }, account).accounts).toEqual([BSKY, account])
    expect(withMemberYoutubeAccount(item, undefined)).toBe(item)
  })
})
