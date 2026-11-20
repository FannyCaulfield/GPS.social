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
  payload: Record<string, unknown> | null = null
): Promise<string> {
  const res = await queryJobs<{ id: string }>(
    `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by, payload, created_at)
     VALUES ($1::uuid, $2, 'full_sync', $3, $4, 'integration_test', $5::jsonb, $6::timestamptz)
     RETURNING id`,
    [userId, provider, `it:${userId}:${provider}:${randomUUID()}`, status, payload ? JSON.stringify(payload) : null, createdAt]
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
