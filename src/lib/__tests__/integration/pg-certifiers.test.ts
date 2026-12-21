import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgCertifierRepository } from '@/lib/repositories/network/pg-certifier-repository'
import { certifierFilterFrom, publicAccountBadges } from '@/lib/v3/memberBadge'

/**
 * Les certificateurs (21/12 ; migration 200) sur une vraie base : une personne morale certifiée par un
 * émetteur que Bluesky ne reconnaît pas, écrite par le rôle de fixture ; lue par le rôle de l'app
 * (repository) ; le badge selon le choix. Sauté sans TEST_DB_FIXTURE_USER ou sans 200. Tout est supprimé en
 * fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(`SELECT to_regclass('network.bluesky_certifications') IS NOT NULL AS ok`)
).rows[0]?.ok === true

let fixture: Client
const id = randomUUID()
const tag = randomUUID().replace(/-/g, '').slice(0, 10)
const ISSUER = `did:plc:essai${tag}`
const SUBJECT = `did:plc:sujet${tag}`
const X_ID = String(81_000_000_000_000 + Math.floor(Math.random() * 9_000_000_000_000))

describe.skipIf(!canRun)('network.bluesky_certifiers / bluesky_certifications (200)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fixture.query(
      `INSERT INTO consent.public_accounts (id, twitter_id, twitter_username, name, bluesky_id) VALUES ($1::uuid, $2::bigint, $3, 'Organisation de test', $4)`,
      [id, X_ID, `org_${tag}`, SUBJECT],
    )
    await fixture.query(
      `INSERT INTO network.bluesky_certifiers (issuer_did, handle, display_name, trusted, certified_accounts) VALUES ($1, $2, 'Émetteur de test', false, 1)`,
      [ISSUER, `${tag}.example.org`],
    )
    await fixture.query(
      `INSERT INTO network.bluesky_certifications (issuer_did, subject_did, public_account_id, certified_at) VALUES ($1, $2, $3::uuid, '2026-12-20T17:12:10Z')`,
      [ISSUER, SUBJECT, id],
    )
  })

  afterAll(async () => {
    if (!fixture) return
    await fixture.query(`DELETE FROM network.bluesky_certifiers WHERE issuer_did = $1`, [ISSUER]) // ses certifications avec lui
    await fixture.query(`DELETE FROM consent.public_accounts WHERE id = $1::uuid`, [id])
    await fixture.end()
  })

  it('le rôle de l’app lit les certifications collectées d’une personne morale, en forme de preuves', async () => {
    for (const query of [{ ids: [id] }, { twitterIds: [X_ID] }]) {
      const rows = await pgCertifierRepository.findPublicAccountCollected(query)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ public_account_id: id, twitter_id: X_ID, network: 'bluesky' })
      expect((rows[0].proofs as { certifications: unknown[] }).certifications).toEqual([
        expect.objectContaining({ issuer_did: ISSUER, issuer_name: 'Émetteur de test', trusted: false }),
      ])
    }
  })

  it('le badge : rien par défaut, « Certifié » quand l’émetteur est coché', async () => {
    const rows = await pgCertifierRepository.findPublicAccountCollected({ ids: [id] })
    expect(publicAccountBadges(rows).byId.has(id)).toBe(false)
    expect(publicAccountBadges(rows, certifierFilterFrom([{ issuer_did: ISSUER, shown: true }])).byId.get(id)?.level).toBe('certified')
  })

  it('la liste des certificateurs et un certificateur connu', async () => {
    expect((await pgCertifierRepository.listCertifiers()).some(c => c.issuer_did === ISSUER && !c.trusted)).toBe(true)
    expect(await pgCertifierRepository.findCertifier(ISSUER)).toMatchObject({ issuer_did: ISSUER, trusted: false, certified_accounts: 1 })
    expect(await pgCertifierRepository.findCertifier('did:plc:inconnu')).toBeNull()
  })
})
