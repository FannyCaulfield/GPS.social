import { describe, expect, it } from 'vitest'
import {
  blueskyActor,
  blueskyCertifications,
  blueskyHandleDomain,
  cleanDomain,
  mastodonAccountMatches,
  mastodonVerifiedDomains,
  memberBadgesByUser,
  mergeBadges,
  proofsToStore,
  publicAccountBadges,
  toMemberBadge,
} from '@/lib/v3/memberBadge'
import { accountProfileToStore } from '@/lib/v3/memberIdentity'

const ISSUER = 'did:plc:z72i7hdynmk6r22z27h6tvur'
const OTHER = 'did:plc:abcdefghijklmnop'
const USER = '11111111-1111-4111-8111-111111111111'

describe('Badge : ce qui se lit à la connexion', () => {
  it('Bluesky certifié : les certifications valides seulement, sans doublon', () => {
    expect(blueskyCertifications({
      verifiedStatus: 'valid',
      verifications: [
        { issuer: ISSUER, isValid: true, createdAt: '2026-03-12T10:00:00.000Z', uri: 'at://x' },
        { issuer: ISSUER, isValid: true, createdAt: '2026-03-13T10:00:00.000Z' },
        { issuer: OTHER, isValid: false, createdAt: '2026-03-12T10:00:00.000Z' },
        { issuer: 'pas un did', isValid: true },
      ],
    })).toEqual([{ issuerDid: ISSUER, at: '2026-03-12T10:00:00.000Z', issuer: null }])
  })

  it('Bluesky : le certificateur nommé par la réponse (forme relevée le 07/12, nytimes.com)', () => {
    expect(blueskyCertifications({
      verifications: [{ issuer: ISSUER, issuerDisplayName: 'Bluesky', issuerHandle: 'bsky.app', uri: 'at://x', isValid: true, createdAt: '2025-04-21T10:46:44.369Z' }],
      verifiedStatus: 'valid',
      trustedVerifierStatus: 'valid',
    })).toEqual([{ issuerDid: ISSUER, at: '2025-04-21T10:46:44.369Z', issuer: { name: 'Bluesky', handle: 'bsky.app' } }])
  })

  it('Bluesky non certifié, ou rien de lisible : aucune certification', () => {
    expect(blueskyCertifications({ verifiedStatus: 'none', verifications: [{ issuer: ISSUER, isValid: true }] })).toEqual([])
    expect(blueskyCertifications({ verifiedStatus: 'invalid', verifications: [] })).toEqual([])
    expect(blueskyCertifications(null)).toEqual([])
    expect(blueskyCertifications('valid')).toEqual([])
  })

  it('le pseudo Bluesky prouve un domaine, sauf chez un hébergeur ou un DID', () => {
    expect(blueskyHandleDomain('lemonde.fr')).toBe('lemonde.fr')
    expect(blueskyHandleDomain('@News.LeMonde.fr')).toBe('news.lemonde.fr')
    expect(blueskyHandleDomain('bsky.app')).toBe('bsky.app')
    expect(blueskyHandleDomain('alice.bsky.social')).toBeNull()
    expect(blueskyHandleDomain('bob.eurosky.social')).toBeNull()
    expect(blueskyHandleDomain('did:plc:abc')).toBeNull()
    expect(blueskyHandleDomain('handle.invalid')).toBeNull()
    expect(blueskyHandleDomain(null)).toBeNull()
  })

  it('Mastodon : le domaine des liens vérifiés seulement, lu dans le HTML', () => {
    expect(mastodonVerifiedDomains([
      { name: 'Site', value: '<a href="https://www.camillemartin.fr/a-propos" rel="me nofollow">camillemartin.fr</a>', verified_at: '2026-11-03T08:00:00.000Z' },
      { name: 'Blog', value: '<a href="https://blog.example.org">blog</a>', verified_at: null },
      { name: 'Encore', value: '<a href="https://camillemartin.fr/">x</a>', verified_at: '2026-11-04T08:00:00.000Z' },
      { name: 'Texte', value: 'pas de lien', verified_at: '2026-11-03T08:00:00.000Z' },
      { name: 'Script', value: '<a href="javascript:alert(1)">x</a>', verified_at: '2026-11-03T08:00:00.000Z' },
    ])).toEqual([
      { domain: 'camillemartin.fr', path: '/a-propos', at: '2026-11-03T08:00:00.000Z' },
      { domain: 'camillemartin.fr', path: '', at: '2026-11-04T08:00:00.000Z' },
    ])
  })

  it('Mastodon : un lien vérifié prouve une page — github.com/mastodon, pas github.com', () => {
    // Forme relevée le 07/12 sur le compte public @Mastodon@mastodon.social.
    expect(mastodonVerifiedDomains([
      { name: 'Source Code', value: '<a href="https://github.com/mastodon" target="_blank" rel="nofollow noopener me" translate="no"><span class="invisible">https://</span>github.com/mastodon</a>', verified_at: '2023-07-21T13:27:45.996+00:00' },
      { name: 'Donate', value: '<a href="https://joinmastodon.org/sponsors#donate" rel="me">x</a>', verified_at: '2025-11-24T15:37:03.351+00:00' },
    ])).toEqual([
      { domain: 'github.com', path: '/mastodon', at: '2023-07-21T13:27:45.996+00:00' },
      { domain: 'joinmastodon.org', path: '/sponsors', at: '2025-11-24T15:37:03.351+00:00' },
    ])
    expect(mastodonVerifiedDomains(undefined)).toEqual([])
  })

  it('un domaine se nettoie ou s’écarte', () => {
    expect(cleanDomain('WWW.Exemple.FR.')).toBe('exemple.fr')
    expect(cleanDomain('localhost')).toBeNull()
    expect(cleanDomain('exemple.fr/chemin')).toBeNull()
  })

  it('ce qui se garde : rien sans preuve ; le certificateur nommé quand il est connu', () => {
    expect(proofsToStore({})).toBeNull()
    expect(proofsToStore({
      certifications: [{ issuerDid: ISSUER, at: null, issuer: { name: 'Bluesky', handle: 'bsky.app' } }],
      handleDomain: 'lemonde.fr',
    })).toEqual({
      certifications: [{ issuer_did: ISSUER, issuer_name: 'Bluesky', issuer_handle: 'bsky.app', at: null }],
      domains: [{ domain: 'lemonde.fr', kind: 'handle', at: null }],
    })
  })

  it('le profil gardé : les preuves s’y ajoutent ; des preuves seules suffisent à écrire', () => {
    const proofs = { domains: [{ domain: 'lemonde.fr', kind: 'handle' as const, at: null }] }
    expect(accountProfileToStore('bluesky', { displayName: 'Le Monde', username: 'lemonde.fr' }, proofs)).toEqual({ name: 'Le Monde', avatar: null, proofs })
    expect(accountProfileToStore('bluesky', { username: 'lemonde.fr' }, proofs)).toEqual({ name: null, avatar: null, proofs })
    expect(accountProfileToStore('bluesky', { displayName: 'Flora' })).toEqual({ name: 'Flora', avatar: null })
  })
})

describe('Badge : ce qui se sert', () => {
  const certified = { certifications: [{ issuer_did: ISSUER, issuer_name: 'Bluesky', issuer_handle: 'bsky.app', at: '2026-03-12T10:00:00.000Z' }], domains: [{ domain: 'lemonde.fr', kind: 'handle', at: null }] }
  const link = { domains: [{ domain: 'blog.lemonde.fr', kind: 'link', at: '2026-10-02T10:00:00.000Z' }] }

  it('certifié dès qu’un compte l’est ; les domaines de tous les comptes, avec qui les a vérifiés', () => {
    expect(toMemberBadge([
      { user_id: USER, network: 'bluesky', instance: '', proofs: certified },
      { user_id: USER, network: 'mastodon', instance: 'https://mastodon.social', proofs: link },
    ])).toEqual({
      level: 'certified',
      certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: '2026-03-12T10:00:00.000Z' }],
      domains: [
        { domain: 'lemonde.fr', path: '', via: 'bluesky_handle', verifier: null, at: null },
        { domain: 'blog.lemonde.fr', path: '', via: 'mastodon_link', verifier: 'mastodon.social', at: '2026-10-02T10:00:00.000Z' },
      ],
    })
  })

  it('vérifié seulement : un domaine sans certification', () => {
    expect(toMemberBadge([{ user_id: USER, network: 'mastodon', instance: 'https://piaille.fr', proofs: link }])?.level).toBe('verified')
  })

  it('une donnée illisible ou d’un autre réseau ne donne rien', () => {
    expect(toMemberBadge([])).toBeNull()
    expect(toMemberBadge([{ user_id: USER, network: 'bluesky', instance: '', proofs: 'oui' }])).toBeNull()
    expect(toMemberBadge([{ user_id: USER, network: 'mastodon', instance: '', proofs: { certifications: certified.certifications } }])).toBeNull()
    expect(toMemberBadge([{ user_id: USER, network: 'twitter', instance: '', proofs: certified }])).toBeNull()
    expect(toMemberBadge([{ user_id: USER, network: 'bluesky', instance: '', proofs: { domains: [{ domain: 'lemonde.fr', kind: 'link' }] } }])).toBeNull()
  })

  it('par membre', () => {
    const badges = memberBadgesByUser([
      { user_id: USER, network: 'mastodon', instance: 'https://piaille.fr', proofs: link },
      { user_id: '22222222-2222-4222-8222-222222222222', network: 'bluesky', instance: '', proofs: null },
    ])
    expect([...badges.keys()]).toEqual([USER])
  })
})

describe('Badge des personnes morales (08/12)', () => {
  const PA = '44444444-4444-4444-8444-444444444444'
  const certified = { certifications: [{ issuer_did: ISSUER, issuer_name: 'Bluesky', issuer_handle: 'bsky.app', at: null }], domains: [{ domain: 'lemonde.fr', kind: 'handle', at: null }] }
  const link = { domains: [{ domain: 'lemonde.fr', kind: 'link', at: '2026-10-02T10:00:00.000Z' }] }

  it('le rattrapage : un DID, sinon le pseudo Bluesky ; le pseudo Mastodon rendu quand l’id n’est pas connu', () => {
    expect(blueskyActor('did:plc:z72i7hdynmk6r22z27h6tvur')).toBe('did:plc:z72i7hdynmk6r22z27h6tvur')
    expect(blueskyActor(' @LeMonde.fr ')).toBe('lemonde.fr')
    expect(blueskyActor('pas un pseudo')).toBeNull()
    expect(blueskyActor(null)).toBeNull()
    // Sans mastodon_id : le pseudo rendu par sa propre instance ; un id ne vaut que là où il a été donné.
    expect(mastodonAccountMatches({ id: '999', acct: 'LeMonde' }, { username: 'lemonde' })).toBe(true)
    expect(mastodonAccountMatches({ id: '999', acct: 'lemonde@autre.social' }, { username: 'lemonde' })).toBe(false)
    expect(mastodonAccountMatches({ id: '1', acct: 'lemonde' }, { username: 'lemonde', accountId: '2' })).toBe(false)
    expect(mastodonAccountMatches(null, { username: 'lemonde' })).toBe(false)
  })

  it('le rattrapage : un pseudo d’hébergeur ne prouve rien, rien n’est gardé', () => {
    expect(proofsToStore({ certifications: [], handleDomain: blueskyHandleDomain('lemonde.bsky.social') })).toBeNull()
  })

  it('par personne morale : ses réseaux réunis, marqués organisation, retrouvés par id, id X et pseudo X', () => {
    const badges = publicAccountBadges([
      { public_account_id: PA, twitter_id: '24744541', twitter_username: 'lemondefr', network: 'bluesky', instance: '', proofs: certified },
      { public_account_id: PA, twitter_id: '24744541', twitter_username: 'lemondefr', network: 'mastodon', instance: 'mastodon.social', proofs: link },
      { public_account_id: '55555555-5555-4555-8555-555555555555', twitter_id: null, twitter_username: null, network: 'bluesky', instance: '', proofs: null },
    ])
    const badge = badges.byId.get(PA)
    expect(badge).toMatchObject({ level: 'certified', organisation: true })
    expect(badge?.domains).toEqual([
      { domain: 'lemonde.fr', path: '', via: 'bluesky_handle', verifier: null, at: null },
      { domain: 'lemonde.fr', path: '', via: 'mastodon_link', verifier: 'mastodon.social', at: '2026-10-02T10:00:00.000Z' },
    ])
    expect(badges.byTwitterId.get('24744541')).toEqual(badge)
    expect(badges.byUsername.get('lemondefr')).toEqual(badge)
    expect(badges.byId.size).toBe(1)
  })

  it('deux badges réunis : toutes les preuves sans doublon ; certifié si l’un l’est', () => {
    const member = toMemberBadge([{ user_id: USER, network: 'mastodon', instance: 'https://mastodon.social', proofs: link }])
    const organisation = { ...toMemberBadge([{ user_id: PA, network: 'bluesky', instance: '', proofs: certified }])!, organisation: true }
    const merged = mergeBadges(member, organisation)
    expect(merged).toMatchObject({ level: 'certified', organisation: true })
    expect(merged?.certifications).toHaveLength(1)
    expect(merged?.domains.map(d => d.via)).toEqual(['mastodon_link', 'bluesky_handle'])
    expect(mergeBadges(merged, merged)).toEqual(merged)
    expect(mergeBadges(null, member)).toBe(member)
    expect(mergeBadges(undefined, null)).toBeNull()
  })
})
