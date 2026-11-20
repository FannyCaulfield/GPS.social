import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgMatchingHashRepository } from '@/lib/repositories/network/pg-matching-hash-repository'

/**
 * network.get_follower_community_stats (migration 046) sur une vraie base, derrière
 * GET /api/graph/followers-community-stats (« Communautés de vos followers », Relations v3).
 *
 * Jeu de données : Alice (la personne), Bob (autre personne, sans abonné). Ids X négatifs.
 * - Archive X d'Alice : abonnés {T1 (communauté 3), T2 (5), T3 (hors graphe)}.
 * - Bluesky d'Alice : abonnés D1 (identité de T1 : déjà compté par l'archive), D8 (identité avec
 *   T8, communauté 3), D9 (aucune identité), D10 (identité avec T10, communauté 1, compte
 *   bluesky modéré : compté depuis 093), D11 (identité avec T11, communauté 1, arête inactive).
 * - Mastodon d'Alice : abonnés M1 (identité de T1, instance stockée avec « https:// »), M9
 *   (identité avec T9, communauté 7).
 * Attendu : 3 → 2 (T1 une fois, T8), 1 → 1 (T10), 5 → 1 (T2), 7 → 1 (T9) ; total 5.
 *
 * Deux rôles, comme pg-my-network-repository.test.ts : lecture par le repository (rôle de l'app,
 * vérifie aussi EXECUTE), écritures par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Tout est
 * supprimé en fin de fichier. Sauté sans ce rôle ou sans 046.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.get_follower_community_stats(uuid)') IS NOT NULL AS ok`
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
const D = (n: number) => `did:plc:fcs-${tag}-d${n}`
const ALL_T = [1, 2, 3, 8, 9, 10, 11].map(T)
const ALL_D = [1, 8, 9, 10, 11].map(D)
const identities: string[] = []
const mastodonNodes: string[] = []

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

async function mastodonNode(username: string, instance: string) {
  const res = await fx<{ id: string }>(
    `INSERT INTO network.mastodon_unique_nodes (username, username_normalized, instance, instance_normalized)
     VALUES ($1, lower($1), $2, lower($2)) RETURNING id`,
    [username, instance]
  )
  mastodonNodes.push(res.rows[0].id)
  return res.rows[0].id
}

describe.skipIf(!canRun)('network.get_follower_community_stats (046)', () => {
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
    await fx(`INSERT INTO network.nodes (twitter_id) SELECT unnest($1::bigint[])`, [ALL_T])
    await fx(
      `INSERT INTO graph.graph_nodes_03_11_25 (id, label, community) VALUES
         ($1::bigint, 'one', 3), ($2::bigint, 'two', 5), ($3::bigint, 'eight', 3),
         ($4::bigint, 'nine', 7), ($5::bigint, 'ten', 1), ($6::bigint, 'eleven', 1)`,
      [T(1), T(2), T(8), T(9), T(10), T(11)]
    )

    // Dictionnaire
    await identity([
      { platform: 'twitter', id: T(1), username: 'one' },
      { platform: 'bluesky', id: D(1), username: 'one.bsky.social' },
      { platform: 'mastodon', id: '1', username: `one${tag}`, instance: 'https://mastodon.social/' },
    ])
    await identity([{ platform: 'twitter', id: T(8), username: 'eight' }, { platform: 'bluesky', id: D(8), username: 'eight.bsky.social' }])
    await identity([{ platform: 'twitter', id: T(9), username: 'nine' }, { platform: 'mastodon', id: '9', username: `nine${tag}`, instance: 'fedi.example' }])
    await identity([{ platform: 'twitter', id: T(10), username: 'ten' }, { platform: 'bluesky', id: D(10), username: 'ten.bsky.social', blocked: true }])
    await identity([{ platform: 'twitter', id: T(11), username: 'eleven' }, { platform: 'bluesky', id: D(11), username: 'eleven.bsky.social' }])

    // Archive X
    for (const t of [1, 2, 3]) {
      await fx(`INSERT INTO network.sources_followers (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [alice, T(t)])
    }

    // Bluesky
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) SELECT d, d FROM unnest($1::text[]) AS d`, [ALL_D])
    for (const d of [1, 8, 9, 10]) {
      await fx(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did) VALUES ($1::uuid, $2)`, [alice, D(d)])
    }
    await fx(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did, is_active) VALUES ($1::uuid, $2, false)`, [alice, D(11)])

    // Mastodon
    const m1 = await mastodonNode(`one${tag}`, 'mastodon.social')
    const m9 = await mastodonNode(`nine${tag}`, 'fedi.example')
    for (const node of [m1, m9]) {
      await fx(`INSERT INTO network.mastodon_followers_edges (user_id, follower_node_id) VALUES ($1::uuid, $2::bigint)`, [alice, node])
    }
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM network.sources_followers WHERE source_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM network.bluesky_followers_edges WHERE user_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM network.mastodon_followers_edges WHERE user_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [identities]],
      [`DELETE FROM network.nodes WHERE twitter_id = ANY($1::bigint[])`, [ALL_T]],
      [`DELETE FROM graph.graph_nodes_03_11_25 WHERE id = ANY($1::bigint[])`, [ALL_T]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [ALL_D]],
      [`DELETE FROM network.mastodon_unique_nodes WHERE id = ANY($1::bigint[])`, [mastodonNodes]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('archive X + abonnés Bluesky / Mastodon retrouvés par identité, une personne comptée une fois, modérée comprise (093)', async () => {
    const { data, error } = await pgMatchingHashRepository.getFollowerCommunityStats(alice)
    expect(error).toBeNull()
    expect(data?.totalFollowersInGraph).toBe(5)
    expect(data?.communities).toEqual([
      { community: 3, count: 2, percentage: 40 },
      { community: 1, count: 1, percentage: 20 },
      { community: 5, count: 1, percentage: 20 },
      { community: 7, count: 1, percentage: 20 },
    ])
  })

  it('aucun abonné : liste vide, pas d’erreur', async () => {
    const { data, error } = await pgMatchingHashRepository.getFollowerCommunityStats(bob)
    expect(error).toBeNull()
    expect(data).toEqual({ communities: [], totalFollowersInGraph: 0 })
  })
})
