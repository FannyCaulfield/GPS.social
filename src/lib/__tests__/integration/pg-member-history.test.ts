import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgMemberHistoryRepository } from '@/lib/repositories/network/pg-member-history-repository'
import { pgFeedActionsRepository } from '@/lib/repositories/network/pg-feed-actions-repository'

/**
 * Migration 136 sur une vraie base : network.member_history (le journal de « Votre historique »)
 * et la purge à 30 jours de network.feed_actions.
 *
 * Écritures par les repositories, donc par le rôle de l'application (ses droits sont ainsi
 * vérifiés : SELECT, INSERT, et rien d'autre sur le journal) ; la personne de test, le
 * vieillissement des lignes et le nettoyage passent par TEST_DB_FIXTURE_USER /
 * TEST_DB_FIXTURE_PASSWORD. Sauté sans le rôle de fixture ou sans 136 (détectée sur la table).
 * Écrit le 13/11/2026, pas lancé (pas de base locale).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regclass('network.member_history') IS NOT NULL AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const alice = randomUUID()
const bob = randomUUID()
const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const OLD_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lold'
let fixture: Client

describe.skipIf(!canRun)('136 : journal de « Votre historique » et purge de feed_actions', () => {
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
      [`DELETE FROM network.feed_actions WHERE user_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fixture.query(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('une ligne par geste, annulations comprises, relue dans l’ordre', async () => {
    await pgMemberHistoryRepository.record({
      userId: alice, kind: 'like', platform: 'bluesky', uri: AT_URI,
      url: 'https://bsky.app/profile/auteur.bsky.social/post/3lpost', author: 'auteur.bsky.social',
    })
    await pgMemberHistoryRepository.record({ userId: alice, kind: 'unlike', platform: 'bluesky', uri: AT_URI })
    await pgMemberHistoryRepository.record({ userId: alice, kind: 'account_link', platform: 'mastodon', detail: { account: 'alice@piaille.fr' } })
    await pgMemberHistoryRepository.record({ userId: alice, kind: 'identity_change', detail: { change: 'separate', separate: true } })

    const rows = await fixture.query(
      `SELECT kind, platform, author, detail FROM network.member_history WHERE user_id = $1::uuid ORDER BY id`, [alice]
    )
    expect(rows.rows.map(row => row.kind)).toEqual(['like', 'unlike', 'account_link', 'identity_change'])
    expect(rows.rows[2].detail).toEqual({ account: 'alice@piaille.fr' })
    expect(rows.rows[3].platform).toBeNull()
  })

  it('une sorte ou un réseau inconnu est refusé par la base', async () => {
    await expect(pgMemberHistoryRepository.record({ userId: alice, kind: 'bookmark' as any })).rejects.toThrow()
    await expect(pgMemberHistoryRepository.record({ userId: alice, kind: 'like', platform: 'threads' as any })).rejects.toThrow()
  })

  it('l’app ne peut ni réécrire ni effacer le journal', async () => {
    await expect(queryNetwork(`UPDATE network.member_history SET kind = 'like' WHERE user_id = $1::uuid`, [alice])).rejects.toThrow()
    await expect(queryNetwork(`DELETE FROM network.member_history WHERE user_id = $1::uuid`, [alice])).rejects.toThrow()
  })

  it('supprimer le compte efface son journal', async () => {
    await pgMemberHistoryRepository.record({ userId: bob, kind: 'repost', platform: 'mastodon', uri: 'https://mamot.fr/@a/1' })
    await fixture.query(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [bob])

    const left = await fixture.query(`SELECT count(*)::int AS n FROM network.member_history WHERE user_id = $1::uuid`, [bob])
    expect(left.rows[0].n).toBe(0)
  })

  it('purge de la personne : ses lignes de plus de 30 jours partent, les récentes restent', async () => {
    await pgFeedActionsRepository.record(alice, 'bluesky', AT_URI, 'like', null)
    await pgFeedActionsRepository.record(alice, 'bluesky', OLD_URI, 'like', null)
    await fixture.query(
      `UPDATE network.feed_actions SET created_at = now() - interval '31 days' WHERE user_id = $1::uuid AND uri = $2`, [alice, OLD_URI]
    )

    expect(await pgFeedActionsRepository.purgeOlderThan(alice, 30)).toBe(1)
    expect(await pgFeedActionsRepository.get(alice, OLD_URI, 'like')).toBeNull()
    expect(await pgFeedActionsRepository.get(alice, AT_URI, 'like')).not.toBeNull()
  })

  it('network.purge_feed_actions : refuse moins d’un jour ; fermée aux rôles de l’app', async () => {
    await expect(fixture.query(`SELECT network.purge_feed_actions(0)`)).rejects.toThrow()
    await expect(queryNetwork(`SELECT network.purge_feed_actions()`)).rejects.toThrow()
  })
})

const has139 = canRun && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT pg_get_constraintdef(oid) LIKE '%sign_in%' AS ok FROM pg_constraint WHERE conname = 'member_history_kind_check'`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

describe.skipIf(!has139)('139 : les connexions, gardées un an', () => {
  const carol = randomUUID()
  let fx: Client

  beforeAll(async () => {
    fx = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fx.connect()
    await fx.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [carol])
  })

  afterAll(async () => {
    await fx.query(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [carol]).catch(() => undefined)
    await fx.end()
  })

  it('une connexion s’écrit par le rôle de l’app (Fediverse compris)', async () => {
    await pgMemberHistoryRepository.record({ userId: carol, kind: 'sign_in', platform: 'fediverse', detail: { browser: 'Firefox', device: 'Mac' } })
    const rows = await fx.query(`SELECT kind, platform, detail FROM network.member_history WHERE user_id = $1::uuid`, [carol])
    expect(rows.rows).toEqual([{ kind: 'sign_in', platform: 'fediverse', detail: { browser: 'Firefox', device: 'Mac' } }])
  })

  it('la purge efface les connexions de plus d’un an, et seulement elles', async () => {
    await pgMemberHistoryRepository.record({ userId: carol, kind: 'sign_in', platform: 'bluesky' })
    await pgMemberHistoryRepository.record({ userId: carol, kind: 'account_link', platform: 'bluesky' })
    await fx.query(`UPDATE network.member_history SET created_at = now() - interval '13 months' WHERE user_id = $1::uuid AND platform = 'bluesky'`, [carol])

    await fx.query(`SELECT network.purge_member_sign_ins()`)

    const left = await fx.query(`SELECT kind, platform FROM network.member_history WHERE user_id = $1::uuid ORDER BY id`, [carol])
    expect(left.rows).toEqual([{ kind: 'sign_in', platform: 'fediverse' }, { kind: 'account_link', platform: 'bluesky' }])
  })
})
