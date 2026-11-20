import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryInstances, queryNetwork } from '@/lib/database'
import { pgFeedActionsRepository } from '@/lib/repositories/network/pg-feed-actions-repository'
import { pgMastodonInstanceRepository } from '@/lib/repositories/instances/pg-mastodon-instance-repository'
import { MASTODON_APP_SCOPES, MASTODON_LEGACY_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * Migration 058 sur une vraie base : network.feed_actions (les likes et partages faits depuis
 * l'app) et instances.mastodon_instances.scopes (les droits de notre application par instance).
 *
 * Deux rôles : lectures et écritures passent par les repositories, donc par le rôle de
 * l'application (ses droits sur la nouvelle table sont ainsi vérifiés) ; la personne de test et le
 * nettoyage passent par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD.
 * Sauté sans le rôle de fixture ou sans 058 (détectée sur la table).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regclass('network.feed_actions') IS NOT NULL AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const alice = randomUUID()
const bob = randomUUID()
const instance = `f10-${randomUUID().slice(0, 8)}.test`
const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const LIKE_URI = 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.like/3llike'
const STATUS_URL = 'https://mamot.fr/@mediapart/113000000000000042'
let fixture: Client

describe.skipIf(!canRun)('058 : trace des actions du feed et droits des applications Mastodon', () => {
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
      [`DELETE FROM instances.mastodon_instances WHERE instance = $1`, [instance]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fixture.query(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('une action notée se relit, avec l’enregistrement Bluesky créé', async () => {
    await pgFeedActionsRepository.record(alice, 'bluesky', AT_URI, 'like', LIKE_URI)

    const row = await pgFeedActionsRepository.get(alice, AT_URI, 'like')

    expect(row).toMatchObject({ uri: AT_URI, action: 'like', platform: 'bluesky', record_uri: LIKE_URI })
    expect(row!.created_at).toBeInstanceOf(Date)
    expect(await pgFeedActionsRepository.get(alice, AT_URI, 'repost')).toBeNull()
  })

  it('noter deux fois ne fait qu’une ligne, garde sa date, et un record_uri inconnu n’efface pas le connu', async () => {
    const before = await pgFeedActionsRepository.get(alice, AT_URI, 'like')

    await pgFeedActionsRepository.record(alice, 'bluesky', AT_URI, 'like', null)

    const after = await pgFeedActionsRepository.get(alice, AT_URI, 'like')
    expect(after!.record_uri).toBe(LIKE_URI)
    expect(after!.created_at.getTime()).toBe(before!.created_at.getTime())
    const count = await fixture.query(`SELECT count(*)::int AS n FROM network.feed_actions WHERE user_id = $1::uuid`, [alice])
    expect(count.rows[0].n).toBe(1)
  })

  it('la lecture d’une page ne rend que les actions de la personne, sur les posts demandés', async () => {
    await pgFeedActionsRepository.record(alice, 'mastodon', STATUS_URL, 'repost', null)
    await pgFeedActionsRepository.record(bob, 'mastodon', STATUS_URL, 'like', null)

    const mine = await pgFeedActionsRepository.listForUris(alice, [AT_URI, STATUS_URL, 'https://mamot.fr/@x/1'])

    expect(mine).toHaveLength(2)
    expect(mine).toEqual(expect.arrayContaining([
      { uri: AT_URI, action: 'like' },
      { uri: STATUS_URL, action: 'repost' },
    ]))
    expect(await pgFeedActionsRepository.listForUris(alice, [])).toEqual([])
  })

  it('l’annulation supprime la ligne, et seulement elle', async () => {
    await pgFeedActionsRepository.remove(alice, AT_URI, 'like')

    expect(await pgFeedActionsRepository.get(alice, AT_URI, 'like')).toBeNull()
    expect(await pgFeedActionsRepository.get(alice, STATUS_URL, 'repost')).not.toBeNull()
    expect(await pgFeedActionsRepository.get(bob, STATUS_URL, 'like')).not.toBeNull()
  })

  it('une action ou un réseau inconnu est refusé par la base', async () => {
    await expect(pgFeedActionsRepository.record(alice, 'bluesky', AT_URI, 'bookmark' as any, null)).rejects.toThrow()
    await expect(pgFeedActionsRepository.record(alice, 'twitter' as any, AT_URI, 'like', null)).rejects.toThrow()
  })

  it('supprimer la personne supprime ses actions', async () => {
    await fixture.query(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [bob])

    const left = await fixture.query(`SELECT count(*)::int AS n FROM network.feed_actions WHERE user_id = $1::uuid`, [bob])
    expect(left.rows[0].n).toBe(0)
  })

  it('mastodon_instances.scopes : une ligne écrite sans la colonne (app d’avant F10) reçoit les droits d’avant', async () => {
    await queryInstances(
      `INSERT INTO instances.mastodon_instances (instance, client_id, client_secret) VALUES ($1, 'old-id', 'old-secret')`,
      [instance]
    )

    expect((await pgMastodonInstanceRepository.getInstance(instance))!.scopes).toBe(MASTODON_LEGACY_SCOPES)
  })

  it('mastodon_instances : le ré-enregistrement remplace la ligne de l’instance, sans en créer une autre', async () => {
    await pgMastodonInstanceRepository.updateInstance(instance, {
      client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES,
    })

    expect(await pgMastodonInstanceRepository.getInstance(instance)).toMatchObject({
      client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES,
    })
    const rows = await fixture.query(`SELECT count(*)::int AS n FROM instances.mastodon_instances WHERE instance = $1`, [instance])
    expect(rows.rows[0].n).toBe(1)
  })

  it('aucune ligne existante n’est restée sans droits', async () => {
    const empty = await fixture.query(`SELECT count(*)::int AS n FROM instances.mastodon_instances WHERE scopes IS NULL OR scopes = ''`)
    expect(empty.rows[0].n).toBe(0)
  })
})
