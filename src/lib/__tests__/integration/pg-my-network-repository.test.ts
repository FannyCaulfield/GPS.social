import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgMyNetworkRepository } from '@/lib/repositories/network/pg-my-network-repository'

/**
 * network.my_network_page (migration 041), network.my_network_to_follow et
 * network.my_network_to_follow_unlinked (migrations 045 puis 048 : clé = identité, « déjà suivi »
 * lu aussi sur les arêtes des syncs) sur une vraie base, derrière GET /api/my_network. Les
 * contacts venus d'un sync sont testés dans pg-follow-jobs-repository.test.ts (Twelve).
 *
 * Jeu de données : Alice (la personne) et Bob (un contact inscrit). Ids X négatifs T1…T7.
 * - Archive X d'Alice : abonnés {T1, T2, T3}, suivis {T1, T4, T5, T6, T7, T8}.
 *   T1 = Bob : identité avec X + Bluesky D1 + Mastodon « Bob@mastodon.social », dans le graphe
 *   (communauté 3), suivi via GPS.social sur Bluesky. T2 : dans le graphe seulement (« Two »).
 *   T3 : ni graphe ni identité → sans nom, masqué. T4 : identité X + Bluesky D4 (2025-01) +
 *   Mastodon (2024-06). T5 : Bluesky D5 (2025-03), follow tenté et échoué (followed_at sans
 *   has_follow). T6 : Bluesky D6 (2025-02), nodes.bluesky_unavailable. T7 : Mastodon (2025-04)
 *   modéré — depuis 093, suivable comme les autres (la modération ne touche que les posts).
 *   T8 : dans le graphe seulement (« Eight X »), suivi par Alice : hors de Suivi depuis 053.
 * - Bluesky d'Alice : abonnés {D1 (= Bob), D8, D9}, suivis {D4, D9}.
 * - Mastodon d'Alice : abonné {Bob}, suivi {other@fedi.example}.
 * - Bob : suit T4 sur X.
 *
 * Deux rôles, comme pg-onboarding-results-repository.test.ts : les LECTURES passent par le
 * repository (rôle de l'app, qui doit avoir EXECUTE sur les deux fonctions) ; le jeu de
 * données est ÉCRIT par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Tout est supprimé en
 * fin de fichier. Sauté sans ce rôle, sans 041 ou sans 048.
 *
 * À suivre d'Alice, du plus récent au plus ancien : T7 (Mastodon available, compte modéré : 093),
 * T5 (Bluesky failed_retry), T6 (Bluesky unavailable : rien de suivable, toujours dans la liste,
 * grisée), T4 (Bluesky followed — Alice suit D4 d'après son sync —, Mastodon available), T1
 * (Bluesky followed via GPS.social, Mastodon available). Selon les réseaux liés :
 *   Bluesky + Mastodon : liste T7 T5 T6 T4 T1 ; aucun bloc
 *   Bluesky seul       : liste T5 T6          ; bloc Mastodon {T7, T4, T1}
 *   Mastodon seul      : liste T7 T6 T4 T1    ; bloc Bluesky {T5}
 *   aucun              : liste T6             ; bloc Bluesky {T5}, bloc Mastodon {T7, T4, T1}
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.my_network_page(uuid,text,text,text,integer)') IS NOT NULL
        AND to_regprocedure('network.my_network_to_follow(uuid,timestamptz,uuid,integer,boolean,boolean)') IS NOT NULL
        AND to_regprocedure('network.my_network_to_follow_unlinked(uuid,boolean,boolean,integer)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

// 052 appliquée : « Nouveaux depuis votre dernière visite », « Suivis ces 7 derniers jours ».
const has052 = canRun && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.my_network_to_follow_page(uuid,timestamptz,uuid,integer,boolean,boolean)') IS NOT NULL
        AND to_regprocedure('network.my_network_recent_follows(uuid,timestamptz,text,integer)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

// 053 appliquée : Suivi n'affiche plus un compte X sans identité (T8). Lue sur le corps de la fonction.
let has053 = false
// 055 appliquée : une ligne de l'archive X exige une identité dans tous les onglets, et le graphe ne
// donne plus de nom (T2, « Two », graphe seulement, sort de Vous suit).
let has055 = false

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const alice = randomUUID()
const bob = randomUUID()
const tag = randomUUID().slice(0, 8)

// Ids Twitter négatifs : aucun id réel (snowflake) ne l'est. Croissants de T1 à T8.
const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T = (n: number) => String(base + BigInt(n))
const D = (n: number) => `did:plc:it-${tag}-d${n}`
const ALL_T = [1, 2, 3, 4, 5, 6, 7, 8].map(T)
const ALL_D = [1, 4, 5, 6, 8, 9].map(D)
const identities: string[] = []
const mastodonNodes: string[] = []

async function identity(
  accounts: Array<{ platform: string; id: string; username: string; instance?: string; createdAt?: string; blocked?: boolean }>,
  appUserId: string | null = null,
) {
  const res = await fx<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES ($1::uuid) RETURNING id`, [appUserId])
  const id = res.rows[0].id
  identities.push(id)
  for (const a of accounts) {
    await fx(
      `INSERT INTO identity.platform_accounts
         (identity_id, platform, platform_account_id, platform_username, platform_instance, created_at, moderation_blocked_at)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::timestamptz, CASE WHEN $7 THEN now() END)`,
      [id, a.platform, a.id, a.username, a.instance ?? '', a.createdAt ?? '2024-01-01T00:00:00Z', a.blocked ?? false]
    )
  }
  return id
}

async function mastodonNode(username: string, instance: string, displayName: string | null) {
  const res = await fx<{ id: string }>(
    `INSERT INTO network.mastodon_unique_nodes (username, username_normalized, instance, instance_normalized, display_name)
     VALUES ($1, lower($1), $2, lower($2), $3) RETURNING id`,
    [username, instance, displayName]
  )
  mastodonNodes.push(res.rows[0].id)
  return res.rows[0].id
}

const BOTH = { bluesky: true, mastodon: true }
const BSKY = { bluesky: true, mastodon: false }
const MASTO = { bluesky: false, mastodon: true }
const NONE = { bluesky: false, mastodon: false }

describe.skipIf(!canRun)('network.my_network_page (041) / my_network_to_follow, my_network_to_follow_unlinked (045)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    has053 = (
      await fx<{ ok: boolean }>(
        `SELECT position('053' IN pg_get_functiondef('network.my_network_segment(uuid,text,text,text,integer,boolean)'::regprocedure)) > 0 AS ok`
      )
    ).rows[0]?.ok === true
    has055 = (
      await fx<{ ok: boolean }>(
        `SELECT position('055' IN pg_get_functiondef('network.my_network_segment(uuid,text,text,text,integer,boolean)'::regprocedure)) > 0 AS ok`
      )
    ).rows[0]?.ok === true
    await fx(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
    await fx(`INSERT INTO network.sources (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
    await fx(
      `INSERT INTO network.nodes (twitter_id, bluesky_unavailable) SELECT t, t = $2::bigint FROM unnest($1::bigint[]) AS t`,
      [ALL_T, T(6)]
    )
    await fx(
      `INSERT INTO graph.graph_nodes_03_11_25 (id, label, graph_label, community) VALUES
         ($1::bigint, 'bob_x', 'Bob Graph', 3), ($2::bigint, 'Two', NULL, 5), ($3::bigint, 'Eight X', NULL, 2)`,
      [T(1), T(2), T(8)]
    )

    // Dictionnaire
    await identity([
      { platform: 'twitter', id: T(1), username: 'bobx' },
      { platform: 'bluesky', id: D(1), username: `bob-${tag}.bsky.social` },
      { platform: 'mastodon', id: '99', username: `Bob${tag}`, instance: 'https://mastodon.social' },
    ], bob)
    await identity([
      { platform: 'twitter', id: T(4), username: 'four' },
      { platform: 'bluesky', id: D(4), username: 'four.bsky.social', createdAt: '2025-01-01T00:00:00Z' },
      { platform: 'mastodon', id: '44', username: `four${tag}`, instance: 'fedi.example', createdAt: '2024-06-01T00:00:00Z' },
    ])
    await identity([
      { platform: 'twitter', id: T(5), username: 'five' },
      { platform: 'bluesky', id: D(5), username: 'five.bsky.social', createdAt: '2025-03-01T00:00:00Z' },
    ])
    await identity([
      { platform: 'twitter', id: T(6), username: 'six' },
      { platform: 'bluesky', id: D(6), username: 'six.bsky.social', createdAt: '2025-02-01T00:00:00Z' },
    ])
    await identity([
      { platform: 'twitter', id: T(7), username: 'seven' },
      { platform: 'mastodon', id: '77', username: `seven${tag}`, instance: 'blocked.example', createdAt: '2025-04-01T00:00:00Z', blocked: true },
    ])

    // Archive X d'Alice, et Bob qui suit T4
    for (const t of [1, 2, 3]) {
      await fx(`INSERT INTO network.sources_followers (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [alice, T(t)])
    }
    await fx(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky, followed_at_bluesky) VALUES
         ($1::uuid, $2::bigint, true, '2025-05-01'), ($1::uuid, $3::bigint, false, NULL),
         ($1::uuid, $4::bigint, false, '2025-05-02'), ($1::uuid, $5::bigint, false, NULL), ($1::uuid, $6::bigint, false, NULL),
         ($1::uuid, $7::bigint, false, NULL)`,
      [alice, T(1), T(4), T(5), T(6), T(7), T(8)]
    )
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [bob, T(4)])

    // Bluesky
    await fx(
      `INSERT INTO network.bluesky_unique_nodes (did, handle, display_name, avatar_url) VALUES
         ($1, 'bob.bsky.social', 'Bob Bsky', 'https://cdn/bob.jpg'), ($2, 'four.bsky.social', NULL, NULL),
         ($3, 'five.bsky.social', NULL, NULL), ($4, 'six.bsky.social', NULL, NULL),
         ($5, 'eight.bsky.social', 'Eight', 'https://cdn/eight.jpg'), ($6, 'nine.bsky.social', 'Nine', NULL)`,
      [D(1), D(4), D(5), D(6), D(8), D(9)]
    )
    for (const d of [1, 8, 9]) {
      await fx(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did) VALUES ($1::uuid, $2)`, [alice, D(d)])
    }
    for (const d of [4, 9]) {
      await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [alice, D(d)])
    }

    // Mastodon
    const bobNode = await mastodonNode(`Bob${tag}`, 'mastodon.social', 'Bob Masto')
    const otherNode = await mastodonNode(`other${tag}`, 'fedi.example', 'Other M')
    await fx(`INSERT INTO network.mastodon_followers_edges (user_id, follower_node_id) VALUES ($1::uuid, $2::bigint)`, [alice, bobNode])
    await fx(`INSERT INTO network.mastodon_followings_edges (user_id, following_node_id) VALUES ($1::uuid, $2::bigint)`, [alice, otherNode])
  })

  afterAll(async () => {
    // users en premier : la cascade emporte sources, sources_targets, arêtes.
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM network.sources_followers WHERE source_id = ANY($1::uuid[])`, [[alice, bob]]],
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

  const keys = (rows: Array<{ segment: string; seg_key: string }>) => rows.map(r => `${r.segment}:${r.seg_key}`)

  describe('Vous suit', () => {
    it('une ligne par personne, toutes sources, sans nom masquée', async () => {
      const rows = await pgMyNetworkRepository.getPage(alice, 'followers', null, null, 51)
      // T3 (sans nom) masqué ; D1 et le nœud Mastodon de Bob sautés : déjà émis par l'archive X.
      expect(keys(rows)).toEqual(has055 ? [`x:${T(1)}`, `bsky:${D(8)}`, `bsky:${D(9)}`] : [`x:${T(1)}`, `x:${T(2)}`, `bsky:${D(8)}`, `bsky:${D(9)}`])
    })

    it('Bob : identité, nom Bluesky, avatar, communauté, trois comptes, mutuel, via GPS.social', async () => {
      const [bobRow] = await pgMyNetworkRepository.getPage(alice, 'followers', null, null, 1)
      expect(bobRow).toMatchObject({
        person_key: `i:${identities[0]}`, node_id: T(1), name: 'Bob Bsky', avatar_url: 'https://cdn/bob.jpg',
        community: 3, relation: 'mutual', sort_at: null, follow: null,
      })
      expect(bobRow.accounts).toEqual([
        { network: 'twitter', accountId: T(1), handle: '@bobx', instance: null, followedViaGps: false },
        { network: 'bluesky', accountId: D(1), handle: `bob-${tag}.bsky.social`, instance: null, followedViaGps: true },
        { network: 'mastodon', accountId: '99', handle: `Bob${tag}@mastodon.social`, instance: 'mastodon.social', followedViaGps: false },
      ])
    })

    it('sans identité : un abonné X du graphe n’est plus affiché (055) ; un abonné Bluesky garde le nom de son nœud', async () => {
      const rows = await pgMyNetworkRepository.getPage(alice, 'followers', null, null, 51)
      const two = rows.find(r => r.person_key === `x:${T(2)}`)
      // Avant 055 : affiché sous le libellé du graphe. Depuis : sans identité, pas de ligne.
      if (has055) expect(two).toBeUndefined()
      else expect(two).toMatchObject({ name: 'Two', community: 5, relation: 'follows_you' })
      expect(rows.find(r => r.person_key === `b:${D(8)}`)).toMatchObject({ name: 'Eight', avatar_url: 'https://cdn/eight.jpg', relation: 'follows_you', community: null })
      expect(rows.find(r => r.person_key === `b:${D(9)}`)).toMatchObject({ name: 'Nine', relation: 'mutual' })
      // Le graphe ne donne jamais le nom (055) : Bob garde sa communauté, pas « Bob Graph ».
      expect(rows.map(r => r.name)).not.toContain('Bob Graph')
    })

    it('pagination keyset sur deux segments, fin propre', async () => {
      const all = has055 ? [`x:${T(1)}`, `bsky:${D(8)}`, `bsky:${D(9)}`] : [`x:${T(1)}`, `x:${T(2)}`, `bsky:${D(8)}`, `bsky:${D(9)}`]
      const p1 = await pgMyNetworkRepository.getPage(alice, 'followers', null, null, 2)
      expect(keys(p1)).toEqual(all.slice(0, 2))
      const p2 = await pgMyNetworkRepository.getPage(alice, 'followers', p1[1].segment, p1[1].seg_key, 2)
      expect(keys(p2)).toEqual(all.slice(2, 4))
      const p3 = await pgMyNetworkRepository.getPage(alice, 'followers', 'bsky', D(9), 2)
      expect(p3).toEqual([])
    })
  })

  describe('Suivi et Lien mutuel', () => {
    it('Suivi : archive X puis syncs, D4 sauté (même identité que T4), compte modéré gardé (093)', async () => {
      const rows = await pgMyNetworkRepository.getPage(alice, 'following', null, null, 51)
      // T8 (graphe seulement, sans identité) : masqué depuis 053 (30/09), affiché avant.
      const x = [`x:${T(1)}`, `x:${T(4)}`, `x:${T(5)}`, `x:${T(6)}`, `x:${T(7)}`, ...(has053 ? [] : [`x:${T(8)}`])]
      expect(keys(rows)).toEqual([...x, `bsky:${D(9)}`, `masto:${mastodonNodes[1]}`])
      const seven = rows.find(r => r.node_id === T(7))!
      expect(seven.name).toBe('@seven')
      // 093 : son compte Mastodon modéré est un compte comme les autres.
      expect(seven.accounts).toEqual([
        { network: 'twitter', accountId: T(7), handle: '@seven', instance: null, followedViaGps: false },
        { network: 'mastodon', accountId: '77', handle: `seven${tag}@blocked.example`, instance: 'blocked.example', followedViaGps: false },
      ])
      expect(rows.map(r => r.relation)).toEqual(['mutual', 'following', 'following', 'following', 'following', ...(has053 ? [] : ['following']), 'mutual', 'following'])
      expect(rows[rows.length - 1]).toMatchObject({ name: 'Other M', accounts: [{ network: 'mastodon', accountId: null, handle: `other${tag}@fedi.example`, instance: 'fedi.example', followedViaGps: false }] })
    })

    it('Lien mutuel toutes sources confondues', async () => {
      const rows = await pgMyNetworkRepository.getPage(alice, 'mutual', null, null, 51)
      expect(keys(rows)).toEqual([`x:${T(1)}`, `bsky:${D(9)}`])
      expect(rows.every(r => r.relation === 'mutual')).toBe(true)
    })
  })

  describe('À suivre', () => {
    it('plus récents en haut, statuts par cible, déjà suivi partout exclu, modéré suivable (093)', async () => {
      const rows = await pgMyNetworkRepository.getToFollow(alice, null, null, 51, BOTH)
      expect(rows.map(r => r.node_id)).toEqual([T(7), T(5), T(6), T(4), T(1)])
      expect(rows.map(r => r.sort_at)).toEqual([
        '2025-04-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z', '2025-02-01T00:00:00.000Z', '2024-06-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z',
      ])
      // T7 : son compte Mastodon est modéré ; depuis 093 c'est une cible comme une autre.
      expect(rows[0].follow).toEqual({ identityId: identities[4], nodeId: T(7), targets: [{ network: 'mastodon', accountId: '77', handle: `seven${tag}`, instance: 'blocked.example', status: 'available' }] })
      expect(rows[1].follow).toEqual({ identityId: identities[2], nodeId: T(5), targets: [{ network: 'bluesky', accountId: D(5), handle: 'five.bsky.social', instance: null, status: 'failed_retry' }] })
      expect(rows[2].follow!.targets[0].status).toBe('unavailable')
      // T4 : Alice le suit déjà sur Bluesky d'après son sync (D4) → followed (règle des arêtes, 048).
      expect(rows[3].follow!.targets.map(t => [t.network, t.status])).toEqual([['bluesky', 'followed'], ['mastodon', 'available']])
      expect(rows[4].follow).toEqual({
        identityId: identities[0],
        nodeId: T(1),
        targets: [
          { network: 'bluesky', accountId: D(1), handle: `bob-${tag}.bsky.social`, instance: null, status: 'followed' },
          { network: 'mastodon', accountId: '99', handle: `Bob${tag}`, instance: 'mastodon.social', status: 'available' },
        ],
      })
      expect(rows.every(r => r.relation === 'following')).toBe(true)
    })

    it('deuxième page par curseur (became_followable_at, identité — 048)', async () => {
      const rows = await pgMyNetworkRepository.getToFollow(alice, '2025-02-01T00:00:00.000Z', identities[3], 51, BOTH)
      expect(rows.map(r => r.node_id)).toEqual([T(4), T(1)])
    })
  })

  describe('À suivre : réseaux non liés (045)', () => {
    const liste = async (linked: typeof BOTH) =>
      (await pgMyNetworkRepository.getToFollow(alice, null, null, 51, linked)).map(r => r.node_id)
    const blocs = async (linked: typeof BOTH, preview = 3) =>
      (await pgMyNetworkRepository.getToFollowUnlinked(alice, linked, preview)).map(u => [u.network, u.total, u.row.node_id])

    it('tout lié : la liste entière, aucun bloc', async () => {
      expect(await liste(BOTH)).toEqual([T(7), T(5), T(6), T(4), T(1)])
      expect(await blocs(BOTH)).toEqual([])
    })

    it('Bluesky seul : les contacts suivables sur Mastodon seulement (T7) ou déjà suivis sur Bluesky (via GPS.social ou d’après le sync) passent dans le bloc Mastodon', async () => {
      expect(await liste(BSKY)).toEqual([T(5), T(6)])
      expect(await blocs(BSKY)).toEqual([['mastodon', 3, T(7)], ['mastodon', 3, T(4)], ['mastodon', 3, T(1)]])
    })

    it('Mastodon seul : le contact suivable sur Bluesky seulement passe dans le bloc Bluesky', async () => {
      expect(await liste(MASTO)).toEqual([T(7), T(6), T(4), T(1)])
      expect(await blocs(MASTO)).toEqual([['bluesky', 1, T(5)]])
    })

    it('aucun réseau lié : il ne reste que la ligne grisée ; un contact des deux réseaux compte dans les deux blocs', async () => {
      expect(await liste(NONE)).toEqual([T(6)])
      // T4 n'est plus dans le bloc Bluesky : Alice l'y suit déjà d'après son sync (048).
      expect(await blocs(NONE)).toEqual([
        ['bluesky', 1, T(5)],
        ['mastodon', 3, T(7)], ['mastodon', 3, T(4)], ['mastodon', 3, T(1)],
      ])
    })

    it('une ligne sans rien de suivable (unavailable) n’est jamais dans un bloc', async () => {
      for (const linked of [BOTH, BSKY, MASTO, NONE]) {
        expect(await liste(linked)).toContain(T(6))
        expect((await blocs(linked, 10)).map(b => b[2])).not.toContain(T(6))
      }
    })

    it('liste et blocs ne se recoupent pas, et couvrent tout À suivre', async () => {
      for (const linked of [BOTH, BSKY, MASTO, NONE]) {
        const dansLaListe = await liste(linked)
        const dansUnBloc = [...new Set((await blocs(linked, 10)).map(b => b[2]))]
        expect(dansLaListe.filter(n => dansUnBloc.includes(n))).toEqual([])
        expect([...dansLaListe, ...dansUnBloc].sort()).toEqual([T(1), T(4), T(5), T(6), T(7)].sort())
      }
    })

    it('l’aperçu est borné, le total ne l’est pas ; plus récents en haut', async () => {
      expect(await blocs(NONE, 1)).toEqual([['bluesky', 1, T(5)], ['mastodon', 3, T(7)]])
    })

    it('une ligne d’aperçu porte les mêmes champs qu’une ligne de la liste', async () => {
      const [bloc] = await pgMyNetworkRepository.getToFollowUnlinked(alice, BSKY, 3)
      const [ligne] = (await pgMyNetworkRepository.getToFollow(alice, null, null, 51, BOTH)).filter(r => r.node_id === T(7))
      expect(bloc.row).toEqual(ligne)
    })

    it('le curseur de la liste filtrée reste (became_followable_at, identité)', async () => {
      const p1 = await pgMyNetworkRepository.getToFollow(alice, null, null, 1, MASTO)
      expect(p1.map(r => r.node_id)).toEqual([T(7)])
      const p2 = await pgMyNetworkRepository.getToFollow(alice, p1[0].sort_at, p1[0].identity_id, 3, MASTO)
      expect(p2.map(r => r.node_id)).toEqual([T(6), T(4), T(1)])
    })

    it('aperçu hors bornes : 22023', async () => {
      await expect(pgMyNetworkRepository.getToFollowUnlinked(alice, NONE, 0)).rejects.toMatchObject({ code: '22023' })
      await expect(pgMyNetworkRepository.getToFollowUnlinked(alice, NONE, 11)).rejects.toMatchObject({ code: '22023' })
    })
  })

  // En dernier : ces tests écrivent (première apparition, visites, date de suivi de T1).
  describe.skipIf(!has052)('052 : première apparition dans À suivre, suivis récents', () => {
    const syncJobs: string[] = []
    let idOf: Record<string, string> = {}

    afterAll(async () => {
      if (syncJobs.length > 0) await fx(`DELETE FROM jobs.network_sync_jobs WHERE id = ANY($1::bigint[])`, [syncJobs])
    })

    it('toute première fois : contacts notés avec l’ancienne date de tri, même ordre, aucun nouveau', async () => {
      const page = await pgMyNetworkRepository.getToFollowPage(alice, null, null, 51, BOTH)
      expect(page.rows.map(r => r.node_id)).toEqual([T(7), T(5), T(6), T(4), T(1)])
      expect(page.rows.map(r => r.sort_at)).toEqual([
        '2025-04-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z', '2025-02-01T00:00:00.000Z', '2024-06-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z',
      ])
      expect(page.newCount).toBe(0)
      idOf = Object.fromEntries(page.rows.map(r => [r.node_id!, r.identity_id!]))
      const noted = await fx(`SELECT count(*)::int AS n FROM network.to_follow_arrivals WHERE user_id = $1::uuid`, [alice])
      expect(noted.rows[0].n).toBe(5)
    })

    it('un contact jamais vu (T4) est noté maintenant : en haut, et « nouveau » après la visite précédente', async () => {
      await fx(`DELETE FROM network.to_follow_arrivals WHERE user_id = $1::uuid AND identity_id = $2::uuid`, [alice, idOf[T(4)]])
      // Dernière activité il y a une heure : c'est une nouvelle visite, la frontière = ce moment-là.
      await fx(`UPDATE "next-auth".users SET last_seen_at = now() - interval '1 hour', previous_seen_at = NULL WHERE id = $1::uuid`, [alice])
      const page = await pgMyNetworkRepository.getToFollowPage(alice, null, null, 51, BOTH)
      expect(page.rows.map(r => r.node_id)).toEqual([T(4), T(7), T(5), T(6), T(1)])
      expect(page.newCount).toBe(1)
      expect(Date.parse(page.rows[0].sort_at!)).toBeGreaterThan(Date.now() - 60_000)
    })

    it('visite suivante (frontière après la prise en note) : plus rien de nouveau, même ordre', async () => {
      await fx(`UPDATE "next-auth".users SET last_seen_at = now(), previous_seen_at = now() WHERE id = $1::uuid`, [alice])
      const page = await pgMyNetworkRepository.getToFollowPage(alice, null, null, 51, BOTH)
      expect(page.rows.map(r => r.node_id)).toEqual([T(4), T(7), T(5), T(6), T(1)])
      expect(page.newCount).toBe(0)
    })

    it('page suivante par curseur : lue, jamais prise en note', async () => {
      const first = await pgMyNetworkRepository.getToFollowPage(alice, null, null, 1, BOTH)
      await fx(`DELETE FROM network.to_follow_arrivals WHERE user_id = $1::uuid AND identity_id = $2::uuid`, [alice, idOf[T(1)]])
      const next = await pgMyNetworkRepository.getToFollowPage(alice, first.rows[0].sort_at, first.rows[0].identity_id, 51, BOTH)
      // T1 n'est plus noté : il retombe sur son ancienne date de tri, et la page ne le note pas.
      expect(next.rows.map(r => r.node_id)).toEqual([T(7), T(5), T(6), T(1)])
      const noted = await fx(`SELECT count(*)::int AS n FROM network.to_follow_arrivals WHERE user_id = $1::uuid AND identity_id = $2::uuid`, [alice, idOf[T(1)]])
      expect(noted.rows[0].n).toBe(0)
    })

    it('Suivis ces 7 derniers jours : via GPS.social ; les arêtes des syncs seulement après le premier sync réussi', async () => {
      // Sans suivi récent
      expect(await pgMyNetworkRepository.getRecentFollowsCount(alice)).toBe(0)

      // T1 (Bob) suivi via GPS.social sur Bluesky hier
      await fx(`UPDATE network.sources_targets SET followed_at_bluesky = now() - interval '1 day' WHERE source_id = $1::uuid AND node_id = $2::bigint`, [alice, T(1)])
      expect(await pgMyNetworkRepository.getRecentFollowsCount(alice)).toBe(1)
      const [bobRow] = await pgMyNetworkRepository.getRecentFollows(alice, null, null, 21)
      expect(bobRow.identity_id).toBe(idOf[T(1)])
      expect(bobRow.seg_key).toBe(`i:${idOf[T(1)]}`)

      // Les arêtes Bluesky (D4, D9) datent de la création du jeu de données : sans sync réussi
      // AVANT elles, c'est le premier sync → pas « récentes ». Avec un sync réussi il y a 2 jours : si.
      const job = await fx<{ id: string }>(
        `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, finished_at)
         VALUES ($1::uuid, 'bluesky', 'full_sync', $2, 'success', now() - interval '2 days') RETURNING id::text`,
        [alice, `it-052-${tag}`]
      )
      syncJobs.push(job.rows[0].id)
      expect(await pgMyNetworkRepository.getRecentFollowsCount(alice)).toBe(3)
      const rows = await pgMyNetworkRepository.getRecentFollows(alice, null, null, 21)
      // Plus récents en haut : les deux arêtes (quelques secondes), puis Bob (hier)
      expect(rows[rows.length - 1].seg_key).toBe(`i:${idOf[T(1)]}`)
      expect(rows.map(r => r.relation).every(relation => relation === 'following' || relation === 'mutual')).toBe(true)

      // Pagination keyset
      const page1 = await pgMyNetworkRepository.getRecentFollows(alice, null, null, 1)
      const page2 = await pgMyNetworkRepository.getRecentFollows(alice, page1[0].sort_at, page1[0].seg_key, 21)
      expect([...page1, ...page2].map(r => r.seg_key)).toEqual(rows.map(r => r.seg_key))
    })

    it('jamais les contacts ni les suivis d’une autre personne', async () => {
      expect(await pgMyNetworkRepository.getRecentFollowsCount(bob)).toBe(0)
      expect((await pgMyNetworkRepository.getToFollowPage(bob, null, null, 51, BOTH)).rows).toHaveLength(1)
    })
  })

  describe('isolation et validation', () => {
    it('jamais les contacts d’une autre personne', async () => {
      expect(await pgMyNetworkRepository.getPage(bob, 'followers', null, null, 51)).toEqual([])
      const following = await pgMyNetworkRepository.getPage(bob, 'following', null, null, 51)
      expect(keys(following)).toEqual([`x:${T(4)}`])
      expect(await pgMyNetworkRepository.getToFollow(bob, null, null, 51, BOTH)).toHaveLength(1)
      expect((await pgMyNetworkRepository.getToFollowUnlinked(bob, NONE, 3)).map(u => u.row.node_id)).toEqual([T(4), T(4)])
    })

    it('onglet inconnu ou curseur non numérique : 22023', async () => {
      await expect(pgMyNetworkRepository.getPage(alice, 'nope' as any, null, null, 51)).rejects.toMatchObject({ code: '22023' })
      await expect(pgMyNetworkRepository.getPage(alice, 'followers', 'x', 'abc', 51)).rejects.toMatchObject({ code: '22023' })
      await expect(pgMyNetworkRepository.getToFollow(alice, '2025-01-01T00:00:00Z', null, 51, BOTH)).rejects.toMatchObject({ code: '22023' })
    })
  })
})

// 090 appliquée : Vous suit filtré par communauté (my_network_page à 6 paramètres).
const has090 = canRun && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.my_network_page(uuid,text,text,text,integer,integer)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

/**
 * Vous suit filtré par communauté (090), sur un jeu à part : Carole et ses abonnés. Les nœuds vont
 * dans la table de la version EN COURS du graphe (graph.versions.is_current), celle que lisent
 * graph.graph_current et my_network_build. Communautés de test 900001 (A) et 900002 (B), qu'aucun
 * graphe réel n'a.
 * - Archive X de Carole : abonnés U1 (identité, A), U2 (identité, B), U3 (identité, hors graphe),
 *   U4 (A, sans identité : masqué, 055).
 * - Bluesky de Carole : abonnés E1 (identité à deux comptes X : le plus ancien U5 en A, le plus
 *   récent U6 en B → la ligne est en A, comme my_network_build), E2 (identité Bluesky seule : pas
 *   de communauté), E3 (identité de U1 : sautée, déjà émise par l'archive X).
 * Filtre A : x:U1 puis bsky:E1. Filtre B : x:U2. Sans filtre : U1, U2, U3, E1, E2.
 */
describe.skipIf(!has090)('network.my_network_page filtré par communauté (090)', () => {
  const carole = randomUUID()
  const ctag = randomUUID().slice(0, 8)
  const cbase = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000)) - BigInt(500)
  const U = (n: number) => String(cbase + BigInt(n))
  const E = (n: number) => `did:plc:it-${ctag}-e${n}`
  const ALL_U = [1, 2, 3, 4, 5, 6].map(U)
  const ALL_E = [1, 2, 3].map(E)
  const A = 900001
  const B = 900002
  const own: string[] = []
  let db: Client
  let nodesTable = ''

  async function q<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
    return db.query<T>(text, params)
  }

  async function person(accounts: Array<{ platform: string; id: string; username: string; createdAt?: string }>) {
    const id = (await q<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)).rows[0].id
    own.push(id)
    for (const a of accounts) {
      await q(
        `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance, created_at)
         VALUES ($1::uuid, $2, $3, $4, '', $5::timestamptz)`,
        [id, a.platform, a.id, a.username, a.createdAt ?? '2024-01-01T00:00:00Z']
      )
    }
    return id
  }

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
    await q(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [carole])
    await q(`INSERT INTO network.sources (id) VALUES ($1::uuid)`, [carole])
    // Les colonnes communes à toutes les versions (id, x, y, community, degree : celles de graph_current).
    await q(
      `INSERT INTO graph.${nodesTable} (id, x, y, community, degree)
       SELECT t.id, 0.5, 0.5, t.c, 1 FROM unnest($1::bigint[], $2::integer[]) AS t(id, c)`,
      [[U(1), U(2), U(4), U(5), U(6)], [A, B, A, A, B]]
    )
    const u1 = await person([
      { platform: 'twitter', id: U(1), username: 'u1' },
      { platform: 'bluesky', id: E(3), username: `u1-${ctag}.bsky.social` },
    ])
    await person([{ platform: 'twitter', id: U(2), username: 'u2' }])
    await person([{ platform: 'twitter', id: U(3), username: 'u3' }])
    await person([
      { platform: 'bluesky', id: E(1), username: `e1-${ctag}.bsky.social` },
      { platform: 'twitter', id: U(6), username: 'u6', createdAt: '2023-01-01T00:00:00Z' },
      { platform: 'twitter', id: U(5), username: 'u5', createdAt: '2020-01-01T00:00:00Z' },
    ])
    await person([{ platform: 'bluesky', id: E(2), username: `e2-${ctag}.bsky.social` }])
    expect(u1).toBeTruthy()
    for (const n of [1, 2, 3, 4]) {
      await q(`INSERT INTO network.sources_followers (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [carole, U(n)])
    }
    await q(
      `INSERT INTO network.bluesky_unique_nodes (did, handle, display_name) SELECT d, d, 'E' FROM unnest($1::text[]) AS d`,
      [ALL_E]
    )
    for (const n of [1, 2, 3]) {
      await q(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did) VALUES ($1::uuid, $2)`, [carole, E(n)])
    }
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [carole]],
      [`DELETE FROM network.sources_followers WHERE source_id = $1::uuid`, [carole]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [own]],
      [`DELETE FROM graph.${nodesTable} WHERE id = ANY($1::bigint[])`, [ALL_U]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [ALL_E]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      if (nodesTable || !text.includes('graph.')) await q(text, params).catch(error => failures.push(error))
    }
    await db.end()
    if (failures.length > 0) throw failures[0]
  })

  const keys = (rows: Array<{ segment: string; seg_key: string }>) => rows.map(r => `${r.segment}:${r.seg_key}`)

  it('filtre A : l’abonné X de A, puis l’abonné Bluesky dont le plus ancien compte X est en A', async () => {
    const rows = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, A, null, null, 51)
    expect(keys(rows)).toEqual([`x:${U(1)}`, `bsky:${E(1)}`])
    expect(rows.every(r => r.community === A)).toBe(true)
  })

  it('filtre B : seulement l’abonné X de B (le compte X récent de E1 ne compte pas)', async () => {
    const rows = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, B, null, null, 51)
    expect(keys(rows)).toEqual([`x:${U(2)}`])
  })

  it('la liste filtrée = la liste sans filtre, privée des lignes d’une autre communauté, dans le même ordre', async () => {
    const all = await pgMyNetworkRepository.getPage(carole, 'followers', null, null, 51)
    for (const c of [A, B]) {
      const filtered = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, c, null, null, 51)
      expect(keys(filtered)).toEqual(keys(all.filter(r => r.community === c)))
    }
  })

  it('pagination : une ligne par page, du segment x au segment bsky, fin propre', async () => {
    const first = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, A, null, null, 1)
    expect(keys(first)).toEqual([`x:${U(1)}`])
    const second = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, A, first[0].segment, first[0].seg_key, 1)
    expect(keys(second)).toEqual([`bsky:${E(1)}`])
    const third = await pgMyNetworkRepository.getFollowersInCommunityPage(carole, A, second[0].segment, second[0].seg_key, 1)
    expect(third).toEqual([])
  })

  it('sans filtre, la nouvelle signature rend exactement l’ancienne', async () => {
    const before = await pgMyNetworkRepository.getPage(carole, 'followers', null, null, 51)
    const res = await queryNetwork(
      `SELECT person_key, segment, seg_key, community FROM network.my_network_page($1::uuid, 'followers', NULL, NULL, 51, NULL)`,
      [carole]
    )
    expect(res.rows.map(r => `${r.segment}:${r.seg_key}`)).toEqual(keys(before))
  })

  it('une communauté inconnue : liste vide, pas d’erreur', async () => {
    expect(await pgMyNetworkRepository.getFollowersInCommunityPage(carole, 900099, null, null, 51)).toEqual([])
  })

  it('le filtre sur un autre onglet, une communauté négative, un curseur non numérique : 22023', async () => {
    for (const [text, params] of [
      [`SELECT * FROM network.my_network_page($1::uuid, 'following', NULL, NULL, 5, $2::integer)`, [carole, A]],
      [`SELECT * FROM network.my_network_page($1::uuid, 'followers', NULL, NULL, 5, -1)`, [carole]],
      [`SELECT * FROM network.my_network_page($1::uuid, 'followers', 'x', 'abc', 5, $2::integer)`, [carole, A]],
    ] as Array<[string, unknown[]]>) {
      await expect(queryNetwork(text, params)).rejects.toMatchObject({ code: '22023' })
    }
  })
})
