import { describe, expect, it } from 'vitest'
import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import {
  descriptionPreview,
  legalProfileTwitterIds,
  profileYoutubeDescription,
  withYoutubeChannels,
  youtubeChannelDescription,
  youtubeChannelUrl,
} from '@/lib/v3/youtubeChannel'

/** La chaîne YouTube d'une personne morale dans sa carte de profil (27/10). */

const CHANNEL = 'UCQfwfsi5VrQ8yKZ-UWmAEFg'
const X: MyNetworkAccount = { network: 'twitter', accountId: '1994321', handle: 'FRANCE24', instance: null, followedViaGps: false }
const BSKY: MyNetworkAccount = { network: 'bluesky', accountId: 'did:plc:f', handle: 'france24.com', instance: null, followedViaGps: false }

describe('chaîne YouTube d’une personne morale', () => {
  it('l’adresse de la chaîne ; rien pour un identifiant qui n’en est pas un', () => {
    expect(youtubeChannelUrl(CHANNEL)).toBe(`https://www.youtube.com/channel/${CHANNEL}`)
    expect(youtubeChannelUrl('UC123')).toBeNull()
    expect(youtubeChannelUrl('javascript:alert(1)')).toBeNull()
    expect(youtubeChannelUrl(null)).toBeNull()
  })

  it('les id X : la clé `x:` et les comptes X, seulement pour une personne morale', () => {
    expect(legalProfileTwitterIds({ id: 'x:1994321', level: 'legal', accounts: [X] })).toEqual(['1994321'])
    expect(legalProfileTwitterIds({ id: 'i:00000000-0000-4000-8000-000000000001', level: 'legal', accounts: [BSKY, X] })).toEqual(['1994321'])
    expect(legalProfileTwitterIds({ id: 'x:1994321', level: 'graph', accounts: [X] })).toEqual([])
    expect(legalProfileTwitterIds({ id: 'i:00000000-0000-4000-8000-000000000001', level: 'legal', accounts: [BSKY] })).toEqual([])
  })

  it('ajoutée après les autres comptes, sans doublon ; un titre vide → pas de libellé', () => {
    const card = { id: 'x:1994321', accounts: [X] }
    const withChannel = withYoutubeChannels(card, [{ channel_id: CHANNEL, title: ' FRANCE 24 ' }, { channel_id: CHANNEL, title: 'doublon' }])
    expect(withChannel.accounts).toEqual([X, { network: 'youtube', accountId: CHANNEL, handle: 'FRANCE 24', instance: null, followedViaGps: false }])
    expect(withYoutubeChannels(withChannel, [{ channel_id: CHANNEL, title: 'FRANCE 24' }])).toBe(withChannel)
    expect(withYoutubeChannels(card, [{ channel_id: 'pas-une-chaine', title: 'x' }])).toBe(card)
    expect(withYoutubeChannels(card, [{ channel_id: CHANNEL, title: '' }]).accounts[1].handle).toBeNull()
  })
})

describe('description de la chaîne d’une personne morale (113, 04/11)', () => {
  it('texte brut nettoyé : sauts de ligne, contrôles, trois sauts ramenés à deux ; vide ou absente → undefined', () => {
    expect(youtubeChannelDescription(' Bonjour\r\n\r\n\r\n\r\nle\tmonde\u0007 ')).toBe('Bonjour\n\nle monde')
    expect(youtubeChannelDescription('<b>pas du HTML</b>')).toBe('<b>pas du HTML</b>')
    expect(youtubeChannelDescription(' \n ')).toBeUndefined()
    expect(youtubeChannelDescription(null)).toBeUndefined()
    expect(youtubeChannelDescription(undefined)).toBeUndefined()
    expect(youtubeChannelDescription('a'.repeat(2500))).toHaveLength(2000)
  })

  it('portée par le compte YouTube ajouté ; une description vide n’ajoute pas de clé', () => {
    const card = { id: 'x:1994321', accounts: [X] }
    const withAbout = withYoutubeChannels(card, [{ channel_id: CHANNEL, title: 'FRANCE 24', description: ' Info. ' }])
    expect(withAbout.accounts[1]).toMatchObject({ network: 'youtube', description: 'Info.' })
    expect(profileYoutubeDescription(withAbout.accounts)).toBe('Info.')
    const without = withYoutubeChannels(card, [{ channel_id: CHANNEL, title: 'FRANCE 24', description: '' }])
    expect(without.accounts[1]).not.toHaveProperty('description')
    expect(profileYoutubeDescription(without.accounts)).toBeNull()
    expect(profileYoutubeDescription([X, BSKY])).toBeNull()
  })

  it('aperçu : un texte court en entier ; au-delà de 3 lignes ou de 200 caractères, coupé sur un mot avec « … »', () => {
    expect(descriptionPreview('Court.')).toEqual({ preview: 'Court.', truncated: false })
    expect(descriptionPreview('un\ndeux\ntrois')).toEqual({ preview: 'un\ndeux\ntrois', truncated: false })
    expect(descriptionPreview('un\ndeux\ntrois\nquatre')).toEqual({ preview: 'un\ndeux\ntrois…', truncated: true })
    const long = `${'mot '.repeat(60)}fin`
    const { preview, truncated } = descriptionPreview(long)
    expect(truncated).toBe(true)
    expect(preview.length).toBeLessThanOrEqual(201)
    expect(preview.endsWith('mot…')).toBe(true)
    // un lien coupé en plein milieu finit par « … » : il reste du texte (textSegments)
    const url = `https://example.org/${'a'.repeat(300)}`
    expect(descriptionPreview(url).preview.endsWith('…')).toBe(true)
  })
})
