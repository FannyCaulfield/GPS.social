import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { queryJobs } from '@/lib/database'
import { pgNetworkSyncJobsRepository } from '@/lib/repositories/jobs/pg-network-sync-jobs-repository'

/**
 * Le repository derrière GET /api/network-sync/status, sur une vraie base.
 *
 * Le test qui compte est l'isolation : deux personnes ont des jobs, chacune ne voit que les
 * siens. Fixture reprise de `network-sync-jobs-notify.test.ts` : `user_id` n'a pas de clé
 * étrangère, un uuid neuf suffit.
 */

const alice = randomUUID()
const bob = randomUUID()

async function insertJob(
  userId: string,
  provider: 'bluesky' | 'mastodon',
  status: string,
  createdAt: string,
  payload: Record<string, unknown> | null = null,
  triggeredBy = 'integration_test'
): Promise<string> {
  const res = await queryJobs<{ id: string }>(
    `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by, payload, created_at)
     VALUES ($1::uuid, $2, 'full_sync', $3, $4, $7, $5::jsonb, $6::timestamptz)
     RETURNING id`,
    [userId, provider, `it:${userId}:${provider}:${randomUUID()}`, status, payload ? JSON.stringify(payload) : null, createdAt, triggeredBy]
  )
  return String(res.rows[0].id)
}

describe('pgNetworkSyncJobsRepository.getLatestJobsForUser', () => {
  let aliceLatestBluesky: string
  let aliceMastodon: string
  let bobBluesky: string

  beforeAll(async () => {
    await insertJob(alice, 'bluesky', 'failed', '2026-09-01T10:00:00Z')
    aliceLatestBluesky = await insertJob(alice, 'bluesky', 'success', '2026-09-02T10:00:00Z', { fetched_total: 7 })
    aliceMastodon = await insertJob(alice, 'mastodon', 'running', '2026-09-02T11:00:00Z')
    bobBluesky = await insertJob(bob, 'bluesky', 'needs_reauth', '2026-09-03T10:00:00Z')
  })

  afterAll(async () => {
    await queryJobs(`DELETE FROM jobs.network_sync_jobs WHERE user_id = ANY($1::uuid[])`, [[alice, bob]])
  })

  it('isolation : chacune ne voit que ses jobs', async () => {
    const aliceJobs = await pgNetworkSyncJobsRepository.getLatestJobsForUser(alice)
    const bobJobs = await pgNetworkSyncJobsRepository.getLatestJobsForUser(bob)

    expect(aliceJobs.every(job => job.user_id === alice)).toBe(true)
    expect(aliceJobs.map(job => job.id).sort()).toEqual([aliceLatestBluesky, aliceMastodon].sort())
    expect(bobJobs.map(job => job.id)).toEqual([bobBluesky])
    expect(aliceJobs.map(job => job.id)).not.toContain(bobBluesky)
  })

  it('un seul job par provider : le plus récent', async () => {
    const jobs = await pgNetworkSyncJobsRepository.getLatestJobsForUser(alice)
    const bluesky = jobs.find(job => job.provider === 'bluesky')
    expect(jobs).toHaveLength(2)
    expect(bluesky?.id).toBe(aliceLatestBluesky)
    expect(bluesky?.status).toBe('success')
    expect(bluesky?.payload).toEqual({ fetched_total: 7 })
  })

  it('filtre par provider', async () => {
    const jobs = await pgNetworkSyncJobsRepository.getLatestJobsForUser(alice, 'mastodon')
    expect(jobs.map(job => job.id)).toEqual([aliceMastodon])
    expect(typeof jobs[0].attempt_count).toBe('number')
  })

  it('personne sans job, ou provider sans job : liste vide', async () => {
    expect(await pgNetworkSyncJobsRepository.getLatestJobsForUser(randomUUID())).toEqual([])
    expect(await pgNetworkSyncJobsRepository.getLatestJobsForUser(bob, 'mastodon')).toEqual([])
  })
})

/** Synchro d'activité (28/12) : ce que la base décide. Tout part de jobs réels et d'un compte relié. */
describe('synchro d’activité', () => {
  const users: string[] = []
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

  async function member(linked: ('bluesky' | 'mastodon')[] = ['bluesky']): Promise<string> {
    const id = randomUUID()
    users.push(id)
    await queryJobs(`INSERT INTO "next-auth".users (id, name) VALUES ($1::uuid, 'activité')`, [id])
    for (const provider of linked) {
      await queryJobs(
        `INSERT INTO "next-auth".accounts (user_id, type, provider, provider_account_id) VALUES ($1::uuid, 'oauth', $2, $3)`,
        [id, provider, `it:${id}`]
      )
    }
    return id
  }
  const due = (id: string, hours = 6) => pgNetworkSyncJobsRepository.enqueueDueActivitySyncs(id, hours)

  afterAll(async () => {
    await queryJobs(`DELETE FROM jobs.network_sync_jobs WHERE user_id = ANY($1::uuid[])`, [users])
    await queryJobs(`DELETE FROM "next-auth".accounts WHERE user_id = ANY($1::uuid[])`, [users])
    await queryJobs(`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [users])
  })

  it('dernière synchro vieille de plus de 6 h : un job par réseau relié, un seul essai, jamais deux fois', async () => {
    const id = await member(['bluesky', 'mastodon'])
    await insertJob(id, 'bluesky', 'success', hoursAgo(7))
    await insertJob(id, 'mastodon', 'partial', hoursAgo(7))
    expect((await due(id)).sort()).toEqual(['bluesky', 'mastodon'])
    expect(await due(id)).toEqual([])
    const { rows } = await queryJobs(
      `SELECT max_attempts, status FROM jobs.network_sync_jobs WHERE user_id = $1::uuid AND triggered_by = 'user_activity'`, [id])
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => Number(row.max_attempts) === 1 && row.status === 'pending')).toBe(true)
  })

  it.each([
    ['moins de 6 h', [['success', 5]]],
    ['jamais importé', []],
    ['premier import raté', [['failed', 30]]],
    ['une synchro attend', [['success', 30], ['pending', 8]]],
    ['une synchro tourne', [['success', 30], ['running', 8]]],
    ['une synchro va être réessayée', [['success', 30], ['retrying', 8]]],
    ['la dernière, ratée, a moins de 6 h', [['success', 30], ['failed', 2]]],
    ['la dernière demande une reconnexion', [['success', 30], ['needs_reauth', 20]]],
  ] as [string, [string, number][]][])('%s : rien', async (_label, jobs) => {
    const id = await member()
    for (const [status, age] of jobs) await insertJob(id, 'bluesky', status, hoursAgo(age))
    expect(await due(id)).toEqual([])
  })

  it('compte délié : rien ; dernière ratée il y a plus de 6 h : retentée', async () => {
    const unlinked = await member([])
    await insertJob(unlinked, 'bluesky', 'success', hoursAgo(30))
    expect(await due(unlinked)).toEqual([])
    const failed = await member()
    await insertJob(failed, 'bluesky', 'success', hoursAgo(30))
    await insertJob(failed, 'bluesky', 'failed', hoursAgo(7), null, 'user_activity')
    expect(await due(failed)).toEqual(['bluesky'])
  })

  it.each(['pending', 'running', 'failed'])('silencieuse : une synchro d’activité %s laisse voir la précédente', async (status) => {
    const id = await member()
    const before = await insertJob(id, 'bluesky', 'success', hoursAgo(7))
    await insertJob(id, 'bluesky', status, hoursAgo(1), null, 'user_activity')
    expect((await pgNetworkSyncJobsRepository.getLatestJobsForUser(id)).map((job) => job.id)).toEqual([before])
  })

  it('un needs_reauth d’activité se voit (bandeau de reconnexion de Relations)', async () => {
    const id = await member()
    await insertJob(id, 'bluesky', 'success', hoursAgo(7))
    const reauth = await insertJob(id, 'bluesky', 'needs_reauth', hoursAgo(1), null, 'user_activity')
    expect((await pgNetworkSyncJobsRepository.getLatestJobsForUser(id)).map((job) => job.id)).toEqual([reauth])
  })
})
