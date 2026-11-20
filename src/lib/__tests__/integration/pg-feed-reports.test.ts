import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgFeedReportsRepository } from '@/lib/repositories/network/pg-feed-reports-repository'

/**
 * Migration 061 sur une vraie base : network.feed_reports (les signalements de posts des feeds).
 *
 * Deux rôles : lectures et écritures passent par le repository, donc par le rôle de
 * l'application (ses droits sur la nouvelle table sont ainsi vérifiés) ; les personnes de test et
 * le nettoyage passent par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD.
 * Sauté sans le rôle de fixture ou sans 061 (détectée sur la table).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regclass('network.feed_reports') IS NOT NULL AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const alice = randomUUID()
const bob = randomUUID()
// Un post par exécution : les lignes anonymisées (sans personne) se retrouvent par l'uri.
const run = randomUUID().replace(/-/g, '').slice(0, 12)
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const AT_URI = `at://${DID}/app.bsky.feed.post/c2a${run}`
const STATUS_URL = `https://mamot.fr/@mediapart/c2a${run}`
let fixture: Client

const report = (userId: string, uri = AT_URI, comment: string | null = null) =>
  pgFeedReportsRepository.create({
    userId,
    platform: uri === AT_URI ? 'bluesky' : 'mastodon',
    uri,
    postUrl: uri === AT_URI ? `https://bsky.app/profile/${DID}/post/c2a${run}` : uri,
    author: uri === AT_URI ? DID : '@mediapart@mamot.fr',
    reason: 'spam',
    comment,
  })

describe.skipIf(!canRun)('061 : signalements de posts des feeds', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM network.feed_reports WHERE uri = ANY($1::text[])`, [[AT_URI, STATUS_URL]]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fixture.query(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('un signalement reçoit un numéro, le statut `new`, et se relit', async () => {
    const id = await report(alice, AT_URI, 'c\'est "limite" -- ; #')

    expect(typeof id).toBe('number')
    const row = (await fixture.query(`SELECT * FROM network.feed_reports WHERE id = $1`, [id])).rows[0]
    expect(row).toMatchObject({
      reporter_user_id: alice, platform: 'bluesky', uri: AT_URI, author: DID, reason: 'spam',
      comment: 'c\'est "limite" -- ; #', status: 'new', handled_at: null, handled_action: null,
    })
    expect(row.created_at).toBeInstanceOf(Date)
  })

  it('un signalement par personne et par post : le second n’écrit rien ; une autre personne a le sien', async () => {
    expect(await report(alice)).toBeNull()
    expect(typeof (await report(bob))).toBe('number')

    const count = await fixture.query(`SELECT count(*)::int AS n FROM network.feed_reports WHERE uri = $1`, [AT_URI])
    expect(count.rows[0].n).toBe(2)
  })

  it('la lecture d’une page ne rend que les signalements de la personne, sur les posts demandés', async () => {
    await report(bob, STATUS_URL)

    expect(await pgFeedReportsRepository.listReportedUris(alice, [AT_URI, STATUS_URL, 'https://mamot.fr/@x/1'])).toEqual([AT_URI])
    expect((await pgFeedReportsRepository.listReportedUris(bob, [AT_URI, STATUS_URL])).sort()).toEqual([AT_URI, STATUS_URL].sort())
    expect(await pgFeedReportsRepository.listReportedUris(alice, [])).toEqual([])
  })

  it('les contraintes refusent un motif, un statut ou un commentaire hors règle', async () => {
    const insert = (reason: string, status: string, comment: string | null) =>
      fixture.query(
        `INSERT INTO network.feed_reports (reporter_user_id, platform, uri, post_url, author, reason, status, comment)
         VALUES ($1::uuid, 'mastodon', $2, $2, 'x', $3, $4, $5)`,
        [alice, STATUS_URL, reason, status, comment],
      )
    await expect(insert('boring', 'new', null)).rejects.toThrow(/feed_reports_reason_check/)
    await expect(insert('spam', 'done', null)).rejects.toThrow(/feed_reports_status_check/)
    await expect(insert('spam', 'new', 'a'.repeat(501))).rejects.toThrow(/feed_reports_comment_check/)
  })

  it('l’app ne peut ni modifier ni supprimer un signalement', async () => {
    const role = (await queryNetwork<{ role: string; superuser: boolean }>(
      `SELECT current_user AS role, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser`
    )).rows[0]
    // En dev l'app peut tourner avec un rôle propriétaire : la vérification n'a de sens que pour le rôle restreint.
    if (role.superuser || role.role !== 'nexus_app_runtime') return
    await expect(queryNetwork(`UPDATE network.feed_reports SET status = 'handled' WHERE uri = $1`, [AT_URI])).rejects.toThrow(/permission denied/)
    await expect(queryNetwork(`DELETE FROM network.feed_reports WHERE uri = $1`, [AT_URI])).rejects.toThrow(/permission denied/)
  })

  it('suppression du compte : le signalement reste, sans la personne ni son commentaire', async () => {
    await fixture.query(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [alice])

    const rows = (await fixture.query(
      `SELECT reporter_user_id, comment, reason, status FROM network.feed_reports WHERE uri = $1 ORDER BY id`, [AT_URI]
    )).rows
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ reporter_user_id: null, comment: null, reason: 'spam', status: 'new' })
    expect(rows[1].reporter_user_id).toBe(bob)
    // Le post n'est plus « signalé par alice » pour personne.
    expect(await pgFeedReportsRepository.listReportedUris(bob, [AT_URI])).toEqual([AT_URI])
  })
})
