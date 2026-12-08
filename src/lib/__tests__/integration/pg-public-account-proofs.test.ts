import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgPublicAccountProofsRepository } from '@/lib/repositories/network/pg-public-account-proofs-repository'
import { publicAccountBadgesOf } from '@/lib/services/publicAccountBadgeService'

/**
 * Le badge des personnes morales (08/12 ; migration 179) sur une vraie base : une personne morale de
 * `consent.public_accounts` et ses preuves dans `network.public_account_proofs`, écrites par le rôle
 * de fixture ; lues par le rôle de l'app (repository, service), par son id, son id X et son pseudo X.
 * Sauté sans TEST_DB_FIXTURE_USER ou sans 179. Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(`SELECT to_regclass('network.public_account_proofs') IS NOT NULL AS ok`)
).rows[0]?.ok === true

let fixture: Client
const id = randomUUID()
const tag = randomUUID().replace(/-/g, '').slice(0, 10)
const X_ID = String(80_000_000_000_000 + Math.floor(Math.random() * 9_000_000_000_000))
const USERNAME = `org_${tag}`

describe.skipIf(!canRun)('network.public_account_proofs (179)', () => {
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
      `INSERT INTO consent.public_accounts (id, twitter_id, twitter_username, name, mastodon_username, mastodon_instance)
       VALUES ($1::uuid, $2::bigint, $3, 'Organisation de test', $3, 'mastodon.example')`,
      [id, X_ID, `@${USERNAME.toUpperCase()}`],
    )
    await fixture.query(
      `INSERT INTO network.public_account_proofs (public_account_id, network, proofs) VALUES
         ($1::uuid, 'bluesky', $2::jsonb), ($1::uuid, 'mastodon', $3::jsonb)`,
      [
        id,
        JSON.stringify({ certifications: [{ issuer_did: 'did:plc:z72i7hdynmk6r22z27h6tvur', issuer_name: 'Bluesky', issuer_handle: 'bsky.app', at: null }] }),
        JSON.stringify({ domains: [{ domain: `${tag}.example.org`, kind: 'link', at: '2026-12-08T03:00:00.000Z' }] }),
      ],
    )
  })

  afterAll(async () => {
    if (!fixture) return
    await fixture.query(`DELETE FROM consent.public_accounts WHERE id = $1::uuid`, [id]) // ses preuves partent avec elle (CASCADE)
    await fixture.end()
  })

  it('le rôle de l’app lit les preuves par id, par id X et par pseudo X (sans @, sans casse)', async () => {
    for (const query of [{ ids: [id] }, { twitterIds: [X_ID] }, { twitterUsernames: [USERNAME] }]) {
      const rows = await pgPublicAccountProofsRepository.find(query)
      expect(rows.map(r => r.network).sort()).toEqual(['bluesky', 'mastodon'])
      expect(rows.every(r => r.public_account_id === id && r.twitter_id === X_ID && r.twitter_username === USERNAME)).toBe(true)
      expect(rows.find(r => r.network === 'mastodon')?.instance).toBe('mastodon.example')
    }
  })

  it('le service rend un badge certifié d’organisation, ses deux preuves réunies', async () => {
    const badges = await publicAccountBadgesOf('test', { twitterIds: [X_ID] }, 'test')
    expect(badges.byTwitterId.get(X_ID)).toMatchObject({
      level: 'certified',
      organisation: true,
      certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: null }],
      domains: [{ domain: `${tag}.example.org`, path: '', via: 'mastodon_link', verifier: 'mastodon.example' }],
    })
  })

  it('la personne morale retirée : ses preuves partent avec elle', async () => {
    const other = randomUUID()
    await fixture.query(`INSERT INTO consent.public_accounts (id, name) VALUES ($1::uuid, 'À retirer')`, [other])
    await fixture.query(`INSERT INTO network.public_account_proofs (public_account_id, network, proofs) VALUES ($1::uuid, 'bluesky', '{}'::jsonb)`, [other])
    await fixture.query(`DELETE FROM consent.public_accounts WHERE id = $1::uuid`, [other])
    expect(await pgPublicAccountProofsRepository.find({ ids: [other] })).toEqual([])
  })
})
