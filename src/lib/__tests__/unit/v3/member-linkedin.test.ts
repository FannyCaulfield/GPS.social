import { describe, expect, it } from 'vitest'
import { orderNetworks } from '@/components/v3/relations/NetworkBadges'
import { accountHandleLabel } from '@/lib/v3/profileLinks'
import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import {
  linkedinAccountsByIdentity,
  linkedinNameToStore,
  linkedinProfileUrl,
  toLinkedinAccount,
  withLinkedinAccount,
} from '@/lib/v3/memberLinkedin'

/** Le LinkedIn d'un membre sur ses cartes de profil (28/10 ; 101). Jamais l'e-mail. */

const BSKY: MyNetworkAccount = { network: 'bluesky', accountId: 'did:plc:h', handle: 'helene.bsky.social', instance: null, followedViaGps: false }
const ID = '11111111-1111-4111-8111-111111111111'

describe('LinkedIn d’un membre : ce qu’on garde à la connexion', () => {
  it('le nom, le prénom et le nom de famille OIDC, bords et espaces resserrés', () => {
    expect(linkedinNameToStore({ name: '  Hélène   Dupont ', given_name: 'Hélène', family_name: 'Dupont', email: 'helene@example.org' } as never))
      .toEqual({ name: 'Hélène Dupont', given_name: 'Hélène', family_name: 'Dupont' })
  })

  it('jamais l’e-mail, même rangé dans le nom ; rien du tout → null', () => {
    expect(linkedinNameToStore({ name: 'helene@example.org', given_name: 'Hélène', family_name: null })).toEqual({ name: null, given_name: 'Hélène', family_name: null })
    expect(linkedinNameToStore({ name: 'helene@example.org' })).toBeNull()
    expect(linkedinNameToStore({ name: '   ', given_name: 42 })).toBeNull()
    expect(linkedinNameToStore({ name: 'x'.repeat(201) })).toBeNull()
  })
})

describe('LinkedIn d’un membre : sa ligne sur la carte', () => {
  it('l’adresse de la page depuis profile_url_normalized ; rien pour ce qui n’en est pas un', () => {
    expect(linkedinProfileUrl('helene-dupont-1a2b3c')).toBe('https://www.linkedin.com/in/helene-dupont-1a2b3c')
    expect(linkedinProfileUrl('hélène-dupont')).toBe('https://www.linkedin.com/in/h%C3%A9l%C3%A8ne-dupont')
    expect(linkedinProfileUrl('../evil')).toBeNull()
    expect(linkedinProfileUrl('a?b=c')).toBeNull()
    expect(linkedinProfileUrl('a b')).toBeNull()
    expect(linkedinProfileUrl('')).toBeNull()
    expect(linkedinProfileUrl(null)).toBeNull()
  })

  it('le compte : le nom en `handle`, la page en `accountId` (null sans page sûre)', () => {
    expect(toLinkedinAccount({ name: 'Hélène Dupont', profile_slug: 'helene-dupont' }))
      .toEqual({ network: 'linkedin', accountId: 'helene-dupont', handle: 'Hélène Dupont', instance: null, followedViaGps: false })
    expect(toLinkedinAccount({ name: 'Hélène Dupont', profile_slug: null })?.accountId).toBeNull()
    expect(toLinkedinAccount({ name: 'Hélène Dupont', profile_slug: 'a/b' })?.accountId).toBeNull()
    expect(toLinkedinAccount({ name: 'helene@example.org', profile_slug: 'helene-dupont' })).toBeNull()
    expect(toLinkedinAccount({ name: null, profile_slug: 'helene-dupont' })).toBeNull()
  })

  it('par identité : une ligne par identité, les lignes sans nom écartées', () => {
    const map = linkedinAccountsByIdentity([
      { identity_id: ID, name: 'Hélène Dupont', profile_slug: null },
      { identity_id: ID, name: 'Autre', profile_slug: null },
      { identity_id: 'other', name: 'a@b.fr', profile_slug: null },
    ])
    expect([...map.keys()]).toEqual([ID])
    expect(map.get(ID)?.handle).toBe('Hélène Dupont')
  })

  it('ajouté après les autres comptes ; un LinkedIn déjà là est remplacé ; rien à ajouter → la même ligne', () => {
    const item = { id: `i:${ID}`, accounts: [BSKY] }
    const account = toLinkedinAccount({ name: 'Hélène Dupont', profile_slug: 'helene-dupont' })!
    expect(withLinkedinAccount(item, account).accounts).toEqual([BSKY, account])
    expect(withLinkedinAccount({ ...item, accounts: [{ ...account, handle: 'Ancien' }, BSKY] }, account).accounts).toEqual([BSKY, account])
    expect(withLinkedinAccount(item, null)).toBe(item)
  })
})

describe('accountHandleLabel : LinkedIn et YouTube', () => {
  it('LinkedIn : le prénom et le nom, sans « @ »', () => {
    expect(accountHandleLabel({ network: 'linkedin', handle: 'Hélène Dupont', instance: null })).toBe('Hélène Dupont')
  })

  it('YouTube : le titre de la chaîne, ou le @pseudo tel quel', () => {
    expect(accountHandleLabel({ network: 'youtube', handle: 'FRANCE 24', instance: null })).toBe('FRANCE 24')
    expect(accountHandleLabel({ network: 'youtube', handle: '@france24', instance: null })).toBe('@france24')
  })

  it('un `username` en forme d’e-mail (ce que la base garde pour YouTube et LinkedIn) n’est jamais rendu', () => {
    expect(accountHandleLabel({ network: 'linkedin', handle: 'helene.dupont@example.org', instance: null })).toBeNull()
    expect(accountHandleLabel({ network: 'youtube', handle: 'helene.dupont@gmail.com', instance: null })).toBeNull()
  })

  it('les autres réseaux ne changent pas (Mastodon garde son instance)', () => {
    expect(accountHandleLabel({ network: 'bluesky', handle: 'helene.bsky.social', instance: null })).toBe('@helene.bsky.social')
    expect(accountHandleLabel({ network: 'mastodon', handle: 'helene', instance: 'piaille.fr' })).toBe('@helene@piaille.fr')
    expect(accountHandleLabel({ network: 'mastodon', handle: 'helene@piaille.fr', instance: 'piaille.fr' })).toBe('@helene@piaille.fr')
  })

  it('l’ordre des icônes : Mastodon, Bluesky, X, YouTube, LinkedIn', () => {
    expect(orderNetworks(['linkedin', 'youtube', 'twitter', 'bluesky', 'mastodon'])).toEqual(['mastodon', 'bluesky', 'twitter', 'youtube', 'linkedin'])
  })
})
