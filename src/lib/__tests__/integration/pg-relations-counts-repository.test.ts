import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgRelationsCountsRepository } from '@/lib/repositories/network/pg-relations-counts-repository'

/**
 * network.my_relations_counts (migration 047, recalculée sur network.follow_candidates par 048 —
 * mêmes résultats sur ce jeu de données, qui n'a pas d'arêtes de sync) sur une vraie base, derrière GET /api/stats/relations
 * (« Mes relations (133/332) »).
 *
 * Jeu de données : suivis de l'archive X d'Alice, ids X négatifs T1…T9.
 *   T1 : X + Bluesky + Mastodon, suivi via GPS.social sur Bluesky      → possible, reconnecté
 *   T2 : X + Bluesky, pas suivi                                        → possible
 *   T3 : X + Mastodon, Mastodon introuvable                            → exclu
 *   T4 : X + Bluesky, suivi puis marqué introuvable                    → possible, reconnecté
 *   T5 : X + Bluesky modéré                                            → possible (093)
 *   T6 : X seul                                                        → exclu
 *   T7 : absent du dictionnaire                                        → exclu
 *   T8 : X + Bluesky introuvable + Mastodon                            → possible
 *   T9 : X + Bluesky au nom vide                                       → exclu
 * Alice : 2 / 5 (2 / 4 avant 093, qui rend un compte modéré suivable). Bob suit T1 (suivi sur
 * Mastodon) et T2 (has_follow_mastodon posé, mais T2 n'a pas de Mastodon) : 1 / 2 — et Alice n'en est pas changée. Une personne sans archive : 0 / 0.
 *
 * Deux rôles, comme pg-my-network-repository.test.ts : lecture par le repository (rôle de l'app,
 * vérifie aussi EXECUTE), écritures par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Tout est
 * supprimé en fin de fichier. Sauté sans ce rôle ou sans 047.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.my_relations_counts(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const alice = randomUUID()
const bob = randomUUID()
const tag = randomUUID().slice(0, 8)

const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T = (n: number) => String(base + BigInt(n))
const ALL_T = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(T)
const identities: string[] = []

async function identity(accounts: Array<{ platform: string; id: string; username: string; instance?: string; blocked?: boolean }>) {
  const res = await fx<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)
  const id = res.rows[0].id
  identities.push(id)
  for (const a of accounts) {
    await fx(
      `INSERT INTO identity.platform_accounts
         (identity_id, platform, platform_account_id, platform_username, platform_instance, moderation_blocked_at)
       VALUES ($1::uuid, $2, $3, $4, $5, CASE WHEN $6 THEN now() END)`,
      [id, a.platform, a.id, a.username, a.instance ?? '', a.blocked ?? false]
    )
  }
}

const x = (n: number) => ({ platform: 'twitter', id: T(n), username: `x${n}` })
const bsky = (n: number, extra: { username?: string; blocked?: boolean } = {}) =>
  ({ platform: 'bluesky', id: `did:plc:rc-${tag}-${n}`, username: extra.username ?? `b${n}-${tag}.bsky.social`, blocked: extra.blocked })
const masto = (n: number) => ({ platform: 'mastodon', id: `${n}`, username: `m${n}${tag}`, instance: 'mastodon.social' })

describe.skipIf(!canRun)('network.my_relations_counts (047)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
    await fx(`INSERT INTO network.sources (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
    await fx(
      `INSERT INTO network.nodes (twitter_id, bluesky_unavailable, mastodon_unavailable)
       SELECT t, t = ANY($2::bigint[]), t = $3::bigint FROM unnest($1::bigint[]) AS t`,
      [ALL_T, [T(4), T(8)], T(3)]
    )

    await identity([x(1), bsky(1), masto(1)])
    await identity([x(2), bsky(2)])
    await identity([x(3), masto(3)])
    await identity([x(4), bsky(4)])
    await identity([x(5), bsky(5, { blocked: true })])
    await identity([x(6)])
    await identity([x(8), bsky(8), masto(8)])
    await identity([x(9), bsky(9, { username: '' })])

    await fx(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, has_follow_mastodon)
       SELECT $1::uuid, t, t = ANY($3::bigint[]), false FROM unnest($2::bigint[]) AS t`,
      [alice, ALL_T, [T(1), T(4)]]
    )
    await fx(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, has_follow_mastodon) VALUES
         ($1::uuid, $2::bigint, false, true), ($1::uuid, $3::bigint, false, true)`,
      [bob, T(1), T(2)]
    )
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM network.sources_targets WHERE source_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [identities]],
      [`DELETE FROM network.nodes WHERE twitter_id = ANY($1::bigint[])`, [ALL_T]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('Alice : 2 reconnectés sur 5 possibles (introuvables, sans compte exclus ; 093 : modéré compté)', async () => {
    expect(await pgRelationsCountsRepository.getCounts(alice)).toEqual({ reconnected: 2, reconnectable: 5 })
  })

  it('Bob : un follow n’est compté que sur un réseau où la cible a un compte', async () => {
    expect(await pgRelationsCountsRepository.getCounts(bob)).toEqual({ reconnected: 1, reconnectable: 2 })
  })

  it('personne sans archive X : 0 / 0', async () => {
    expect(await pgRelationsCountsRepository.getCounts(randomUUID())).toEqual({ reconnected: 0, reconnectable: 0 })
  })
})
