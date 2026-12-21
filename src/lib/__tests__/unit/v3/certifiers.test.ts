import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CERTIFIER_FILTER,
  certifierChoiceToStore,
  certifierFilterFrom,
  certifierShown,
  isDefaultCertifierFilter,
  memberBadgesByUser,
  publicAccountBadges,
  toMemberBadge,
  verifiedTierFor,
} from '@/lib/v3/memberBadge'
import {
  concernsUs,
  isTrustedVerifier,
  keepCertification,
  normalizeHandle,
  pdsEndpoint,
  toCertificationRecord,
  toSubjectProfile,
} from '@/lib/v3/certificationCollect'
import { feedApiParams, FEED_LIMIT, withoutUnbadgedAuthors } from '@/lib/v3/feed'
import type { FeedPost } from '@/lib/types/feed'

/**
 * Les certificateurs (Fanny, 17/12 et 21/12 ; migration 200 ; `docs/etat/ETAT_identite.md` §1) : le choix de
 * la lectrice relu dans le badge, le feed « Vérifiés » qui suit, et les règles de la collecte de nuit.
 */

const BLUESKY = 'did:plc:z72i7hdynmk6r22z27h6tvur'
const NYT = 'did:plc:eclio37ymobqex2ncko63h4r'
const EUROSKY = 'did:plc:durcipmx2rwgzzagbiumobs5'
const USER = '11111111-1111-4111-8111-111111111111'

const stored = { certifications: [{ issuer_did: BLUESKY, issuer_name: 'Bluesky', issuer_handle: 'bsky.app', at: null }] }
const collected = (did: string, trusted: boolean, name = 'Émetteur') => ({
  certifications: [{ issuer_did: did, issuer_name: name, issuer_handle: 'france-atmosphe.re', at: '2026-12-20T17:12:10.756Z', trusted }],
})
const domain = { domains: [{ domain: 'lemonde.fr', kind: 'handle', at: null }] }
const row = (proofs: unknown, network = 'bluesky') => ({ user_id: USER, network, instance: '', proofs })

describe('Certificateurs : le choix de la lectrice', () => {
  it('le défaut : les reconnus comptent, les autres non', () => {
    expect(certifierShown(BLUESKY, true, DEFAULT_CERTIFIER_FILTER)).toBe(true)
    expect(certifierShown(EUROSKY, false, DEFAULT_CERTIFIER_FILTER)).toBe(false)
    expect(isDefaultCertifierFilter(DEFAULT_CERTIFIER_FILTER)).toBe(true)
    expect(verifiedTierFor(DEFAULT_CERTIFIER_FILTER)).toBe('trusted')
  })

  it('les lignes en base : décoché un reconnu, coché un autre ; l’illisible écarté', () => {
    const filter = certifierFilterFrom([
      { issuer_did: NYT, shown: false },
      { issuer_did: EUROSKY, shown: true },
      { issuer_did: 'pas un did', shown: true },
      { issuer_did: BLUESKY, shown: 'oui' },
    ])
    expect([...filter.hidden]).toEqual([NYT])
    expect([...filter.shown]).toEqual([EUROSKY])
    expect(certifierShown(NYT, true, filter)).toBe(false)
    expect(certifierShown(EUROSKY, false, filter)).toBe(true)
    expect(verifiedTierFor(filter)).toBe('all')
    expect(verifiedTierFor(certifierFilterFrom([{ issuer_did: NYT, shown: false }]))).toBe('trusted')
    expect(certifierFilterFrom([])).toBe(DEFAULT_CERTIFIER_FILTER)
  })

  it('ce qui se garde : revenir au défaut efface la ligne', () => {
    expect(certifierChoiceToStore(true, true)).toBeNull()
    expect(certifierChoiceToStore(true, false)).toBe(false)
    expect(certifierChoiceToStore(false, true)).toBe(true)
    expect(certifierChoiceToStore(false, false)).toBeNull()
  })
})

describe('Certificateurs : le badge relu avec le choix', () => {
  it('une certification collectée d’un émetteur non reconnu : rien par défaut, le badge si coché', () => {
    expect(toMemberBadge([row(collected(EUROSKY, false))])).toBeNull()
    const shown = certifierFilterFrom([{ issuer_did: EUROSKY, shown: true }])
    const badge = toMemberBadge([row(collected(EUROSKY, false, 'La France sur Eurosky'))], shown)
    expect(badge?.level).toBe('certified')
    expect(badge?.certifications).toEqual([{ name: 'La France sur Eurosky', handle: 'france-atmosphe.re', at: '2026-12-20T17:12:10.756Z' }])
  })

  it('décocher un reconnu : son badge part ; l’adresse vérifiée reste', () => {
    const hidden = certifierFilterFrom([{ issuer_did: BLUESKY, shown: false }])
    expect(toMemberBadge([row(stored)], hidden)).toBeNull()
    const both = toMemberBadge([row({ ...stored, ...domain })], hidden)
    expect(both?.level).toBe('verified')
    expect(both?.certifications).toEqual([])
    expect(both?.domains).toHaveLength(1)
  })

  it('preuves gardées et collectées réunies, sans doublon d’émetteur ; collectée reconnue = comme une gardée', () => {
    const rows = [row(stored), row(collected(BLUESKY, true)), row(collected(NYT, true, 'The New York Times'))]
    const badge = memberBadgesByUser(rows).get(USER)
    expect(badge?.certifications.map(c => c.name)).toEqual(['Bluesky', 'The New York Times'])
  })

  it('une personne morale : le même choix', () => {
    const base = { public_account_id: 'pa-1', twitter_id: '42', twitter_username: 'org', network: 'bluesky', instance: '' }
    const rows = [{ ...base, proofs: collected(EUROSKY, false) }]
    expect(publicAccountBadges(rows).byId.size).toBe(0)
    const badges = publicAccountBadges(rows, certifierFilterFrom([{ issuer_did: EUROSKY, shown: true }]))
    expect(badges.byId.get('pa-1')?.organisation).toBe(true)
    expect(badges.byTwitterId.get('42')?.level).toBe('certified')
  })
})

describe('Certificateurs : le feed « Vérifiés »', () => {
  it('« tous » demandé seulement avec verified, pour qui a coché un autre émetteur', () => {
    expect(feedApiParams({ mode: 'global' }, 'user-1', true, null, 'all')).toEqual({ limit: FEED_LIMIT, verified: true, verifiedTier: 'all' })
    expect(feedApiParams({ mode: 'global' }, 'user-1', true, null, 'trusted')).toEqual({ limit: FEED_LIMIT, verified: true })
    expect(feedApiParams({ mode: 'global' }, 'user-1', false, null, 'all')).toEqual({ limit: FEED_LIMIT })
  })

  it('les posts sans badge chez la lectrice partent quand elle a changé le défaut, pas sinon', () => {
    const posts = [{ uri: 'a', badge: { level: 'certified' } }, { uri: 'b' }] as unknown as FeedPost[]
    expect(withoutUnbadgedAuthors(posts, true).map(p => p.uri)).toEqual(['a'])
    expect(withoutUnbadgedAuthors(posts, false).map(p => p.uri)).toEqual(['a', 'b'])
  })
})

describe('Certificateurs : la collecte de nuit', () => {
  const ours = {
    memberDids: new Set(['did:plc:membre']),
    publicByDid: new Map([['did:plc:media', 'pa-1']]),
    publicByHandle: new Map([['org.example', 'pa-2']]),
  }
  const record = (subject: string, handle: string, displayName = 'Nom') => toCertificationRecord({
    $type: 'app.bsky.graph.verification', subject, handle, displayName, createdAt: '2026-12-20T17:12:10.756Z',
  })!

  it('un enregistrement se relit ; l’illisible est écarté', () => {
    expect(record('did:plc:membre', '@Alice.Example.')).toEqual({ subject: 'did:plc:membre', handle: 'alice.example', displayName: 'Nom', createdAt: '2026-12-20T17:12:10.756Z' })
    expect(toCertificationRecord({ subject: 'x', handle: 'a.b' })).toBeNull()
    expect(toCertificationRecord({ subject: 'did:plc:membre', handle: '' })).toBeNull()
    expect(toCertificationRecord(null)).toBeNull()
    expect(normalizeHandle(' @A.B. ')).toBe('a.b')
  })

  it('nos comptes : un membre, une personne morale par DID ou par pseudo', () => {
    expect(concernsUs(record('did:plc:membre', 'a.b'), ours)).toBe(true)
    expect(concernsUs(record('did:plc:media', 'm.b'), ours)).toBe(true)
    expect(concernsUs(record('did:plc:inconnu', 'org.example'), ours)).toBe(true)
    expect(concernsUs(record('did:plc:inconnu', 'x.y'), ours)).toBe(false)
  })

  it('retenue seulement si pseudo et nom sont ceux du profil d’aujourd’hui ; jamais une auto-certification', () => {
    const profile = toSubjectProfile({ did: 'did:plc:membre', handle: 'Alice.Example', displayName: 'Nom' })!
    const kept = keepCertification(EUROSKY, record('did:plc:membre', 'alice.example'), profile, ours)
    expect(kept).toEqual({ issuerDid: EUROSKY, subjectDid: 'did:plc:membre', publicAccountId: null, certifiedAt: '2026-12-20T17:12:10.756Z' })
    expect(keepCertification(EUROSKY, record('did:plc:membre', 'alice.example', 'Ancien nom'), profile, ours)).toBeNull()
    expect(keepCertification(EUROSKY, record('did:plc:membre', 'autre.example'), profile, ours)).toBeNull()
    expect(keepCertification('did:plc:membre', record('did:plc:membre', 'alice.example'), profile, ours)).toBeNull()
    expect(keepCertification(EUROSKY, record('did:plc:membre', 'alice.example'), undefined, ours)).toBeNull()
  })

  it('une personne morale connue par son pseudo : rattachée par le profil', () => {
    const profile = toSubjectProfile({ did: 'did:plc:org', handle: 'org.example', displayName: 'Org' })!
    const kept = keepCertification(EUROSKY, record('did:plc:org', 'org.example', 'Org'), profile, ours)
    expect(kept?.publicAccountId).toBe('pa-2')
    expect(toSubjectProfile({ did: 'did:plc:org', handle: 'handle.invalid' })).toBeNull()
  })

  it('le PDS d’un document DID (https seulement) ; l’émetteur reconnu par Bluesky', () => {
    expect(pdsEndpoint({ service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://eurosky.social/' }] })).toBe('https://eurosky.social')
    expect(pdsEndpoint({ service: [{ id: 'did:web:x#atproto_pds', serviceEndpoint: 'https://pds.example' }] })).toBe('https://pds.example')
    expect(pdsEndpoint({ service: [{ id: '#atproto_pds', serviceEndpoint: 'http://pds.example' }] })).toBeNull()
    expect(pdsEndpoint({})).toBeNull()
    expect(isTrustedVerifier({ verification: { trustedVerifierStatus: 'valid' } })).toBe(true)
    expect(isTrustedVerifier({ verification: { trustedVerifierStatus: 'none' } })).toBe(false)
    expect(isTrustedVerifier({ verification: null })).toBe(false)
  })
})
