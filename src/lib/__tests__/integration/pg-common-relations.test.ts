import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgMyNetworkRepository } from '@/lib/repositories/network/pg-my-network-repository'

/**
 * network.common_relations (migration 062) sur une vraie base, derrière GET /api/my_network :
 * les suivis par identité (network.user_following_identities) et les relations en commun.
 *
 * Jeu de données — quatre membres (Alice, Bob, Carol, Dave) et trois identités sans membre
 * (X4 : X + Bluesky ; X5 : X ; X6 : Mastodon). Ids X négatifs.
 * - Alice suit : sur X {Bob, X4, X5, elle-même} ; sur Bluesky {X4} (la même personne que sur X :
 *   comptée une fois) ; sur Mastodon {X6}. Son ensemble : {Bob, X4, X5, X6}.
 * - Bob suit : sur X {X4, X5, Dave, Alice} ; via GPS.social {X6}. Son ensemble :
 *   {X4, X5, Dave, Alice, X6}.
 * - Carol ne suit personne. Dave n'a qu'une arête Bluesky inactive : suivis inconnus.
 * Alice ∩ Bob = {X4, X5, X6} = 3.
 *
 * Deux rôles, comme pg-my-network-repository.test.ts : les lectures passent par le repository
 * (rôle de l'app, qui n'a que EXECUTE sur common_relations) ; le jeu de données est écrit par
 * TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Tout est supprimé en fin de fichier. Sauté
 * sans ce rôle ou sans 062.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.common_relations(uuid,uuid[])') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const alice = randomUUID()
const bob = randomUUID()
const carol = randomUUID()
const dave = randomUUID()
const MEMBERS = [alice, bob, carol, dave]
const tag = randomUUID().slice(0, 8)

// Ids Twitter négatifs : aucun id réel (snowflake) ne l'est.
const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T = (n: number) => String(base + BigInt(n))
const D = (n: number) => `did:plc:cr-${tag}-d${n}`
const ALL_T = [1, 2, 3, 4, 5, 9].map(T)
const identities: string[] = []
const mastodonNodes: string[] = []
const importJobs: string[] = []

const id = {} as Record<'alice' | 'bob' | 'carol' | 'dave' | 'x4' | 'x5' | 'x6', string>

async function identity(
  accounts: Array<{ platform: string; id: string; username: string; instance?: string }>,
  appUserId: string | null = null,
) {
  const res = await fx<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES ($1::uuid) RETURNING id`, [appUserId])
  identities.push(res.rows[0].id)
  for (const a of accounts) {
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, $2, $3, $4, $5)`,
      [res.rows[0].id, a.platform, a.id, a.username, a.instance ?? '']
    )
  }
  return res.rows[0].id
}

async function follows(user: string, nodes: number[]) {
  for (const n of nodes) {
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [user, T(n)])
  }
}

/** Un job d'import terminé : l'empreinte des jobs de la personne change. */
async function importJob(user: string) {
  const res = await fx<{ id: string }>(
    `INSERT INTO jobs.import_jobs (user_id, status, job_type) VALUES ($1::uuid, 'completed', 'direct_import') RETURNING id`,
    [user]
  )
  importJobs.push(res.rows[0].id)
}

async function common(user: string, ids: string[]) {
  return pgMyNetworkRepository.getCommonRelations(user, ids)
}

describe.skipIf(!canRun)('network.common_relations (062)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) SELECT unnest($1::uuid[])`, [MEMBERS])
    await fx(`INSERT INTO network.sources (id) SELECT unnest($1::uuid[])`, [MEMBERS])
    await fx(`INSERT INTO network.nodes (twitter_id) SELECT unnest($1::bigint[])`, [ALL_T])

    id.bob = await identity([
      { platform: 'twitter', id: T(1), username: `bob${tag}` },
      { platform: 'bluesky', id: D(1), username: `bob-${tag}.bsky.social` },
    ], bob)
    id.carol = await identity([{ platform: 'twitter', id: T(2), username: `carol${tag}` }], carol)
    id.dave = await identity([{ platform: 'twitter', id: T(3), username: `dave${tag}` }], dave)
    id.alice = await identity([{ platform: 'twitter', id: T(9), username: `alice${tag}` }], alice)
    id.x4 = await identity([
      { platform: 'twitter', id: T(4), username: `four${tag}` },
      { platform: 'bluesky', id: D(4), username: `four-${tag}.bsky.social` },
    ])
    id.x5 = await identity([{ platform: 'twitter', id: T(5), username: `five${tag}` }])
    // Instance stockée comme une origine, pseudo avec une majuscule : la jointure normalise.
    id.x6 = await identity([{ platform: 'mastodon', id: '66', username: `Six${tag}`, instance: 'https://Fedi.Example/' }])

    const node = await fx<{ id: string }>(
      `INSERT INTO network.mastodon_unique_nodes (username, username_normalized, instance, instance_normalized)
       VALUES ($1, lower($1), 'fedi.example', 'fedi.example') RETURNING id`,
      [`Six${tag}`]
    )
    mastodonNodes.push(node.rows[0].id)

    // Une arête Bluesky pointe vers un nœud connu (clé étrangère sur le DID).
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, $2)`, [D(4), `four-${tag}.bsky.social`])

    await follows(alice, [1, 4, 5, 9])
    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [alice, D(4)])
    await fx(`INSERT INTO network.mastodon_followings_edges (user_id, following_node_id) VALUES ($1::uuid, $2::bigint)`, [alice, node.rows[0].id])

    await follows(bob, [4, 5, 3, 9])
    await fx(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at)
       VALUES ($1::uuid, $2::uuid, 'mastodon', 'followed', now())`,
      [bob, id.x6]
    )

    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did, is_active) VALUES ($1::uuid, $2, false)`, [dave, D(4)])
  })

  afterAll(async () => {
    // users en premier : la cascade emporte sources, sources_targets, arêtes, suivis par identité.
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM jobs.import_jobs WHERE id = ANY($1::uuid[])`, [importJobs]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [MEMBERS]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [identities]],
      [`DELETE FROM network.nodes WHERE twitter_id = ANY($1::bigint[])`, [ALL_T]],
      [`DELETE FROM network.mastodon_unique_nodes WHERE id = ANY($1::bigint[])`, [mastodonNodes]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [[D(4)]]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('compte l’intersection par identité, toutes sources, une personne une fois', async () => {
    const res = await common(alice, [id.bob])
    expect(res.get(id.bob)).toBe(3)
    // L'ensemble d'Alice : Bob, X4 (X et Bluesky, une fois), X5, X6 (Mastodon) — pas elle-même.
    const mine = await fx<{ identity_id: string }>(
      `SELECT identity_id FROM network.user_following_identities WHERE user_id = $1::uuid`, [alice])
    expect(mine.rows.map(r => r.identity_id).sort()).toEqual([id.bob, id.x4, id.x5, id.x6].sort())
  })

  it('symétrique : Bob voit le même chiffre sur Alice (suivi via GPS.social compris)', async () => {
    expect((await common(bob, [id.alice])).get(id.alice)).toBe(3)
  })

  it('null quand on ne connaît pas les suivis : identité sans membre, membre sans suivi, arête inactive, soi-même', async () => {
    const res = await common(alice, [id.x4, id.carol, id.dave, id.alice, id.bob])
    expect(res.get(id.x4)).toBeNull()
    expect(res.get(id.carol)).toBeNull()
    expect(res.get(id.dave)).toBeNull()
    expect(res.get(id.alice)).toBeNull()
    expect(res.get(id.bob)).toBe(3)
    expect(res.size).toBe(5)
  })

  it('null partout quand MES suivis ne sont pas connus ; identité inconnue → null ; doublon → une entrée', async () => {
    const res = await common(carol, [id.bob, id.bob, randomUUID()])
    expect(res.size).toBe(2)
    expect([...res.values()]).toEqual([null, null])
  })

  it('mon ensemble n’est refait que quand mon empreinte de jobs change', async () => {
    await follows(alice, [3]) // Alice suit Dave, que Bob suit aussi
    expect((await common(alice, [id.bob])).get(id.bob)).toBe(3)
    await importJob(alice)
    expect((await common(alice, [id.bob])).get(id.bob)).toBe(4)
  })

  it('une identité supprimée (fusion) sort des ensembles par la clé étrangère', async () => {
    await fx(`DELETE FROM identity.identities WHERE id = $1::uuid`, [id.x5])
    expect((await common(alice, [id.bob])).get(id.bob)).toBe(3)
  })

  it('le rôle de l’app n’a que la fonction : ni lecture ni écriture des tables ; plus de 200 identités refusées', async () => {
    await expect(queryNetwork(`SELECT 1 FROM network.user_following_identities LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    await expect(queryNetwork(`SELECT 1 FROM network.user_following_identities_state LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    await expect(common(alice, Array.from({ length: 201 }, () => randomUUID()))).rejects.toMatchObject({ code: '22023' })
  })
})
