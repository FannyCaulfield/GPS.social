import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'

/**
 * Rattacher ici un compte déjà pris par un autre profil, sur une vraie base où 178 est passée
 * (`network.account_transfer`, docs/etat/ETAT_transfert_compte.md) :
 * - refus tant qu'un job de l'autre profil attend ;
 * - l'autre profil sans autre compte : son archive (suivi gardé), ses suivis (followed l'emporte sur
 *   failed_retry), ses retraits (la reconnexion ne resuit pas), puis il est supprimé ; une seule
 *   identité après coup, et le suivi d'un autre membre qui visait l'ancienne identité la suit ;
 * - l'autre profil qui garde un compte : il reste, avec son archive ; seuls le compte et les suivis
 *   de son réseau passent.
 *
 * Personne de test et nettoyage : TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD (le rôle de
 * fixture écrit dans les tables de test et appelle la fonction). Tout est supprimé en fin de fichier.
 * Sauté sans le rôle de fixture (et avec TEST_SKIP_DB=1).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

const kept = randomUUID()
const other = randomUUID()
const target = randomUUID()
const retracted = randomUUID()
const follower = randomUUID()
const twoAccounts = randomUUID()
const users = [kept, other, target, retracted, follower, twoAccounts]

const suffix = randomUUID().slice(0, 8)
const did = (name: string) => `did:plc:transfer-${name}-${suffix}`
const KEPT_MASTO = `kept-${suffix}`
const MASTO_INSTANCE = 'https://transfer.test'
const NODE_FOLLOWED = 9_100_000_000_000 + Math.floor(Math.random() * 1_000_000)
const NODE_OTHER = NODE_FOLLOWED + 1

let fixture: Client
let connected = false

async function identityOf(userId: string): Promise<string | null> {
  const rows = await fixture.query<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [userId])
  return rows.rows[0]?.id ?? null
}

async function transfer(keptId: string, otherId: string, provider: string, accountId: string, instance = '') {
  const rows = await fixture.query<{ transfer: Record<string, unknown> }>(
    `SELECT network.account_transfer($1::uuid, $2::uuid, $3::text, $4::text, $5::text) AS transfer`,
    [keptId, otherId, provider, accountId, instance]
  )
  return rows.rows[0].transfer
}

async function link(userId: string, provider: string, accountId: string, instance = '') {
  await fixture.query(
    `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance, is_primary)
     VALUES ($1::uuid, $2, $3, $3, $4, true)`,
    [userId, provider, accountId, instance]
  )
}

describe.skipIf(!canRun)('network.account_transfer (178)', () => {
  let targetIdentity: string
  let retractedIdentity: string
  let otherIdentity: string

  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    connected = true

    for (const id of users) {
      await fixture.query(`INSERT INTO "next-auth".users (id, has_onboarded) VALUES ($1::uuid, $2)`, [id, id === other])
    }
    // Le déclencheur de social_accounts crée l'identité de chacun.
    await link(kept, 'mastodon', KEPT_MASTO, MASTO_INSTANCE)
    await link(other, 'bluesky', did('other'))
    await link(target, 'bluesky', did('target'))
    await link(retracted, 'bluesky', did('retracted'))
    await link(follower, 'bluesky', did('follower'))
    await link(twoAccounts, 'bluesky', did('two'))
    await link(twoAccounts, 'mastodon', `two-${suffix}`, MASTO_INSTANCE)

    targetIdentity = (await identityOf(target))!
    retractedIdentity = (await identityOf(retracted))!
    otherIdentity = (await identityOf(other))!

    // L'archive X de l'autre profil : un contact suivi sur Bluesky, un autre pas.
    await fixture.query(`INSERT INTO network.nodes (twitter_id) VALUES ($1), ($2) ON CONFLICT DO NOTHING`, [NODE_FOLLOWED, NODE_OTHER])
    await fixture.query(`INSERT INTO network.sources (id) VALUES ($1::uuid)`, [other])
    await fixture.query(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, followed_at_bluesky)
       VALUES ($1::uuid, $2, true, '2026-10-01T00:00:00Z'), ($1::uuid, $3, false, NULL)`,
      [other, NODE_FOLLOWED, NODE_OTHER]
    )

    // Suivis : l'autre profil suit la cible (followed), le profil gardé l'avait tentée (failed_retry).
    await fixture.query(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at)
       VALUES ($1::uuid, $3::uuid, 'bluesky', 'followed', '2026-10-02T00:00:00Z'),
              ($2::uuid, $3::uuid, 'bluesky', 'failed_retry', NULL)`,
      [other, kept, targetIdentity]
    )
    // Un retrait volontaire de l'autre profil.
    await fixture.query(`INSERT INTO network.identity_unfollows (user_id, identity_id) VALUES ($1::uuid, $2::uuid)`, [other, retractedIdentity])
    // Un autre membre suit l'autre profil (par son identité).
    await fixture.query(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at)
       VALUES ($1::uuid, $2::uuid, 'bluesky', 'followed', now())`,
      [follower, otherIdentity]
    )
  })

  afterAll(async () => {
    if (!connected) return
    const failures: unknown[] = []
    const identities = await fixture
      .query<{ id: string }>(
        `SELECT DISTINCT identity_id AS id FROM identity.platform_accounts
         WHERE platform_account_id LIKE $1 OR platform_account_id IN ($2, $3)`,
        [`did:plc:transfer-%-${suffix}`, KEPT_MASTO, `two-${suffix}`]
      )
      .then(result => result.rows.map(row => row.id))
      .catch(error => {
        failures.push(error)
        return [] as string[]
      })
    await fixture.query(`DELETE FROM jobs.network_sync_jobs WHERE user_id = ANY ($1::uuid[])`, [users]).catch(error => failures.push(error))
    await fixture.query(`DELETE FROM "next-auth".users WHERE id = ANY ($1::uuid[])`, [users]).catch(error => failures.push(error))
    await fixture.query(`DELETE FROM identity.identities WHERE id = ANY ($1::uuid[])`, [identities]).catch(error => failures.push(error))
    await fixture.query(`DELETE FROM network.nodes WHERE twitter_id IN ($1, $2)`, [NODE_FOLLOWED, NODE_OTHER]).catch(error => failures.push(error))
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('refuse tant qu’un job de l’autre profil attend, sans rien changer', async () => {
    await fixture.query(
      `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by)
       VALUES ($1::uuid, 'bluesky', 'full_sync', $2, 'pending', 'test')`,
      [other, `test-transfer:${other}`]
    )
    expect(await transfer(kept, other, 'bluesky', did('other'))).toEqual({ status: 'job_running' })
    const owner = await fixture.query(`SELECT user_id FROM "next-auth".social_accounts WHERE provider_account_id = $1`, [did('other')])
    expect(owner.rows[0].user_id).toBe(other)
    await fixture.query(`DELETE FROM jobs.network_sync_jobs WHERE user_id = $1::uuid`, [other])
  })

  it('refuse un compte qui n’est pas (ou plus) à l’autre profil', async () => {
    expect(await transfer(kept, other, 'bluesky', did('target'))).toEqual({ status: 'not_owner' })
  })

  it('l’autre profil sans autre compte : tout passe ici, puis il est supprimé', async () => {
    const result = await transfer(kept, other, 'bluesky', did('other'))
    expect(result).toMatchObject({ status: 'ok', other_deleted: true, kept_onboarded: true })
    expect(result.other_consents).toMatchObject({ automatic_reconnect: false })

    const gone = await fixture.query(`SELECT 1 FROM "next-auth".users WHERE id = $1::uuid`, [other])
    expect(gone.rowCount).toBe(0)

    // Le compte, et une seule identité pour les deux comptes du profil gardé.
    const keptIdentity = await identityOf(kept)
    const accounts = await fixture.query<{ identity_id: string }>(
      `SELECT DISTINCT identity_id FROM identity.platform_accounts WHERE platform_account_id IN ($1, $2)`,
      [did('other'), KEPT_MASTO]
    )
    expect(accounts.rows).toEqual([{ identity_id: keptIdentity }])
    const oldIdentity = await fixture.query(`SELECT 1 FROM identity.identities WHERE id = $1::uuid`, [otherIdentity])
    expect(oldIdentity.rowCount).toBe(0)

    // L'archive : le suivi gardé.
    const archive = await fixture.query<{ node_id: string; has_follow_bluesky: boolean }>(
      `SELECT node_id::text, has_follow_bluesky FROM network.sources_targets WHERE source_id = $1::uuid ORDER BY node_id`,
      [kept]
    )
    expect(archive.rows).toEqual([
      { node_id: String(NODE_FOLLOWED), has_follow_bluesky: true },
      { node_id: String(NODE_OTHER), has_follow_bluesky: false },
    ])

    // Les suivis : followed l'emporte, la date la plus ancienne reste.
    const follows = await fixture.query<{ status: string }>(
      `SELECT status FROM network.identity_follows WHERE user_id = $1::uuid AND identity_id = $2::uuid`,
      [kept, targetIdentity]
    )
    expect(follows.rows).toEqual([{ status: 'followed' }])

    // Le retrait passe : la reconnexion automatique ne resuivra pas.
    const unfollows = await fixture.query(
      `SELECT 1 FROM network.identity_unfollows WHERE user_id = $1::uuid AND identity_id = $2::uuid`,
      [kept, retractedIdentity]
    )
    expect(unfollows.rowCount).toBe(1)

    // Le membre qui suivait l'autre profil suit maintenant l'identité du profil gardé.
    const followerRows = await fixture.query<{ identity_id: string }>(
      `SELECT identity_id FROM network.identity_follows WHERE user_id = $1::uuid`,
      [follower]
    )
    expect(followerRows.rows).toEqual([{ identity_id: keptIdentity }])
  })

  it('l’autre profil qui garde un compte : il reste, seul le compte et les suivis de son réseau passent', async () => {
    await fixture.query(`INSERT INTO network.sources (id) VALUES ($1::uuid)`, [twoAccounts])
    await fixture.query(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at)
       VALUES ($1::uuid, $2::uuid, 'bluesky', 'followed', now()), ($1::uuid, $2::uuid, 'mastodon', 'failed_retry', NULL)`,
      [twoAccounts, retractedIdentity]
    )

    const result = await transfer(kept, twoAccounts, 'bluesky', did('two'))
    expect(result).toMatchObject({ status: 'ok', other_deleted: false, other_consents: null })

    const stays = await fixture.query(`SELECT 1 FROM "next-auth".users WHERE id = $1::uuid`, [twoAccounts])
    expect(stays.rowCount).toBe(1)
    const archive = await fixture.query(`SELECT 1 FROM network.sources WHERE id = $1::uuid`, [twoAccounts])
    expect(archive.rowCount).toBe(1)

    const left = await fixture.query<{ network: string }>(
      `SELECT network FROM network.identity_follows WHERE user_id = $1::uuid ORDER BY network`,
      [twoAccounts]
    )
    expect(left.rows).toEqual([{ network: 'mastodon' }])
    const moved = await fixture.query(
      `SELECT 1 FROM network.identity_follows WHERE user_id = $1::uuid AND identity_id = $2::uuid AND network = 'bluesky'`,
      [kept, retractedIdentity]
    )
    expect(moved.rowCount).toBe(1)

    // Le compte Bluesky rejoint l'identité du profil gardé ; le Mastodon reste à l'autre.
    const keptIdentity = await identityOf(kept)
    const twoIdentity = await identityOf(twoAccounts)
    const owners = await fixture.query<{ platform: string; identity_id: string }>(
      `SELECT platform, identity_id FROM identity.platform_accounts WHERE platform_account_id IN ($1, $2) ORDER BY platform`,
      [did('two'), `two-${suffix}`]
    )
    expect(owners.rows).toEqual([
      { platform: 'bluesky', identity_id: keptIdentity },
      { platform: 'mastodon', identity_id: twoIdentity },
    ])
  })
})
