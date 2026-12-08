import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'

/**
 * Supprimer son archive X ou LinkedIn, sur une vraie base où 184 est passée
 * (`network.archive_delete`, docs/etat/ETAT_reglages.md) :
 * - refus `busy` tant qu'un import de cette archive attend, ou (X) qu'un suivi tourne ;
 * - un suivi automatique EN PAUSE est arrêté, la suppression passe ;
 * - X : la source et sa cascade (cibles, abonnés), l'historique des imports X ; restent les suivis
 *   par identité, les suivis d'avant le v3 (183, si la table est là), l'archive LinkedIn,
 *   `has_onboarded` ; une ligne `archive_delete` au journal ; l'archive X peut être redéposée
 *   (plus d'import X `completed`, la garde de POST /api/upload/large-files) ;
 * - LinkedIn : les connexions et l'historique des imports LinkedIn, rien de X ;
 * - rien à effacer : `deleted: false`, aucune ligne au journal.
 *
 * Rôle de fixture : TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD (écrit les lignes de test,
 * appelle la fonction). Tout est supprimé en fin de fichier. Sauté sans le rôle, sans 184, ou avec
 * TEST_SKIP_DB=1. Écrit le 08/12/2026, pas lancé (aucune base où 184 est passée).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

const member = randomUUID()
const busyImport = randomUUID()
const busyFollow = randomUUID()
const paused = randomUUID()
const empty = randomUUID()
const users = [member, busyImport, busyFollow, paused, empty]

const NODE = 9_200_000_000_000 + Math.floor(Math.random() * 1_000_000)
const NODE_FOLLOWER = NODE + 1
const LINKEDIN_URL = `linkedin.com/in/archive-delete-${randomUUID().slice(0, 8)}`

let fixture: Client
let connected = false
let ready = false
let hasLegacyTable = false

async function archiveDelete(userId: string, network: string) {
  const rows = await fixture.query<{ result: Record<string, unknown> }>(
    `SELECT network.archive_delete($1::uuid, $2::text) AS result`,
    [userId, network]
  )
  return rows.rows[0].result
}

async function count(sql: string, params: unknown[]) {
  const rows = await fixture.query<{ n: string }>(`SELECT count(*)::text AS n FROM (${sql}) x`, params)
  return Number(rows.rows[0].n)
}

describe.skipIf(!canRun)('network.archive_delete (184)', () => {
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
    const fn = await fixture.query(`SELECT to_regprocedure('network.archive_delete(uuid, text)') IS NOT NULL AS ok`)
    ready = fn.rows[0]?.ok === true
    if (!ready) return
    hasLegacyTable = (await fixture.query(`SELECT to_regclass('network.legacy_follows') IS NOT NULL AS ok`)).rows[0]?.ok === true

    for (const id of users) {
      await fixture.query(`INSERT INTO "next-auth".users (id, has_onboarded) VALUES ($1::uuid, true)`, [id])
    }
    await fixture.query(`INSERT INTO network.nodes (twitter_id) VALUES ($1), ($2) ON CONFLICT DO NOTHING`, [NODE, NODE_FOLLOWER])

    // La personne : une archive X (une cible suivie, un abonné), ses imports X et LinkedIn finis,
    // une connexion LinkedIn, un suivi d'avant le v3 (183).
    await fixture.query(`INSERT INTO network.sources (id) VALUES ($1::uuid)`, [member])
    await fixture.query(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, followed_at_bluesky) VALUES ($1::uuid, $2, true, '2026-06-01T00:00:00Z')`,
      [member, NODE]
    )
    await fixture.query(`INSERT INTO network.sources_followers (source_id, node_id) VALUES ($1::uuid, $2)`, [member, NODE_FOLLOWER])
    await fixture.query(
      `INSERT INTO jobs.import_jobs (user_id, status, job_type) VALUES ($1::uuid, 'completed', 'large_file_import'), ($1::uuid, 'completed', 'linkedin_archive_import')`,
      [member]
    )
    await fixture.query(
      `INSERT INTO network.linkedin_unique_nodes (profile_url_normalized, profile_url) VALUES ($1, $1) ON CONFLICT DO NOTHING`,
      [LINKEDIN_URL]
    )
    await fixture.query(
      `INSERT INTO network.linkedin_connections_edges (user_id, connection_profile_url_normalized) VALUES ($1::uuid, $2)`,
      [member, LINKEDIN_URL]
    )
    if (hasLegacyTable) {
      await fixture.query(
        `INSERT INTO network.legacy_follows (user_id, network, followed_at, target_key, target_x_id, handle) VALUES ($1::uuid, 'bluesky', '2026-06-01T00:00:00Z', 'x:' || $2::text, $2, 'a.bsky.social')`,
        [member, NODE]
      )
    }

    // Les refus et la pause.
    await fixture.query(`INSERT INTO network.sources (id) VALUES ($1::uuid), ($2::uuid), ($3::uuid)`, [busyImport, busyFollow, paused])
    await fixture.query(`INSERT INTO jobs.import_jobs (user_id, status, job_type) VALUES ($1::uuid, 'processing', 'large_file_import')`, [busyImport])
    await fixture.query(`INSERT INTO jobs.follow_jobs (user_id, status, triggered_by) VALUES ($1::uuid, 'running', 'relations')`, [busyFollow])
    await fixture.query(`INSERT INTO jobs.follow_jobs (user_id, status, triggered_by) VALUES ($1::uuid, 'paused', 'automatic_reconnect')`, [paused])
    await fixture.query(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky) VALUES ($1::uuid, $2, false)`,
      [paused, NODE]
    )
  })

  afterAll(async () => {
    if (!connected) return
    const failures: unknown[] = []
    for (const sql of [
      `DELETE FROM jobs.follow_jobs WHERE user_id = ANY($1::uuid[])`,
      `DELETE FROM jobs.import_jobs WHERE user_id = ANY($1::uuid[])`,
      `DELETE FROM network.sources WHERE id = ANY($1::uuid[])`,
      `DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`,
    ]) {
      await fixture.query(sql, [users]).catch(error => failures.push(error))
    }
    await fixture.query(`DELETE FROM network.linkedin_unique_nodes WHERE profile_url_normalized = $1`, [LINKEDIN_URL]).catch(error => failures.push(error))
    await fixture.query(`DELETE FROM network.nodes WHERE twitter_id IN ($1, $2)`, [NODE, NODE_FOLLOWER]).catch(error => failures.push(error))
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('refuse tant qu’un import X attend ou qu’un suivi tourne, sans rien effacer', async () => {
    if (!ready) return
    expect(await archiveDelete(busyImport, 'twitter')).toEqual({ status: 'busy' })
    expect(await archiveDelete(busyFollow, 'twitter')).toEqual({ status: 'busy' })
    expect(await count(`SELECT 1 FROM network.sources WHERE id = ANY($1::uuid[])`, [[busyImport, busyFollow]])).toBe(2)
    // Un suivi qui tourne ne gêne pas LinkedIn.
    expect(await archiveDelete(busyFollow, 'linkedin')).toMatchObject({ status: 'ok' })
  })

  it('arrête un suivi automatique en pause, puis supprime', async () => {
    if (!ready) return
    expect(await archiveDelete(paused, 'twitter')).toEqual({ status: 'ok', deleted: true, cancelled_follow_job: true })
    const job = await fixture.query(`SELECT status FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [paused])
    expect(job.rows[0].status).toBe('cancelled')
  })

  it('X : la source, ses cibles, ses abonnés, ses imports X partent ; le reste reste', async () => {
    if (!ready) return
    expect(await archiveDelete(member, 'twitter')).toEqual({ status: 'ok', deleted: true, cancelled_follow_job: false })

    expect(await count(`SELECT 1 FROM network.sources WHERE id = $1::uuid`, [member])).toBe(0)
    expect(await count(`SELECT 1 FROM network.sources_targets WHERE source_id = $1::uuid`, [member])).toBe(0)
    expect(await count(`SELECT 1 FROM network.sources_followers WHERE source_id = $1::uuid`, [member])).toBe(0)
    // Redéposable : plus d'import X fini (la garde de /api/upload/large-files).
    expect(await count(`SELECT 1 FROM jobs.import_jobs WHERE user_id = $1::uuid AND job_type = 'large_file_import' AND status = 'completed'`, [member])).toBe(0)
    // Restent : LinkedIn, has_onboarded, les suivis d'avant le v3.
    expect(await count(`SELECT 1 FROM network.linkedin_connections_edges WHERE user_id = $1::uuid`, [member])).toBe(1)
    expect(await count(`SELECT 1 FROM jobs.import_jobs WHERE user_id = $1::uuid AND job_type = 'linkedin_archive_import'`, [member])).toBe(1)
    const user = await fixture.query(`SELECT has_onboarded FROM "next-auth".users WHERE id = $1::uuid`, [member])
    expect(user.rows[0].has_onboarded).toBe(true)
    if (hasLegacyTable) {
      expect(await count(`SELECT 1 FROM network.legacy_follows WHERE user_id = $1::uuid`, [member])).toBe(1)
    }
    const journal = await fixture.query(`SELECT kind, platform FROM network.member_history WHERE user_id = $1::uuid`, [member])
    expect(journal.rows).toEqual([{ kind: 'archive_delete', platform: 'twitter' }])
  })

  it('LinkedIn : les connexions et les imports LinkedIn partent', async () => {
    if (!ready) return
    expect(await archiveDelete(member, 'linkedin')).toEqual({ status: 'ok', deleted: true, cancelled_follow_job: false })
    expect(await count(`SELECT 1 FROM network.linkedin_connections_edges WHERE user_id = $1::uuid`, [member])).toBe(0)
    expect(await count(`SELECT 1 FROM jobs.import_jobs WHERE user_id = $1::uuid`, [member])).toBe(0)
    const journal = await fixture.query(`SELECT platform FROM network.member_history WHERE user_id = $1::uuid AND kind = 'archive_delete' ORDER BY id`, [member])
    expect(journal.rows.map(row => row.platform)).toEqual(['twitter', 'linkedin'])
  })

  it('rien à effacer : deleted false, rien au journal', async () => {
    if (!ready) return
    expect(await archiveDelete(empty, 'twitter')).toEqual({ status: 'ok', deleted: false, cancelled_follow_job: false })
    expect(await count(`SELECT 1 FROM network.member_history WHERE user_id = $1::uuid`, [empty])).toBe(0)
  })

  it('refuse un réseau inconnu', async () => {
    if (!ready) return
    await expect(archiveDelete(empty, 'bluesky')).rejects.toThrow(/invalid parameters/)
  })
})
