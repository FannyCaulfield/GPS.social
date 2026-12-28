import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryJobs } from '@/lib/database'
import { pgFollowJobsRepository } from '@/lib/repositories/jobs/pg-follow-jobs-repository'
import { pgFeedAuthorRepository } from '@/lib/repositories/network/pg-feed-author-repository'
import { pgMyNetworkRepository } from '@/lib/repositories/network/pg-my-network-repository'

/**
 * Migration 059 sur une vraie base (F8) : network.feed_author_profile, network.feed_identity_owner,
 * jobs.enqueue_feed_author_follow et le segment `gps` de Suivi, derrière POST /api/contents/author,
 * GET /api/contents/author-post et POST /api/follow-jobs { feedAuthor }.
 *
 * Jeu de données — lectrices : Alice (Bluesky lié, a Xavier dans son archive X), Carol (Bluesky et
 * Mastodon liés), Dave (aucun réseau lié). Auteurs, tous inscrits :
 *   Paul    Bluesky + Mastodon, partage ses posts, hors de toute archive et de tout sync ;
 *   Nina    Bluesky, n'a jamais répondu au consentement ;
 *   Omar    Bluesky, a retiré son consentement ;
 *   Xavier  X + Bluesky, partage ses posts, dans l'archive X d'Alice (ligne de job AVEC id X) ;
 *   Flora   Bluesky, partage ses posts, suit Alice d'après le sync d'Alice (« Suivre en retour »).
 *
 * Fiches de personnes morales (28/12) : Omar (a refusé) et Xavier (compte modéré le temps d'un test) ont
 * une fiche à leur X ; une troisième, `org`, n'est à personne.
 *
 * Deux rôles, comme pg-follow-jobs-repository.test.ts : les appels passent par les repositories
 * (rôle de l'application) ; le jeu de données et la lecture des tables par TEST_DB_FIXTURE_USER.
 * ⚠️ Les lignes de consentement `feed` déclenchent le pg_notify de 057 : si une app écoute cette
 * base avec FEED_API_URL posée, elle envoie au service feed le consentement de personnes qu'il ne
 * connaît pas (sans effet, vu en F1). Aucun job n'est poussé dans Redis. Tout est supprimé en fin
 * de fichier. Sauté sans le rôle de fixture, sans 059 ou sans 070.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryJobs<{ ok: boolean }>(
    `SELECT to_regprocedure('jobs.enqueue_feed_author_follow(uuid,uuid,text[])') IS NOT NULL
        AND to_regprocedure('network.feed_author_profile(uuid,text,text,text,text)') IS NOT NULL
        -- 070 : le repository lit le propriétaire du dernier post par network.last_post_owner.
        AND to_regprocedure('network.last_post_owner(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const [alice, carol, dave, paul, nina, omar, xavier, flora] = Array.from({ length: 8 }, () => randomUUID())
const people = [alice, carol, dave, paul, nina, omar, xavier, flora]
const tag = randomUUID().slice(0, 8)
const did = (name: string) => `did:plc:it-${tag}-${name}`
const X_ID = String(-(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000)) - BigInt(8))
const HOST = `fedi-${tag}.example`
// Fiches de personnes morales (consent.public_accounts) : id X, puis id.
const OMAR_X = String(BigInt(X_ID) - BigInt(1))
const ORG_X = String(BigInt(X_ID) - BigInt(2))
const [omarSheet, xavierSheet, orgSheet] = Array.from({ length: 3 }, () => randomUUID())

const identityOf = async (userId: string) =>
  (await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [userId])).rows[0]?.id as string

const bsky = (name: string) => ({ platform: 'bluesky' as const, accountId: did(name), username: null, instance: null })

async function jobItems(jobId: string) {
  return (await fx<{ node_id: string | null; network: string; target_account_id: string; target_handle: string; target_instance: string | null; status: string }>(
    `SELECT i.node_id::text AS node_id, i.network, i.target_account_id, i.target_handle, i.target_instance, i.status
     FROM jobs.follow_job_items i WHERE i.job_id = $1::uuid ORDER BY i.network`,
    [jobId]
  )).rows
}

describe.skipIf(!canRun)('auteur du feed : profil, suivi, Suivi (059)', () => {
  let paulIdentity: string
  let ninaIdentity: string
  let omarIdentity: string
  let xavierIdentity: string
  let floraIdentity: string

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
    await fx(`INSERT INTO network.nodes (twitter_id) VALUES ($1::bigint)`, [X_ID])

    // Comptes liés : le trigger de social_accounts crée l'identité et les comptes du dictionnaire.
    await fx(
      `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance) VALUES
         ($1::uuid, 'bluesky', $8, 'alice.bsky.social', ''),
         ($2::uuid, 'bluesky', $9, 'carol.bsky.social', ''),
         ($2::uuid, 'mastodon', $10, 'carol', 'https://piaille.fr'),
         ($3::uuid, 'bluesky', $11, 'paul.bsky.social', ''),
         ($3::uuid, 'mastodon', $12, 'Paul', $13),
         ($4::uuid, 'bluesky', $14, 'nina.bsky.social', ''),
         ($5::uuid, 'bluesky', $15, 'omar.bsky.social', ''),
         ($6::uuid, 'twitter', $16, 'xavier', ''),
         ($6::uuid, 'bluesky', $17, 'xavier.bsky.social', ''),
         ($7::uuid, 'bluesky', $18, 'flora.bsky.social', '')`,
      [alice, carol, paul, nina, omar, xavier, flora,
        did('alice'), did('carol'), `it-${tag}-carol`, did('paul'), `it-${tag}-paul`, `https://${HOST}/`,
        did('nina'), did('omar'), X_ID, did('xavier'), did('flora')]
    )

    // Consentements feed : Paul, Xavier et Flora partagent ; Omar a retiré ; Nina n'a jamais répondu.
    // Origine `sheet` (060) : depuis 064, seule la valeur effective (sheet vue) ouvre la carte.
    await fx(
      `INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin) VALUES
         ($1::uuid, 'feed', true, true, 'sheet'), ($2::uuid, 'feed', true, true, 'sheet'), ($3::uuid, 'feed', true, true, 'sheet'),
         ($4::uuid, 'feed', false, true, 'sheet')`,
      [paul, xavier, flora, omar]
    )

    // Archive X d'Alice : Xavier. Sync Bluesky d'Alice : Flora la suit.
    await fx(`INSERT INTO network.sources_targets (source_id, node_id) VALUES ($1::uuid, $2::bigint)`, [alice, X_ID])
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, 'flora.bsky.social')`, [did('flora')])
    await fx(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did) VALUES ($1::uuid, $2)`, [alice, did('flora')])

    await fx(
      `INSERT INTO consent.public_accounts (id, twitter_id, twitter_username, name, bluesky_id) VALUES
         ($1::uuid, $4::bigint, 'it_omar', 'Omar', $7), ($2::uuid, $5::bigint, 'it_xavier', 'Xavier', $8),
         ($3::uuid, $6::bigint, 'it_org', 'Organisation de test', $9)`,
      [omarSheet, xavierSheet, orgSheet, OMAR_X, X_ID, ORG_X, did('omar'), did('xavier'), did('org')]
    )

    paulIdentity = await identityOf(paul)
    ninaIdentity = await identityOf(nina)
    omarIdentity = await identityOf(omar)
    xavierIdentity = await identityOf(xavier)
    floraIdentity = await identityOf(flora)
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM consent.public_accounts WHERE id = ANY($1::uuid[])`, [[omarSheet, xavierSheet, orgSheet]]],
      [`DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.identity_follows WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followers_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = $1`, [did('flora')]],
      [`DELETE FROM network.nodes WHERE twitter_id = $1::bigint`, [X_ID]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('les identités du jeu de données existent (trigger de social_accounts)', () => {
    for (const id of [paulIdentity, ninaIdentity, omarIdentity, xavierIdentity, floraIdentity]) expect(id).toBeTruthy()
  })

  it('profil par DID : ses comptes Bluesky et Mastodon, aucune relation, deux cibles suivables', async () => {
    const profile = await pgFeedAuthorRepository.getProfile(carol, bsky('paul'))
    expect(profile).toMatchObject({ person_key: `i:${paulIdentity}`, identity_id: paulIdentity, relation: null, is_self: false })
    expect(profile!.accounts.map(a => a.network)).toEqual(['bluesky', 'mastodon'])
    expect(profile!.follow).toEqual({
      identityId: paulIdentity,
      nodeId: null,
      targets: [
        { network: 'bluesky', accountId: did('paul'), handle: 'paul.bsky.social', instance: null, status: 'available' },
        { network: 'mastodon', accountId: `it-${tag}-paul`, handle: 'Paul', instance: HOST, status: 'available' },
      ],
    })
  })

  it('profil par pseudo + instance Mastodon (casse et écriture de l’instance indifférentes) : la même identité', async () => {
    for (const username of ['Paul', 'paul', '@Paul']) {
      const profile = await pgFeedAuthorRepository.getProfile(alice, { platform: 'mastodon', accountId: null, username, instance: HOST.toUpperCase() })
      expect(profile?.identity_id).toBe(paulIdentity)
    }
  })

  it('le compte X d’un auteur n’est pas montré ; l’id X sert quand il est dans mon archive', async () => {
    const mine = await pgFeedAuthorRepository.getProfile(alice, bsky('xavier'))
    expect(mine!.accounts.map(a => a.network)).toEqual(['bluesky'])
    expect(mine!.follow.nodeId).toBe(X_ID)
    expect(mine!.relation).toBe('following')

    const other = await pgFeedAuthorRepository.getProfile(carol, bsky('xavier'))
    expect(other!.follow.nodeId).toBeNull()
    expect(other!.relation).toBeNull()
  })

  it('il me suit : follows_you', async () => {
    const profile = await pgFeedAuthorRepository.getProfile(alice, bsky('flora'))
    expect(profile).toMatchObject({ relation: 'follows_you', is_self: false })
  })

  it('pas de profil : jamais répondu, consentement retiré, compte inconnu', async () => {
    expect(await pgFeedAuthorRepository.getProfile(alice, bsky('nina'))).toBeNull()
    expect(await pgFeedAuthorRepository.getProfile(alice, bsky('omar'))).toBeNull()
    expect(await pgFeedAuthorRepository.getProfile(alice, bsky('personne'))).toBeNull()
    expect(await pgFeedAuthorRepository.getProfile(alice, { platform: 'mastodon', accountId: null, username: 'paul', instance: 'autre.example' })).toBeNull()
  })

  it('moi-même : is_self, aucune cible', async () => {
    const profile = await pgFeedAuthorRepository.getProfile(paul, bsky('paul'))
    expect(profile).toMatchObject({ is_self: true })
    expect(profile!.follow.targets).toEqual([])
  })

  it('la personne derrière une identité : seulement si elle partage ses posts', async () => {
    expect(await pgFeedAuthorRepository.getConsentingOwner(paulIdentity)).toBe(paul)
    expect(await pgFeedAuthorRepository.getConsentingOwner(ninaIdentity)).toBeNull()
    expect(await pgFeedAuthorRepository.getConsentingOwner(omarIdentity)).toBeNull()
    expect(await pgFeedAuthorRepository.getConsentingOwner(randomUUID())).toBeNull()
  })

  it('fiche de personne morale (28/12) : rendue pour qui n’est pas inscrit, jamais pour un membre qui a refusé', async () => {
    expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`x:${ORG_X}`)).toBe(orgSheet)
    // Omar a refusé le partage. Son X n'est pas lié : la fiche le retrouve par son Bluesky.
    expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`x:${OMAR_X}`)).toBeNull()
    expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`i:${omarIdentity}`)).toBeNull()
    // Retirée du feed (141).
    await fx(`UPDATE consent.public_accounts SET feed_optout_at = now() WHERE id = $1::uuid`, [orgSheet])
    expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`x:${ORG_X}`)).toBeNull()
    await fx(`UPDATE consent.public_accounts SET feed_optout_at = NULL WHERE id = $1::uuid`, [orgSheet])
  })

  it('fiche de personne morale (28/12) : jamais pour une personne dont un compte est modéré', async () => {
    await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = now() WHERE identity_id = $1::uuid AND platform = 'bluesky'`, [xavierIdentity])
    try {
      expect(await pgFeedAuthorRepository.getConsentingOwner(xavierIdentity)).toBeNull()
      expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`i:${xavierIdentity}`)).toBeNull()
      expect(await pgFeedAuthorRepository.getUnregisteredPublicAccount(`x:${X_ID}`)).toBeNull()
    } finally {
      await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = NULL WHERE identity_id = $1::uuid`, [xavierIdentity])
    }
  })

  it('suivre : rien pour un non-consentant, soi-même, une identité inconnue, ou sans réseau lié', async () => {
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, ninaIdentity, null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, omarIdentity, null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(paul, paulIdentity, null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, randomUUID(), null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(dave, paulIdentity, null)).toBeNull()
    const jobs = await fx(`SELECT 1 FROM jobs.follow_jobs WHERE user_id = ANY($1::uuid[])`, [people])
    expect(jobs.rowCount).toBe(0)
  })

  let aliceJob: string

  it('suivre avec Bluesky seul : une ligne Bluesky SANS id X, job lancé par `feed`', async () => {
    aliceJob = (await pgFollowJobsRepository.enqueueFeedAuthor(alice, paulIdentity, null))!
    expect(aliceJob).toBeTruthy()
    expect(await jobItems(aliceJob)).toEqual([
      { node_id: null, network: 'bluesky', target_account_id: did('paul'), target_handle: 'paul.bsky.social', target_instance: null, status: 'pending' },
    ])
    const job = await fx<{ triggered_by: string }>(`SELECT triggered_by FROM jobs.follow_jobs WHERE id = $1::uuid`, [aliceJob])
    expect(job.rows[0].triggered_by).toBe('feed')
    expect((await pgFollowJobsRepository.getStatus(alice, aliceJob))?.triggered_by).toBe('feed')
  })

  it('un auteur de mon archive X s’ajoute au MÊME job, avec son id X ; redemander ne double rien', async () => {
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, xavierIdentity, null)).toBe(aliceJob)
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, paulIdentity, null)).toBe(aliceJob)
    const items = await jobItems(aliceJob)
    expect(items).toHaveLength(2)
    expect(items.map(i => i.node_id).sort()).toEqual([X_ID, null].sort())
  })

  it('suivre avec les deux réseaux liés : une ligne par réseau ; un réseau choisi : lui seul', async () => {
    const one = (await pgFollowJobsRepository.enqueueFeedAuthor(carol, paulIdentity, ['mastodon']))!
    expect((await jobItems(one)).map(i => i.network)).toEqual(['mastodon'])
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(carol, paulIdentity, null)).toBe(one)
    expect(await jobItems(one)).toEqual([
      { node_id: null, network: 'bluesky', target_account_id: did('paul'), target_handle: 'paul.bsky.social', target_instance: null, status: 'pending' },
      { node_id: null, network: 'mastodon', target_account_id: `it-${tag}-paul`, target_handle: 'Paul', target_instance: HOST, status: 'pending' },
    ])
  })

  it('entrée refusée par la base : 22023', async () => {
    await expect(pgFollowJobsRepository.enqueueFeedAuthor(alice, paulIdentity, ['twitter' as any])).rejects.toMatchObject({ code: '22023' })
  })

  it('une fois suivi (ce que le worker écrit) : statut followed, relation following, plus rien à suivre, et l’auteur est dans Suivi', async () => {
    await fx(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at) VALUES ($1::uuid, $2::uuid, 'bluesky', 'followed', now())`,
      [alice, paulIdentity]
    )
    await fx(`UPDATE jobs.follow_jobs SET status = 'success' WHERE id = $1::uuid`, [aliceJob])

    const profile = await pgFeedAuthorRepository.getProfile(alice, bsky('paul'))
    expect(profile!.relation).toBe('following')
    expect(profile!.follow.targets.find(t => t.network === 'bluesky')?.status).toBe('followed')
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, paulIdentity, ['bluesky'])).toBeNull()

    const following = await pgMyNetworkRepository.getPage(alice, 'following', null, null, 50)
    const row = following.find(r => r.person_key === `i:${paulIdentity}`)
    expect(row).toMatchObject({ segment: 'gps', seg_key: paulIdentity, relation: 'following' })
    expect(row!.accounts.find(a => a.network === 'bluesky')?.followedViaGps).toBe(true)
    // Une seule ligne par personne ; la suite du segment après elle est vide.
    expect(following.filter(r => r.identity_id === paulIdentity)).toHaveLength(1)
    expect(await pgMyNetworkRepository.getPage(alice, 'following', 'gps', paulIdentity, 50)).toEqual([])
    // Pas dans Lien mutuel (Paul ne suit pas Alice), pas dans Vous suit.
    expect((await pgMyNetworkRepository.getPage(alice, 'mutual', null, null, 50)).some(r => r.identity_id === paulIdentity)).toBe(false)
  })

  it('dès qu’un sync voit le suivi, la personne quitte le segment gps (une seule ligne)', async () => {
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, 'paul.bsky.social') ON CONFLICT DO NOTHING`, [did('paul')])
    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [alice, did('paul')])
    try {
      const rows = (await pgMyNetworkRepository.getPage(alice, 'following', null, null, 50)).filter(r => r.identity_id === paulIdentity)
      expect(rows).toHaveLength(1)
      expect(rows[0].segment).toBe('bsky')
    } finally {
      await fx(`DELETE FROM network.bluesky_followings_edges WHERE user_id = $1::uuid AND following_did = $2`, [alice, did('paul')])
      await fx(`DELETE FROM network.bluesky_unique_nodes WHERE did = $1`, [did('paul')])
    }
  })

  it('curseur du segment gps illisible : 22023', async () => {
    await expect(pgMyNetworkRepository.getPage(alice, 'following', 'gps', 'pas-un-uuid', 50)).rejects.toMatchObject({ code: '22023' })
  })
})
