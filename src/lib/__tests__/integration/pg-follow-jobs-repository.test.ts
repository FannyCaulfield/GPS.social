import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryJobs } from '@/lib/database'
import { pgFollowJobsRepository } from '@/lib/repositories/jobs/pg-follow-jobs-repository'

/**
 * jobs.enqueue_follow_job, jobs.get_follow_job_status et jobs.resolve_follow_job (migrations 043
 * et 048 : la clé est l'identité) sur une vraie base, derrière POST /api/follow-jobs et
 * GET /api/follow-jobs/status.
 *
 * Jeu de données : Alice (Bluesky lié), Carol (Bluesky et Mastodon liés), Dave (aucun réseau
 * lié). Ids X négatifs T1…T7, comme dans pg-my-network-repository.test.ts :
 *   T1 déjà suivi sur Bluesky · T4 Bluesky + Mastodon · T5 Bluesky · T6 Bluesky marqué
 *   introuvable (network.nodes) · T7 Mastodon modéré (suivable depuis 093 : pas par Alice, qui
 *   n'a pas lié Mastodon ; par Carol, le temps d'un test) · T9 dans les suivis de personne.
 * Syncs (048) : Carol suit sur Bluesky D4 (= T4, déjà suivi sur Bluesky d'après son sync) et D12
 * (« Twelve », Bluesky + Mastodon, hors de toute archive X : contact venu d'un sync, proposé sur
 * Mastodon seulement, ligne de job SANS id X).
 *
 * Deux rôles : les appels passent par le repository, donc par le rôle de l'application, qui n'a
 * AUCUN droit sur les tables de la file (seulement EXECUTE sur les deux fonctions) ; le jeu de
 * données, la lecture des tables et la résolution que fera le worker passent par
 * TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Aucun job n'est poussé dans Redis : le worker
 * ne les voit que s'il tourne sur cette base avec la file ouverte — ne pas lancer ce fichier sur
 * une base où c'est le cas. Tout est supprimé en fin de fichier. Sauté sans le rôle ou sans 043.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryJobs<{ ok: boolean }>(
    `SELECT to_regprocedure('jobs.enqueue_follow_job(uuid,uuid[],text[],text)') IS NOT NULL
        AND to_regprocedure('jobs.get_follow_job_status(uuid,uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

// 054 appliquée : jobs.cancel_follow_job (désactiver la reconnexion automatique arrête son job).
const has054 = canRun && (
  await queryJobs<{ ok: boolean }>(`SELECT to_regprocedure('jobs.cancel_follow_job(uuid,text[])') IS NOT NULL AS ok`)
).rows[0]?.ok === true

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const alice = randomUUID()
const carol = randomUUID()
const dave = randomUUID()
const people = [alice, carol, dave]
const tag = randomUUID().slice(0, 8)

const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T = (n: number) => String(base + BigInt(n))
const D = (n: number) => `did:plc:it-${tag}-f${n}`
const ALL_T = [1, 4, 5, 6, 7, 9].map(T)
const identities: string[] = []
/** Identité du contact n (ordre de création dans beforeAll) : la clé des demandes depuis 048. */
const I = (n: number) => identities[[1, 4, 5, 6, 7, 9, 12].indexOf(n)]

async function identity(accounts: Array<{ platform: string; id: string; username: string; instance?: string; blocked?: boolean }>) {
  const res = await fx<{ id: string }>(`INSERT INTO identity.identities DEFAULT VALUES RETURNING id`)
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

async function items(jobId: string) {
  const res = await fx<{ node_id: string | null; network: string; target_account_id: string; target_handle: string; target_instance: string | null; status: string }>(
    // Tri sur la colonne (bigint), pas sur sa sortie en texte : avec des ids négatifs l'ordre s'inverse.
    // Contact venu d'un sync (048) : node_id NULL, en dernier.
    `SELECT i.node_id::text AS node_id, i.network, i.target_account_id, i.target_handle, i.target_instance, i.status
     FROM jobs.follow_job_items i WHERE i.job_id = $1::uuid ORDER BY i.node_id DESC NULLS LAST, i.network`,
    [jobId]
  )
  return res.rows
}

describe.skipIf(!canRun)('jobs.enqueue_follow_job / get_follow_job_status (043)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) SELECT unnest($1::uuid[])`, [people])
    await fx(`INSERT INTO network.sources (id) SELECT unnest($1::uuid[])`, [people])
    await fx(
      `INSERT INTO network.nodes (twitter_id, bluesky_unavailable) SELECT t, t = $2::bigint FROM unnest($1::bigint[]) AS t`,
      [ALL_T, T(6)]
    )

    // Comptes liés : le trigger de social_accounts crée l'identité de chaque personne.
    await fx(
      `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance) VALUES
         ($1::uuid, 'bluesky', $3, 'alice.bsky.social', ''),
         ($2::uuid, 'bluesky', $4, 'carol.bsky.social', ''),
         ($2::uuid, 'mastodon', $5, 'carol', 'https://piaille.fr')`,
      [alice, carol, `did:plc:it-${tag}-alice`, `did:plc:it-${tag}-carol`, `it-${tag}-carol`]
    )

    // Dictionnaire des contacts
    await identity([{ platform: 'twitter', id: T(1), username: 'one' }, { platform: 'bluesky', id: D(1), username: 'one.bsky.social' }])
    await identity([
      { platform: 'twitter', id: T(4), username: 'four' },
      { platform: 'bluesky', id: D(4), username: 'four.bsky.social' },
      { platform: 'mastodon', id: '44', username: '@four', instance: 'https://Fedi.Example/' },
    ])
    await identity([{ platform: 'twitter', id: T(5), username: 'five' }, { platform: 'bluesky', id: D(5), username: 'five.bsky.social' }])
    await identity([{ platform: 'twitter', id: T(6), username: 'six' }, { platform: 'bluesky', id: D(6), username: 'six.bsky.social' }])
    await identity([
      { platform: 'twitter', id: T(7), username: 'seven' },
      { platform: 'mastodon', id: '77', username: 'seven', instance: 'blocked.example', blocked: true },
    ])
    await identity([{ platform: 'twitter', id: T(9), username: 'nine' }, { platform: 'bluesky', id: D(9), username: 'nine.bsky.social' }])
    await identity([
      { platform: 'bluesky', id: D(12), username: 'twelve.bsky.social' },
      { platform: 'mastodon', id: '1212', username: 'twelve', instance: 'fedi.example' },
    ])

    // Sync Bluesky de Carol (048) : D4 (= T4) et D12.
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, 'four.bsky.social'), ($2, 'twelve.bsky.social')`, [D(4), D(12)])
    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2), ($1::uuid, $3)`, [carol, D(4), D(12)])

    // Suivis d'archive X
    await fx(
      `INSERT INTO network.sources_targets (source_id, node_id, has_follow_bluesky) VALUES
         ($1::uuid, $2::bigint, true), ($1::uuid, $3::bigint, false), ($1::uuid, $4::bigint, false),
         ($1::uuid, $5::bigint, false), ($1::uuid, $6::bigint, false)`,
      [alice, T(1), T(4), T(5), T(6), T(7)]
    )
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [carol, T(4)])
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [dave, T(4)])
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      // Avant les personnes : identities.app_user_id est ON DELETE SET NULL, l'identité créée par le trigger resterait.
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      // La cascade emporte social_accounts, sources, sources_targets, follow_jobs et leurs lignes.
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followings_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [[D(4), D(12)]]],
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

  let aliceJob: string

  it('une sélection : cibles résolues en base, seulement ce qui est suivable sur un réseau lié', async () => {
    // T1 déjà suivi, T6 introuvable, T9 pas dans ses suivis, Mastodon de T4 : réseau non lié.
    const jobId = await pgFollowJobsRepository.enqueue(alice, [I(1), I(4), I(5), I(6), I(9)], null, 'relations')
    expect(jobId).not.toBeNull()
    aliceJob = jobId!

    expect(await items(aliceJob)).toEqual([
      { node_id: T(5), network: 'bluesky', target_account_id: D(5), target_handle: 'five.bsky.social', target_instance: null, status: 'pending' },
      { node_id: T(4), network: 'bluesky', target_account_id: D(4), target_handle: 'four.bsky.social', target_instance: null, status: 'pending' },
    ])
  })

  it('état du job : en attente, compteurs par réseau', async () => {
    expect(await pgFollowJobsRepository.getStatus(alice, aliceJob)).toEqual({
      id: aliceJob, status: 'pending', total: 2, done: 0,
      counts: { bluesky: { pending: 2 } }, resume_at: null, reauth_provider: null, resolving: false,
    })
    expect((await pgFollowJobsRepository.getStatus(alice, null))?.id).toBe(aliceJob)
  })

  it('une nouvelle demande s’ajoute au job en cours, sans doublon', async () => {
    expect(await pgFollowJobsRepository.enqueue(alice, [I(4)], null, 'relations')).toBe(aliceJob)
    expect((await pgFollowJobsRepository.getStatus(alice, aliceJob))?.total).toBe(2)
    const jobs = await fx(`SELECT 1 FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [alice])
    expect(jobs.rowCount).toBe(1)
  })

  it('« Réessayer » : une ligne en échec passager repasse en attente, une ligne suivie ne bouge pas', async () => {
    await fx(`UPDATE jobs.follow_job_items SET status = 'failed_retry', error_code = 'X' WHERE job_id = $1::uuid AND node_id = $2::bigint`, [aliceJob, T(4)])
    await fx(`UPDATE jobs.follow_job_items SET status = 'followed' WHERE job_id = $1::uuid AND node_id = $2::bigint`, [aliceJob, T(5)])
    await pgFollowJobsRepository.enqueue(alice, [I(4), I(5)], null, 'relations')

    expect((await items(aliceJob)).map(i => [i.node_id, i.status])).toEqual([[T(5), 'followed'], [T(4), 'pending']])
    expect(await pgFollowJobsRepository.getStatus(alice, aliceJob)).toMatchObject({
      total: 2, done: 1, counts: { bluesky: { followed: 1, pending: 1 } },
    })
  })

  it('le job d’une autre personne est invisible', async () => {
    expect(await pgFollowJobsRepository.getStatus(carol, aliceJob)).toBeNull()
    expect(await pgFollowJobsRepository.getStatus(carol, null)).toBeNull()
  })

  it('rien à suivre : aucun job créé', async () => {
    await fx(`UPDATE jobs.follow_jobs SET status = 'success', finished_at = now() WHERE id = $1::uuid`, [aliceJob])
    expect(await pgFollowJobsRepository.enqueue(alice, [I(1), I(6), I(7), I(9)], null, 'relations')).toBeNull()
    const active = await fx(`SELECT 1 FROM jobs.follow_jobs WHERE user_id = $1::uuid AND status = 'pending'`, [alice])
    expect(active.rowCount).toBe(0)
  })

  it('aucun réseau lié : aucun job', async () => {
    expect(await pgFollowJobsRepository.enqueue(dave, [I(4)], null, 'relations')).toBeNull()
    expect(await pgFollowJobsRepository.enqueue(dave, null, null, 'automatic_reconnect')).toBeNull()
  })

  it('« tout suivre » : job marqué à résoudre, sans ligne ; le worker le remplit (archive X et sync)', async () => {
    const jobId = await pgFollowJobsRepository.enqueue(carol, null, null, 'automatic_reconnect')
    expect(jobId).not.toBeNull()
    expect(await pgFollowJobsRepository.getStatus(carol, jobId)).toMatchObject({ status: 'pending', total: 0, resolving: true })

    // Ce que fait le worker à son premier passage (l'application n'a pas ce droit).
    const resolved = await fx<{ added: number }>(`SELECT jobs.resolve_follow_job($1::uuid) AS added`, [jobId])
    expect(Number(resolved.rows[0].added)).toBe(2)

    // T4 : pas de Bluesky, Carol le suit déjà d'après son sync (règle des arêtes, 048). Instance
    // normalisée (« https://Fedi.Example/ » → « fedi.example »), « @ » du pseudo retiré.
    // Twelve : contact de son sync Bluesky, proposé sur Mastodon seulement, sans id X.
    expect(await items(jobId!)).toEqual([
      { node_id: T(4), network: 'mastodon', target_account_id: '44', target_handle: 'four', target_instance: 'fedi.example', status: 'pending' },
      { node_id: null, network: 'mastodon', target_account_id: '1212', target_handle: 'twelve', target_instance: 'fedi.example', status: 'pending' },
    ])
    const twelve = await fx(`SELECT identity_id FROM jobs.follow_job_items WHERE job_id = $1::uuid AND node_id IS NULL`, [jobId])
    expect(twelve.rows.map(r => r.identity_id)).toEqual([I(12)])
    expect(await pgFollowJobsRepository.getStatus(carol, jobId)).toMatchObject({ total: 2, resolving: false })
  })

  it('un réseau choisi : les autres ne sont pas mis en file', async () => {
    await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
    const jobId = await pgFollowJobsRepository.enqueue(carol, [I(4)], ['mastodon'], 'relations')
    expect((await items(jobId!)).map(i => i.network)).toEqual(['mastodon'])
  })

  it('un contact de sync se demande par son identité ; jamais sur le réseau d’où il vient', async () => {
    await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
    const jobId = await pgFollowJobsRepository.enqueue(carol, [I(12)], null, 'relations')
    expect((await items(jobId!)).map(i => [i.node_id, i.network])).toEqual([[null, 'mastodon']])
    // Bluesky seul demandé : rien (Carol le suit déjà sur Bluesky) → aucune ligne ajoutée.
    await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
    expect(await pgFollowJobsRepository.enqueue(carol, [I(12)], ['bluesky'], 'relations')).toBeNull()
  })

  it('093 : un compte modéré est une cible comme une autre', async () => {
    await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [carol, T(7)])
    try {
      const jobId = await pgFollowJobsRepository.enqueue(carol, [I(7)], null, 'relations')
      expect(jobId).not.toBeNull()
      expect(await items(jobId!)).toEqual([
        { node_id: T(7), network: 'mastodon', target_account_id: '77', target_handle: 'seven', target_instance: 'blocked.example', status: 'pending' },
      ])
    } finally {
      await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
      await fx(`DELETE FROM network.sources_targets WHERE source_id = $1::uuid AND node_id = $2::bigint`, [carol, T(7)])
    }
  })

  it('entrée refusée par la base : 22023', async () => {
    await expect(pgFollowJobsRepository.enqueue(alice, [I(4)], ['twitter' as any], 'relations')).rejects.toMatchObject({ code: '22023' })
    await expect(pgFollowJobsRepository.enqueue(alice, [], null, 'relations')).rejects.toMatchObject({ code: '22023' })
    await expect(pgFollowJobsRepository.enqueue(alice, [I(4)], null, 'prospectif' as any)).rejects.toMatchObject({ code: '22023' })
  })

  describe.skipIf(!has054)('jobs.cancel_follow_job (054)', () => {
    const AUTO = ['automatic_reconnect', 'prospective'] as const

    it('« tout suivre » résolu puis arrêté : job cancelled, lignes en attente sautées', async () => {
      await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
      const jobId = await pgFollowJobsRepository.enqueue(carol, null, null, 'automatic_reconnect')
      await fx(`SELECT jobs.resolve_follow_job($1::uuid)`, [jobId])
      expect(await pgFollowJobsRepository.cancel(carol, AUTO)).toBe(jobId)
      expect(await pgFollowJobsRepository.getStatus(carol, jobId)).toMatchObject({ status: 'cancelled', triggered_by: 'automatic_reconnect', done: 2, resolving: false })
      expect((await items(jobId!)).map(i => i.status)).toEqual(['skipped', 'skipped'])
      // Plus rien d'actif : un second arrêt ne trouve rien.
      expect(await pgFollowJobsRepository.cancel(carol, AUTO)).toBeNull()
    })

    it('arrêté avant que le worker le prépare : il ne trouve plus rien à préparer', async () => {
      await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
      const jobId = await pgFollowJobsRepository.enqueue(carol, null, null, 'automatic_reconnect')
      expect(await pgFollowJobsRepository.cancel(carol, AUTO)).toBe(jobId)
      const resolved = await fx<{ added: number }>(`SELECT jobs.resolve_follow_job($1::uuid) AS added`, [jobId])
      expect(Number(resolved.rows[0].added ?? 0)).toBe(0)
      expect(await items(jobId!)).toEqual([])
    })

    it('un job lancé depuis Relations continue', async () => {
      await fx(`DELETE FROM jobs.follow_jobs WHERE user_id = $1::uuid`, [carol])
      const jobId = await pgFollowJobsRepository.enqueue(carol, [I(4)], null, 'relations')
      expect(await pgFollowJobsRepository.cancel(carol, AUTO)).toBeNull()
      expect(await pgFollowJobsRepository.getStatus(carol, jobId)).toMatchObject({ status: 'pending', triggered_by: 'relations' })
    })

    it('entrée refusée par la base : 22023', async () => {
      await expect(pgFollowJobsRepository.cancel(carol, [])).rejects.toMatchObject({ code: '22023' })
      await expect(pgFollowJobsRepository.cancel(carol, ['autre' as any])).rejects.toMatchObject({ code: '22023' })
    })
  })

  it('l’application n’a aucun droit sur les tables de la file', async () => {
    await expect(queryJobs(`SELECT 1 FROM jobs.follow_jobs LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    await expect(queryJobs(`SELECT jobs.resolve_follow_job($1::uuid)`, [aliceJob])).rejects.toMatchObject({ code: '42501' })
  })
})
