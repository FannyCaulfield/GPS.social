import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'crypto'
import { queryNextAuth } from '@/lib/database'
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository'
import { enqueueProviderAccountSyncJobsForUser } from '@/lib/services/providerAccountSyncService'
import {
  consumeProviderAccountSyncJob,
  getProviderAccountSyncJob,
} from '@/lib/services/providerAccountSyncJobConsumer'
import { mockBlueskyAccount } from '../fixtures/account-fixtures'

const redisStore = new Map<string, string>()
const mockDpopFetch = vi.fn()
const mockRestore = vi.fn()

vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: vi.fn(async () => ({
    restore: mockRestore,
  })),
}))

const fakeRedisClient = {
  get: vi.fn(async (key: string) => redisStore.get(key) ?? null),
  set: vi.fn(async (key: string, value: string) => {
    redisStore.set(key, value)
    return 'OK'
  }),
  on: vi.fn(),
}

type CreatedEntities = {
  userId: string
  provider: string
  providerAccountId: string
  jobIds: string[]
}

type InsertedAccountRow = {
  id: string
  user_id: string
  provider: string
  provider_account_id: string
}

const createdEntities: CreatedEntities[] = []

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
     RETURNING id, user_id, provider, provider_account_id`,
    [
      userId,
      baseAccount.type,
      'bluesky',
      providerAccountId,
      'db_access_token_latest',
      'db_refresh_token_latest',
      baseAccount.expires_at ?? null,
      'DPOP',
      'atproto transition:generic',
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
    name: 'Provider Sync Worker Test User',
    email: `provider-sync-worker-${randomUUID()}@example.com`,
    has_onboarded: false,
    hqx_newsletter: false,
    oep_accepted: false,
    research_accepted: false,
    have_seen_newsletter: false,
    have_seen_v2: false,
    automatic_reconnect: true,
  }
}

beforeEach(() => {
  redisStore.clear()
  vi.clearAllMocks()
  mockDpopFetch.mockResolvedValue({
    ok: true,
  })
  mockRestore.mockResolvedValue({
    dpopFetch: mockDpopFetch,
  })
  globalThis.__rateLimitRedisClient = fakeRedisClient as any
})

afterEach(async () => {
  redisStore.clear()
  globalThis.__rateLimitRedisClient = undefined

  while (createdEntities.length > 0) {
    const entity = createdEntities.pop()
    if (!entity) {
      continue
    }

    if (entity.jobIds.length > 0) {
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

describe('providerAccountSyncJobConsumer integration', () => {
  it('claims and consumes a Bluesky provider account sync job, then synchronizes the OAuth session tokens', async () => {
    const user = await pgUserRepository.createUser(buildUser())
    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    const account = await insertStaleBlueskyAccount(user.id, providerAccountId)

    redisStore.set(`bsky:session:${providerAccountId}`, JSON.stringify({
      tokenSet: {
        access_token: 'redis_old_access_token',
        refresh_token: 'redis_old_refresh_token',
        scope: 'atproto transition:generic',
      },
    }))

    createdEntities.push({
      userId: user.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const enqueuedJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(enqueuedJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(enqueuedJobs[0].id)

    const consumeResult = await consumeProviderAccountSyncJob(Number(enqueuedJobs[0].id))
    expect(consumeResult).toBe('success')
    expect(fakeRedisClient.get).toHaveBeenCalledWith(`bsky:session:${providerAccountId}`)
    expect(fakeRedisClient.set).not.toHaveBeenCalled()

    const job = await getProviderAccountSyncJob(Number(enqueuedJobs[0].id))
    expect(job?.status).toBe('success')

    const payloadResult = await queryNextAuth<{ payload: Record<string, unknown> | null }>(
      `SELECT payload
       FROM jobs.provider_account_sync_jobs
       WHERE id = $1::bigint`,
      [Number(enqueuedJobs[0].id)]
    )

    expect(payloadResult.rows[0]?.payload).toMatchObject({
      provider: 'bluesky',
      account_id: account.id,
      processed_via: 'provider_account_sync_job_consumer',
    })

    const syncedSessionRaw = redisStore.get(`bsky:session:${providerAccountId}`)
    expect(syncedSessionRaw).toBeTruthy()

    const syncedSession = JSON.parse(syncedSessionRaw as string)
    expect(syncedSession.tokenSet.access_token).toBe('redis_old_access_token')
    expect(syncedSession.tokenSet.refresh_token).toBe('redis_old_refresh_token')
    expect(syncedSession.tokenSet.scope).toBe('atproto transition:generic')
  })

  it('marks a Bluesky provider account sync job as needs_reauth when the Redis OAuth session is missing', async () => {
    const user = await pgUserRepository.createUser(buildUser())
    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    await insertStaleBlueskyAccount(user.id, providerAccountId)

    createdEntities.push({
      userId: user.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const enqueuedJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(enqueuedJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(enqueuedJobs[0].id)

    const consumeResult = await consumeProviderAccountSyncJob(Number(enqueuedJobs[0].id))

    expect(consumeResult).toBe('needs_reauth')
    expect(fakeRedisClient.get).toHaveBeenCalledWith(`bsky:session:${providerAccountId}`)
    expect(mockDpopFetch).not.toHaveBeenCalled()

    const result = await queryNextAuth<{ status: string; last_error: string | null }>(
      `SELECT status, last_error
       FROM jobs.provider_account_sync_jobs
       WHERE id = $1::bigint`,
      [Number(enqueuedJobs[0].id)]
    )

    expect(result.rows[0]).toMatchObject({
      status: 'needs_reauth',
      last_error: 'Missing OAuth session in Redis',
    })
  })

  it('marks a Bluesky provider account sync job as needs_reauth when the OAuth scope is invalid', async () => {
    const user = await pgUserRepository.createUser(buildUser())
    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    await insertStaleBlueskyAccount(user.id, providerAccountId)

    redisStore.set(`bsky:session:${providerAccountId}`, JSON.stringify({
      tokenSet: {
        access_token: 'redis_access_token',
        refresh_token: 'redis_refresh_token',
        scope: 'openid profile',
      },
    }))

    createdEntities.push({
      userId: user.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const enqueuedJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(enqueuedJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(enqueuedJobs[0].id)

    const consumeResult = await consumeProviderAccountSyncJob(Number(enqueuedJobs[0].id))

    expect(consumeResult).toBe('needs_reauth')
    expect(mockDpopFetch).not.toHaveBeenCalled()

    const result = await queryNextAuth<{ status: string; last_error: string | null }>(
      `SELECT status, last_error
       FROM jobs.provider_account_sync_jobs
       WHERE id = $1::bigint`,
      [Number(enqueuedJobs[0].id)]
    )

    expect(result.rows[0]).toMatchObject({
      status: 'needs_reauth',
      last_error: 'Invalid token scope',
    })
  })

  it('marks a Bluesky provider account sync job as needs_reauth when dpopFetch reports an invalid token', async () => {
    const user = await pgUserRepository.createUser(buildUser())
    const providerAccountId = `did:plc:${randomUUID().replace(/-/g, '')}`
    await insertStaleBlueskyAccount(user.id, providerAccountId)

    redisStore.set(`bsky:session:${providerAccountId}`, JSON.stringify({
      tokenSet: {
        access_token: 'redis_access_token',
        refresh_token: 'redis_refresh_token',
        scope: 'atproto transition:generic',
      },
    }))

    mockDpopFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: vi.fn(async () => 'token has expired or been revoked'),
    })

    createdEntities.push({
      userId: user.id,
      provider: 'bluesky',
      providerAccountId,
      jobIds: [],
    })

    const enqueuedJobs = await enqueueProviderAccountSyncJobsForUser(user.id, 'bluesky')
    expect(enqueuedJobs).toHaveLength(1)
    createdEntities[0].jobIds.push(enqueuedJobs[0].id)

    const consumeResult = await consumeProviderAccountSyncJob(Number(enqueuedJobs[0].id))

    expect(consumeResult).toBe('needs_reauth')
    expect(mockDpopFetch).toHaveBeenCalledWith('https://bsky.social/xrpc/com.atproto.server.getSession')

    const result = await queryNextAuth<{ status: string; last_error: string | null }>(
      `SELECT status, last_error
       FROM jobs.provider_account_sync_jobs
       WHERE id = $1::bigint`,
      [Number(enqueuedJobs[0].id)]
    )

    expect(result.rows[0]?.status).toBe('needs_reauth')
    expect(result.rows[0]?.last_error).toContain('token has expired or been revoked')
  })
})
