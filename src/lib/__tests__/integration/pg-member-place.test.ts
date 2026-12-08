import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryGraph } from '@/lib/database'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'
import { pgViewerCommunityRepository } from '@/lib/repositories/graph/pg-viewer-community-repository'

/**
 * « Ma communauté » (08/12/2026, migration 185) sur une vraie base : `network.member_place`, la règle
 * unique lue par la carte (`map_me`), les pastilles du feed (`resolveViewerCommunity`) et le worker
 * (`member_places`).
 *
 * Jeu de données : des nœuds dans la table de la version en cours, posés hors du carré de la carte
 * (x, y ≈ -0,45 : aucun vrai nœud n'y est), dans deux communautés réelles de la version (A et B, lues
 * au départ) ; des personnes suivies (identités sans membre, un compte X chacune, plus un Bluesky ou un
 * Mastodon) ; des membres :
 * - Xavier : compte X lié (nœud A, sous-communauté posée) + une archive vers trois comptes de B
 *            → node, A, la sous-communauté de son nœud ;
 * - Delphine : compte X resté dans son identité SANS compte X lié (nœud A) + la même archive vers B
 *            → median, B, sans sous-communauté (X délié : la place se recalcule) ;
 * - Sam    : Bluesky et Mastodon liés seulement ; il suit sur Bluesky un compte de A et sur Mastodon
 *            deux comptes de B → median, B (les deux plateformes comptent) ;
 * - Nina   : Bluesky lié, aucun abonnement placé → aucune ligne ;
 * - Paul   : Bluesky lié, celui d'une personne morale (consent.public_accounts, même DID) dont le
 *            compte X a un nœud de B → public_account, B (avant ses abonnements).
 * Rôle de fixture pour écrire (TEST_DB_FIXTURE_USER), rôle de l'app pour lire. Sauté sans le rôle de
 * fixture ou sans 185. Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryGraph<{ ok: boolean }>(`SELECT to_regprocedure('network.member_place(uuid)') IS NOT NULL AS ok`)
).rows[0]?.ok === true

const tag = randomUUID().replace(/-/g, '').slice(0, 8)
const base = 82_000_000_000_000 + Math.floor(Math.random() * 9_000_000_000_000)
const T = (n: number) => String(base + n)
// 1 : nœud de Xavier (A) ; 2 : nœud de l'identité de Delphine (A) ; 3, 4, 5 : comptes de B (archive) ;
// 6 : suivi Bluesky de Sam (A) ; 7, 8 : suivis Mastodon de Sam (B) ; 9 : la personne morale (B).
const ALL_T = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(T)
const D = (name: string) => `did:plc:mp-${tag}-${name}`
const MASTO_INSTANCE = `mp-${tag}.example`

const [xavier, delphine, sam, nina, paul] = Array.from({ length: 5 }, () => randomUUID())
const people = [xavier, delphine, sam, nina, paul]
const publicAccountId = randomUUID()

let db: Client
let nodesTable = ''
let A = 0
let B = 0
let subA: string | null = null
const followedIdentities: string[] = []
const mastodonNodes: string[] = []

async function q<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return db.query<T>(text, params)
}

/** Une personne suivie : une identité sans membre, son compte X, et un Bluesky ou un Mastodon. */
async function followed(twitterId: string, other: { platform: 'bluesky'; did: string } | { platform: 'mastodon'; username: string }) {
  const id = (await q<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)).rows[0].id
  followedIdentities.push(id)
  await q(
    `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
     VALUES ($1::uuid, 'twitter', $2, $3, '')`,
    [id, twitterId, `mp_${tag}_${twitterId.slice(-2)}`],
  )
  if (other.platform === 'bluesky') {
    await q(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, 'bluesky', $2, $3, '')`,
      [id, other.did, `${other.did.slice(-6)}.bsky.social`],
    )
  } else {
    await q(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, 'mastodon', $2, $3, $4)`,
      [id, `mp-${tag}-${other.username}`, other.username, MASTO_INSTANCE],
    )
    const node = (await q<{ id: string }>(
      `INSERT INTO network.mastodon_unique_nodes (username, username_normalized, instance, instance_normalized, display_name)
       VALUES ($1, lower($1), $2, lower($2), NULL) RETURNING id`,
      [other.username, MASTO_INSTANCE],
    )).rows[0].id
    mastodonNodes.push(node)
    return node
  }
  return null
}

const place = async (user: string) =>
  (await queryGraph<{ source: string; community: number; sub_community: string | null; x: number; y: number }>(
    `SELECT source, community, sub_community, x, y FROM network.member_place($1::uuid)`,
    [user],
  )).rows

describe.skipIf(!canRun)('network.member_place (185) : une seule règle pour « ma communauté »', () => {
  beforeAll(async () => {
    db = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await db.connect()
    nodesTable = (await q<{ t: string }>(`SELECT nodes_table AS t FROM graph.versions WHERE is_current`)).rows[0].t
    // Deux communautés réelles de la version ; une sous-communauté de A si la version en a.
    const communities = (await q<{ community: number }>(
      `SELECT DISTINCT community FROM graph.graph_current WHERE community IS NOT NULL ORDER BY 1 LIMIT 2`,
    )).rows
    A = Number(communities[0].community)
    B = Number(communities[1].community)
    subA = (await q<{ sub: string | null }>(
      `SELECT min(to_jsonb(g) ->> 'sub_community') AS sub FROM graph.graph_current g WHERE g.community = $1`,
      [A],
    )).rows[0]?.sub ?? null
    const hasSub = (await q<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'graph' AND table_name = $1 AND column_name = 'sub_community') AS ok`,
      [nodesTable],
    )).rows[0].ok

    // Les nœuds, hors du carré de la carte. B : 3, 4, 5 serrés, 7, 8 à côté, 9 la personne morale.
    const nodes: Array<[string, number, number, number]> = [
      [T(1), -0.45, -0.45, A], [T(2), -0.449, -0.449, A],
      [T(3), -0.42, -0.42, B], [T(4), -0.421, -0.421, B], [T(5), -0.422, -0.422, B],
      [T(6), -0.44, -0.44, A], [T(7), -0.423, -0.423, B], [T(8), -0.424, -0.424, B],
      [T(9), -0.41, -0.41, B],
    ]
    await q(
      `INSERT INTO graph.${nodesTable} (id, x, y, community, degree)
       SELECT t.id, t.x, t.y, t.c, 1 FROM unnest($1::bigint[], $2::float8[], $3::float8[], $4::int[]) AS t(id, x, y, c)`,
      [nodes.map(n => n[0]), nodes.map(n => n[1]), nodes.map(n => n[2]), nodes.map(n => n[3])],
    )
    if (hasSub && subA) await q(`UPDATE graph.${nodesTable} SET sub_community = $2 WHERE id = $1::bigint`, [T(1), subA])

    await q(`INSERT INTO "next-auth".users (id) SELECT unnest($1::uuid[])`, [people])
    await q(
      `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance) VALUES
         ($1::uuid, 'twitter',  $6,  'xavier_${tag}', ''),
         ($2::uuid, 'bluesky',  $7,  'delphine-${tag}.bsky.social', ''),
         ($3::uuid, 'bluesky',  $8,  'sam-${tag}.bsky.social', ''),
         ($3::uuid, 'mastodon', $9,  'sam_${tag}', 'https://${MASTO_INSTANCE}'),
         ($4::uuid, 'bluesky',  $10, 'nina-${tag}.bsky.social', ''),
         ($5::uuid, 'bluesky',  $11, 'paul-${tag}.bsky.social', '')`,
      [xavier, delphine, sam, nina, paul, T(1), D('delphine'), D('sam'), `mp-${tag}-sam`, D('nina'), D('paul')],
    )
    // Delphine : un compte X resté dans son identité, sans compte X lié.
    const delphineIdentity = (await q<{ identity_id: string }>(
      `SELECT identity_id FROM identity.platform_accounts WHERE platform = 'bluesky' AND platform_account_id = $1`,
      [D('delphine')],
    )).rows[0].identity_id
    await q(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, 'twitter', $2, $3, '')`,
      [delphineIdentity, T(2), `mp_${tag}_delphine`],
    )
    // L'archive X de Xavier et de Delphine : trois comptes de B.
    for (const user of [xavier, delphine]) {
      await q(`INSERT INTO network.sources_targets (source_id, node_id) SELECT $1::uuid, unnest($2::bigint[])`, [user, [T(3), T(4), T(5)]])
    }
    // Sam : un suivi Bluesky (A), deux suivis Mastodon (B).
    await followed(T(6), { platform: 'bluesky', did: D('suivi6') })
    await q(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [sam, D('suivi6')])
    for (const n of [7, 8]) {
      const node = await followed(T(n), { platform: 'mastodon', username: `suivi${n}_${tag}` })
      await q(`INSERT INTO network.mastodon_followings_edges (user_id, following_node_id) VALUES ($1::uuid, $2::bigint)`, [sam, node])
    }
    // Paul : son Bluesky est celui d'une personne morale (même DID) ; il suit aussi un compte de A.
    await q(
      `INSERT INTO consent.public_accounts (id, twitter_id, twitter_username, name, bluesky_id, bluesky_username)
       VALUES ($1::uuid, $2::bigint, 'org_${tag}', 'Organisation ${tag}', $3, 'paul-${tag}.bsky.social')`,
      [publicAccountId, T(9), D('paul')],
    )
    await q(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [paul, D('suivi6')])
  })

  afterAll(async () => {
    if (!db) return
    const failures: unknown[] = []
    const run = (text: string, params: unknown[]) => db.query(text, params).catch(error => failures.push(error))
    await run(`DELETE FROM network.bluesky_followings_edges WHERE user_id = ANY($1::uuid[])`, [people])
    await run(`DELETE FROM network.mastodon_followings_edges WHERE user_id = ANY($1::uuid[])`, [people])
    await run(`DELETE FROM network.sources_targets WHERE source_id = ANY($1::uuid[])`, [people])
    await run(`DELETE FROM consent.public_accounts WHERE id = $1::uuid`, [publicAccountId])
    // Avant les membres : identities.app_user_id est ON DELETE SET NULL, l'identité créée par le trigger resterait.
    await run(`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people])
    await run(`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people])
    await run(`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [followedIdentities])
    await run(`DELETE FROM identity.platform_accounts WHERE platform = 'twitter' AND platform_account_id = ANY($1::text[])`, [ALL_T])
    await run(`DELETE FROM network.mastodon_unique_nodes WHERE id = ANY($1::bigint[])`, [mastodonNodes])
    if (nodesTable) await run(`DELETE FROM graph.${nodesTable} WHERE id = ANY($1::bigint[])`, [ALL_T])
    await db.end()
    expect(failures).toEqual([])
  })

  it('compte X lié avec un nœud : ce nœud, sa sous-communauté — l’archive ne compte pas', async () => {
    const rows = await place(xavier)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'node', community: A, sub_community: subA, x: -0.45, y: -0.45 })
  })

  it('X resté dans l’identité sans compte X lié : la place se calcule d’après l’archive, sans sous-communauté', async () => {
    const rows = await place(delphine)
    expect(rows).toHaveLength(1)
    // B, sur l'abonnement le plus près de la médiane (T4 : -0,421).
    expect(rows[0]).toMatchObject({ source: 'median', community: B, sub_community: null, x: -0.421, y: -0.421 })
  })

  it('Bluesky et Mastodon seuls : les abonnements des deux plateformes comptent', async () => {
    const rows = await place(sam)
    expect(rows).toHaveLength(1)
    // Un suivi Bluesky dans A, deux suivis Mastodon dans B : B l'emporte, grâce à Mastodon.
    expect(rows[0]).toMatchObject({ source: 'median', community: B, sub_community: null })
  })

  it('aucun abonnement placé : aucune ligne ; personne inconnue : aucune ligne', async () => {
    expect(await place(nina)).toEqual([])
    expect(await place(randomUUID())).toEqual([])
  })

  it('personne morale inscrite : le nœud de la personne morale, avant ses abonnements', async () => {
    const rows = await place(paul)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'public_account', community: B, x: -0.41, y: -0.41 })
  })

  it('le dépôt de l’app lit la même règle (pastilles du feed, sous-communauté de « Vous »)', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(xavier)).toBe(A)
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(delphine)).toBe(B)
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(sam)).toBe(B)
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(nina)).toBeNull()
    expect(await pgViewerCommunityRepository.memberPlace(delphine)).toEqual({ source: 'median', community: B, sub: null })
  })

  it('map_me pose « Vous » au même endroit ; ses relations ne changent pas', async () => {
    const xavierMe = await pgGraphMapRepository.me(xavier)
    expect(xavierMe!.position).toEqual({ x: -0.45, y: -0.45, community: A, source: 'node' })
    // Ses trois abonnements de l'archive, à plat (x, y, community, found).
    expect(xavierMe!.relations.length).toBe(3 * 4)
    const delphineMe = await pgGraphMapRepository.me(delphine)
    expect(delphineMe!.position).toEqual({ x: -0.421, y: -0.421, community: B, source: 'median' })
    // Son nœud X d'identité reste hors de ses relations.
    expect(delphineMe!.relations.length).toBe(3 * 4)
    const paulMe = await pgGraphMapRepository.me(paul)
    expect(paulMe!.position).toEqual({ x: -0.41, y: -0.41, community: B, source: 'node' })
    expect((await pgGraphMapRepository.me(nina))!.position).toBeNull()
  })

  it('par lots (le worker) : une ligne par personne placée, rien pour les autres', async () => {
    const rows = (await queryGraph<{ user_id: string; source: string; community: number }>(
      `SELECT user_id::text, source, community FROM network.member_places($1::uuid[]) ORDER BY source, user_id`,
      [[...people, xavier, randomUUID()]],
    )).rows
    const byUser = new Map(rows.map(r => [r.user_id, r]))
    expect(rows).toHaveLength(4)
    expect(byUser.get(xavier)).toMatchObject({ source: 'node', community: A })
    expect(byUser.get(delphine)).toMatchObject({ source: 'median', community: B })
    expect(byUser.get(sam)).toMatchObject({ source: 'median', community: B })
    expect(byUser.get(paul)).toMatchObject({ source: 'public_account', community: B })
    expect(byUser.has(nina)).toBe(false)
  })

  it('le catalogue des communautés (076), lu par le rôle de l’application : des entiers triés, sans doublon, nommés en fr et en', async () => {
    const catalog = await pgGraphMapRepository.communityCatalog()
    expect(catalog).not.toBeNull()
    const ids = catalog!.communities.map((c) => c.id)
    expect(ids.every(Number.isInteger)).toBe(true)
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b))
    expect(catalog!.communities.every((c) => c.name.fr.trim() !== '' && c.name.en.trim() !== '')).toBe(true)
  })
})
