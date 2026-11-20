import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgOnboardingResultsRepository } from '@/lib/repositories/network/pg-onboarding-results-repository'

/**
 * network.get_onboarding_results (migration 039) sur une vraie base, derrière
 * GET /api/onboarding/results.
 *
 * Jeu de données connu, deux personnes (Alice, Bob) et une sans job (Carol) :
 * - X d'Alice : abonnés {T1, T2}, abonnements {T2, T3} → 3 contacts ; T1 a un Bluesky → 1 trouvé ;
 *   T2 n'a que Twitter, T3 un Mastodon sans nom → non trouvés.
 * - Bluesky d'Alice : deux jobs (failed puis success) → une seule entrée ; abonnés {D1, D2},
 *   abonnements {D2, D3} actifs + D4 inactif → 3 contacts ; D1 a un Mastodon → 1 trouvé.
 * - Mastodon d'Alice : job running → absent, malgré des arêtes.
 * - YouTube d'Alice : job failed → présent à 0, malgré des arêtes.
 * - Bob : X avec T1 et T4, Mastodon réussi (« Moi@piaille.fr », dictionnaire en
 *   « https://piaille.fr » avec un Bluesky), Bluesky réussi puis relancé (running) → absent.
 *
 * Deux rôles :
 * - les LECTURES passent par le repository, donc par le rôle de l'application (POSTGRES_USER,
 *   nexus_app depuis 037). C'est voulu : le test vérifie aussi que l'app a le droit d'appeler la
 *   fonction (039 + 040) ;
 * - le jeu de données est ÉCRIT par un rôle qui peut remplir les tables du worker
 *   (*_unique_nodes, sources_*, identities…), interdites à nexus_app :
 *   TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD (même hôte, port direct, base).
 *
 * Ne se lance que si 039 est appliquée et que le rôle de fixture est fourni. Les jobs sont créés
 * hors `pending` / `retrying` : les triggers de notification ne les envoient pas au worker. Tout
 * est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.get_onboarding_results(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

/** Écriture du jeu de données, avec le rôle de fixture. */
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const alice = randomUUID()
const bob = randomUUID()
const carol = randomUUID()
const tag = randomUUID().slice(0, 8)

// Ids Twitter négatifs : aucun id réel (snowflake) ne l'est.
const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T1 = String(base + BigInt(1))
const T2 = String(base + BigInt(2))
const T3 = String(base + BigInt(3))
const T4 = String(base + BigInt(4))
const D1 = `did:plc:it-${tag}-1`
const D2 = `did:plc:it-${tag}-2`
const D3 = `did:plc:it-${tag}-3`
const D4 = `did:plc:it-${tag}-4`
const MASTO_USER = `Moi${tag}`
const identities: string[] = []
const mastodonNodes: string[] = []
const youtubeNodes: string[] = []

async function identity(accounts: Array<[platform: string, accountId: string, username: string, instance?: string]>) {
  const res = await fx<{ id: string }>(`INSERT INTO identity.identities DEFAULT VALUES RETURNING id`)
  const id = res.rows[0].id
  identities.push(id)
  for (const [platform, accountId, username, instance] of accounts) {
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, $2, $3, $4, $5)`,
      [id, platform, accountId, username, instance ?? '']
    )
  }
}

async function syncJob(userId: string, provider: string, status: string, createdAt: string) {
  await fx(
    `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by, created_at, finished_at)
     VALUES ($1::uuid, $2, 'full_sync', $3, $4, 'integration_test', $5::timestamptz,
             CASE WHEN $4 IN ('running') THEN NULL ELSE $5::timestamptz + interval '1 minute' END)`,
    [userId, provider, `it:${userId}:${provider}:${randomUUID()}`, status, createdAt]
  )
}

async function archiveJob(userId: string, status: string, createdAt: string) {
  await fx(
    `INSERT INTO jobs.import_jobs (user_id, status, job_type, created_at, completed_at)
     VALUES ($1::uuid, $2, 'large_file_import', $3::timestamptz,
             CASE WHEN $2 = 'completed' THEN $3::timestamptz + interval '5 minutes' END)`,
    [userId, status, createdAt]
  )
}

async function xContacts(userId: string, followers: string[], targets: string[]) {
  await fx(`INSERT INTO network.sources (id) VALUES ($1::uuid)`, [userId])
  for (const node of followers) {
    await fx(`INSERT INTO network.sources_followers (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [userId, node])
  }
  for (const node of targets) {
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [userId, node])
  }
}

async function blueskyEdge(userId: string, kind: 'followers' | 'followings', did: string, active = true) {
  const column = kind === 'followers' ? 'follower_did' : 'following_did'
  await fx(
    `INSERT INTO network.bluesky_${kind}_edges (user_id, ${column}, is_active) VALUES ($1::uuid, $2, $3)`,
    [userId, did, active]
  )
}

async function mastodonFollowing(userId: string, username: string, instance: string) {
  const res = await fx<{ id: string }>(
    `INSERT INTO network.mastodon_unique_nodes (username, username_normalized, instance, instance_normalized)
     VALUES ($1, lower($1), $2, lower($2)) RETURNING id`,
    [username, instance]
  )
  mastodonNodes.push(res.rows[0].id)
  await fx(
    `INSERT INTO network.mastodon_followings_edges (user_id, following_node_id) VALUES ($1::uuid, $2::bigint)`,
    [userId, res.rows[0].id]
  )
}

describe.skipIf(!canRun)('network.get_onboarding_results (039)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid), ($3::uuid)`, [alice, bob, carol])
    await fx(`INSERT INTO network.nodes (twitter_id) SELECT unnest($1::bigint[])`, [[T1, T2, T3, T4]])
    await fx(`INSERT INTO network.bluesky_unique_nodes (did) SELECT unnest($1::text[])`, [[D1, D2, D3, D4]])

    // Dictionnaire
    await identity([['twitter', T1, 't1'], ['bluesky', `did:plc:it-${tag}-t1`, 't1.bsky.social']])
    await identity([['twitter', T2, 't2']])
    await identity([['twitter', T3, 't3'], ['mastodon', `it-${tag}-t3`, '', 'https://mastodon.social']])
    await identity([['bluesky', D1, 'd1.bsky.social'], ['mastodon', `it-${tag}-d1`, 'd1', 'https://mamot.fr']])
    await identity([['bluesky', D2, 'd2.bsky.social'], ['twitter', String(base + BigInt(20)), 'd2']])
    await identity([['mastodon', `it-${tag}-moi`, MASTO_USER, 'https://piaille.fr'], ['bluesky', `did:plc:it-${tag}-moi`, 'moi.bsky.social']])

    // Alice
    await archiveJob(alice, 'completed', '2026-09-20T10:00:00Z')
    await xContacts(alice, [T1, T2], [T2, T3])
    await syncJob(alice, 'bluesky', 'failed', '2026-09-20T11:00:00Z')
    await syncJob(alice, 'bluesky', 'success', '2026-09-21T11:00:00Z')
    await blueskyEdge(alice, 'followers', D1)
    await blueskyEdge(alice, 'followers', D2)
    await blueskyEdge(alice, 'followings', D2)
    await blueskyEdge(alice, 'followings', D3)
    await blueskyEdge(alice, 'followings', D4, false)
    await syncJob(alice, 'mastodon', 'running', '2026-09-21T12:00:00Z')
    await mastodonFollowing(alice, `Autre${tag}`, 'mamot.fr')
    await syncJob(alice, 'youtube', 'failed', '2026-09-21T13:00:00Z')
    const yt = await fx<{ id: string }>(
      `INSERT INTO network.youtube_unique_nodes (channel_id) VALUES ($1) RETURNING id`, [`UC-it-${tag}`]
    )
    youtubeNodes.push(yt.rows[0].id)
    await fx(
      `INSERT INTO network.youtube_followings_edges (user_id, following_node_id) VALUES ($1::uuid, $2::bigint)`,
      [alice, yt.rows[0].id]
    )

    // Bob
    await archiveJob(bob, 'completed', '2026-09-20T10:00:00Z')
    await xContacts(bob, [], [T1, T4])
    await syncJob(bob, 'mastodon', 'success', '2026-09-21T10:00:00Z')
    await mastodonFollowing(bob, MASTO_USER, 'piaille.fr')
    await syncJob(bob, 'bluesky', 'success', '2026-09-20T10:00:00Z')
    await syncJob(bob, 'bluesky', 'running', '2026-09-22T10:00:00Z')
    await blueskyEdge(bob, 'followers', D1)
  })

  afterAll(async () => {
    // Chaque suppression est tentée même si une autre échoue : un beforeAll interrompu ne doit
    // rien laisser derrière lui. users en premier : la cascade emporte sources, arêtes, jobs.
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob, carol]]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [identities]],
      [`DELETE FROM network.nodes WHERE twitter_id = ANY($1::bigint[])`, [[T1, T2, T3, T4]]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [[D1, D2, D3, D4]]],
      [`DELETE FROM network.mastodon_unique_nodes WHERE id = ANY($1::bigint[])`, [mastodonNodes]],
      [`DELETE FROM network.youtube_unique_nodes WHERE id = ANY($1::bigint[])`, [youtubeNodes]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  const byProvider = async (userId: string) =>
    Object.fromEntries((await pgOnboardingResultsRepository.getResults(userId)).map(row => [row.provider, row]))

  it('aucun job : aucune source', async () => {
    expect(await pgOnboardingResultsRepository.getResults(carol)).toEqual([])
  })

  it('archive X terminée : abonnés + abonnements dédoublonnés, correspondance par identité', async () => {
    const { twitter } = await byProvider(alice)
    expect(twitter).toMatchObject({ status: 'success', contacts: 3, matched: 1 })
    expect(twitter.job_finished_at).toBe('2026-09-20T10:05:00.000Z')
  })

  it('deux jobs Bluesky : une seule entrée, le dernier ; arête inactive non comptée', async () => {
    const rows = await pgOnboardingResultsRepository.getResults(alice)
    expect(rows.filter(row => row.provider === 'bluesky')).toHaveLength(1)
    const { bluesky } = await byProvider(alice)
    expect(bluesky).toMatchObject({ status: 'success', contacts: 3, matched: 1 })
  })

  it('source en cours : absente, même avec des arêtes', async () => {
    expect(Object.keys(await byProvider(alice)).sort()).toEqual(['bluesky', 'twitter', 'youtube'])
  })

  it('dernier job relancé (running) après un succès : absente', async () => {
    expect((await byProvider(bob)).bluesky).toBeUndefined()
  })

  it('source failed : présente, contacts et matched à 0', async () => {
    const { youtube } = await byProvider(alice)
    expect(youtube).toMatchObject({ status: 'failed', contacts: 0, matched: 0 })
  })

  it('Mastodon : nom + instance, « https:// » du dictionnaire ignoré', async () => {
    const { mastodon } = await byProvider(bob)
    expect(mastodon).toMatchObject({ status: 'success', contacts: 1, matched: 1 })
  })

  it('jamais les contacts d’une autre personne', async () => {
    const bobs = await byProvider(bob)
    expect(bobs.twitter).toMatchObject({ contacts: 2, matched: 1 })
    const alices = await byProvider(alice)
    expect(alices.twitter).toMatchObject({ contacts: 3, matched: 1 })
    expect(alices.bluesky.contacts).toBe(3)
  })

  it('empreinte des jobs : change quand un job change de statut', async () => {
    const before = await pgOnboardingResultsRepository.getJobsFingerprint(bob)
    await fx(
      `UPDATE jobs.network_sync_jobs SET status = 'success', finished_at = now()
       WHERE user_id = $1::uuid AND status = 'running'`,
      [bob]
    )
    const after = await pgOnboardingResultsRepository.getJobsFingerprint(bob)
    expect(after).not.toBe(before)
    expect(await pgOnboardingResultsRepository.getJobsFingerprint(bob)).toBe(after)
  })
})
