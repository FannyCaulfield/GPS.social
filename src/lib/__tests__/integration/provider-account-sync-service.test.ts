import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { queryNextAuth } from '@/lib/database'
import { redis } from '@/lib/redis'
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository'
import { enqueueProviderAccountSyncJobsForUser, touchUserPresence } from '@/lib/services/providerAccountSyncService'
import { mockBlueskyAccount } from '../fixtures/account-fixtures'

type CreatedEntities = {
  userId: string
  accountId: string
  provider: string
  providerAccountId: string
  jobIds: string[]
}

const createdEntities: CreatedEntities[] = []
const PROVIDER_ACCOUNT_SYNC_QUEUE_NAME = process.env.WORKER_RUNTIME_PROVIDER_ACCOUNT_SYNC_QUEUE || 'provider_account_sync:pending'

type EligibilityRow = {
  id: string
  user_id: string
  provider: string
  refresh_token: string | null
  updated_at: Date | string | null
  automatic_reconnect: boolean | null
}

type InsertedAccountRow = {
  id: string
  user_id: string
  provider: string
  provider_account_id: string
  refresh_token: string | null
  updated_at: Date | string | null
}

async function insertStaleBlueskyAccount(userId: string, providerAccountId: string) {
  const baseAccount = mockBlueskyAccount(userId)

  const result = await queryNextAuth<InsertedAccountRow>(
    `INSERT INTO "next-auth".accounts (
       user_id,
       type,
       provider,
       provider_account_id,
       access_token,
       refresh_token,
       expires_at,
       token_type,
       scope,
       id_token,
       session_state,
       updated_at
     )
     VALUES (
       $1::uuid,
       $2,
       $3,
       $4,
       $5,
       $6,
       $7,
       $8,
       $9,
       $10,
       $11,
       NOW() - INTERVAL '13 hours'
     )
     RETURNING id, user_id, provider, provider_account_id, refresh_token, updated_at`,
    [
      userId,
      baseAccount.type,
      'bluesky',
      providerAccountId,
      'plain_bluesky_access_token',
      'plain_bluesky_refresh_token',
      baseAccount.expires_at ?? null,
      baseAccount.token_type ?? null,
      baseAccount.scope ?? null,
      baseAccount.id_token ?? null,
      baseAccount.session_state ?? null,
    ]
  )

  if (!result.rows[0]) {
    throw new Error('Failed to insert stale Bluesky account for test')
  }

  return result.rows[0]
}

function buildUser() {
  return {
    name: 'Presence Test User',
    email: `presence-${randomUUID()}@example.com`,
    has_onboarded: false,
    hqx_newsletter: false,
    oep_accepted: false,
    research_accepted: false,
    have_seen_newsletter: false,
    have_seen_v2: false,
    automatic_reconnect: true,
  }
}

afterEach(async () => {
  while (createdEntities.length > 0) {
    const entity = createdEntities.pop()
    if (!entity) {
      continue
    }

    if (entity.jobIds.length > 0) {
      for (const jobId of entity.jobIds) {
        await redis.lrem(PROVIDER_ACCOUNT_SYNC_QUEUE_NAME, 0, JSON.stringify({ job_id: Number(jobId) }))
        await redis.del(`worker_runtime:provider_account_sync:queued:${jobId}`)
      }

      await queryNextAuth(
        'DELETE FROM jobs.provider_account_sync_jobs WHERE id = ANY($1::bigint[])',
        [entity.jobIds.map(id => Number(id))]
      )
    }

    await queryNextAuth(
      'DELETE FROM "next-auth".accounts WHERE provider = $1 AND provider_account_id = $2',
      [entity.provider, entity.providerAccountId]
    )
    await queryNextAuth('DELETE FROM "next-auth".users WHERE id = $1::uuid', [entity.userId])
  }
})

describe('providerAccountSyncService integration', () => {
  it('touches user presence and enqueues one provider account sync job for an eligible account', async () => {
    const user = await pgUserRepository.createUser(buildUser())

    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    const account = await insertStaleBlueskyAccount(user.id, providerAccountId)

    createdEntities.push({
      userId: user.id,
      accountId: account.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const eligibleRows = await queryNextAuth<EligibilityRow>(
      `SELECT a.id, a.user_id, a.provider, a.refresh_token, a.updated_at, u.automatic_reconnect
       FROM "next-auth".accounts a
       INNER JOIN "next-auth".users u ON u.id = a.user_id
       WHERE a.user_id = $1::uuid
         AND a.provider = ANY($2::text[])
         AND a.refresh_token IS NOT NULL
         AND COALESCE(u.automatic_reconnect, false) = true
         AND (
           a.updated_at IS NULL
           OR a.updated_at < NOW() - ($3::text || ' hours')::interval
         )`,
      [user.id, ['bluesky'], '12']
    )

    expect(eligibleRows.rows).toHaveLength(1)
    expect(eligibleRows.rows[0].id).toBe(account.id)

    const enqueueResult = await enqueueProviderAccountSyncJobsForUser(user.id)
    expect(enqueueResult).toHaveLength(1)
    expect(enqueueResult[0].provider).toBe('bluesky')
    expect(enqueueResult[0].account_id).toBe(account.id)

    createdEntities[0].jobIds.push(enqueueResult[0].id)

    const beforeUser = await pgUserRepository.getUser(user.id)
    expect(beforeUser?.last_seen_at ?? null).toBeNull()

    const result = await touchUserPresence(user.id)

    expect(result.touched).toBe(true)
    expect(result.queuedJobs).toHaveLength(0)

    const refreshedUser = await pgUserRepository.getUser(user.id)
    expect(refreshedUser?.last_seen_at).toBeTruthy()

    const jobsResult = await queryNextAuth<{
      id: string
      user_id: string
      provider: string
      account_id: string
      dedupe_key: string
      status: string
      triggered_by: string
    }>(
      `SELECT id, user_id, provider, account_id, dedupe_key, status, triggered_by
       FROM jobs.provider_account_sync_jobs
       WHERE id = $1::bigint`,
      [Number(enqueueResult[0].id)]
    )

    expect(jobsResult.rows).toHaveLength(1)
    expect(jobsResult.rows[0].user_id).toBe(user.id)
    expect(jobsResult.rows[0].provider).toBe('bluesky')
    expect(jobsResult.rows[0].account_id).toBe(account.id)
    expect(jobsResult.rows[0].status).toBe('pending')
    expect(jobsResult.rows[0].triggered_by).toBe('user_presence')
    expect(jobsResult.rows[0].dedupe_key).toBe(`presence_refresh:${user.id}:bluesky:${account.id}`)
  })

  it('does not enqueue a duplicate job when presence is touched again inside the throttle window', async () => {
    const user = await pgUserRepository.createUser(buildUser())

    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    const account = await insertStaleBlueskyAccount(user.id, providerAccountId)

    createdEntities.push({
      userId: user.id,
      accountId: account.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const initialJobs = await enqueueProviderAccountSyncJobsForUser(user.id)
    expect(initialJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(initialJobs[0].id)

    const first = await touchUserPresence(user.id)
    expect(first.touched).toBe(true)
    expect(first.queuedJobs).toHaveLength(0)

    const second = await touchUserPresence(user.id)
    expect(second.touched).toBe(false)
    expect(second.queuedJobs).toHaveLength(0)

    const jobsResult = await queryNextAuth<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM jobs.provider_account_sync_jobs
       WHERE user_id = $1::uuid
         AND account_id = $2::uuid`,
      [user.id, account.id]
    )

    expect(Number(jobsResult.rows[0].count)).toBe(1)
  })

  it('pushes the created provider account sync job id to the Redis queue exactly once', async () => {
    const user = await pgUserRepository.createUser(buildUser())

    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    const account = await insertStaleBlueskyAccount(user.id, providerAccountId)

    createdEntities.push({
      userId: user.id,
      accountId: account.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const createdJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(createdJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(createdJobs[0].id)

    const expectedPayload = JSON.stringify({ job_id: Number(createdJobs[0].id) })
    const queuedPayloads = await redis.lrange(PROVIDER_ACCOUNT_SYNC_QUEUE_NAME, 0, -1)

    expect(queuedPayloads.filter(payload => payload === expectedPayload)).toHaveLength(1)

    const duplicateJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(duplicateJobs).toHaveLength(0)

    const queuedPayloadsAfterDuplicate = await redis.lrange(PROVIDER_ACCOUNT_SYNC_QUEUE_NAME, 0, -1)
    expect(queuedPayloadsAfterDuplicate.filter(payload => payload === expectedPayload)).toHaveLength(1)
  })
})
