import { queryNextAuth } from '@/lib/database'
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { queueActivitySyncs } from '@/lib/services/networkSyncActivityService'

export type ProviderAccountSyncProvider = 'bluesky'

const SUPPORTED_PROVIDERS: ProviderAccountSyncProvider[] = ['bluesky']
/**
 * La présence d'un membre (`"next-auth".users.last_seen_at`) s'écrit une fois par jour au plus
 * (décision du 14/12/2026). Avant : toutes les 10 s, depuis chaque appel d'API, et les 6 à 10
 * appels parallèles d'un écran faisaient la queue sur la même ligne en tenant des connexions du
 * pool nextAuth (relevé en test de charge). Le verrou Redis évite même la requête ; sans Redis, la
 * condition de l'UPDATE garde la même limite.
 */
const PRESENCE_TOUCH_INTERVAL_SECONDS = 24 * 60 * 60
const PRESENCE_REFRESH_WINDOW_MINUTES = 120
/** La recherche de comptes à rafraîchir : une fois par fenêtre de rafraîchissement et par membre. */
const PROVIDER_ACCOUNT_SYNC_CHECK_INTERVAL_SECONDS = PRESENCE_REFRESH_WINDOW_MINUTES * 60
const PROVIDER_ACCOUNT_SYNC_QUEUE_NAME = process.env.WORKER_RUNTIME_PROVIDER_ACCOUNT_SYNC_QUEUE || 'provider_account_sync:pending'
const PROVIDER_ACCOUNT_SYNC_REDIS_DEDUPE_TTL_SECONDS = 60

type EligibleAccountRow = {
  id: string
  user_id: string
  provider: ProviderAccountSyncProvider
  access_token: string | null
  refresh_token: string | null
  expires_at: number | string | null
  updated_at: Date | string | null
}

type ProviderAccountSyncJobRow = {
  id: string
  provider: ProviderAccountSyncProvider
  account_id: string
}

async function pushProviderAccountSyncJobToRedis(jobId: string, userId: string): Promise<void> {
  const redisDedupeKey = `worker_runtime:provider_account_sync:queued:${jobId}`
  const alreadyQueued = await redis.get(redisDedupeKey)

  if (alreadyQueued) {
    logger.logInfo('Presence', 'pushProviderAccountSyncJobToRedis', 'Skipped provider account sync Redis enqueue because job was recently queued', userId, {
      jobId: Number(jobId),
      queueName: PROVIDER_ACCOUNT_SYNC_QUEUE_NAME,
      redisDedupeKey,
    })
    return
  }

  const payload = JSON.stringify({ job_id: Number(jobId) })
  const enqueuedCount = await redis.lpush(PROVIDER_ACCOUNT_SYNC_QUEUE_NAME, payload)

  if (enqueuedCount <= 0) {
    logger.logWarning('Presence', 'pushProviderAccountSyncJobToRedis', 'Failed to enqueue provider account sync job in Redis', userId, {
      jobId: Number(jobId),
      queueName: PROVIDER_ACCOUNT_SYNC_QUEUE_NAME,
      payload,
    })
    return
  }

  await redis.setex(redisDedupeKey, PROVIDER_ACCOUNT_SYNC_REDIS_DEDUPE_TTL_SECONDS, '1')

  logger.logInfo('Presence', 'pushProviderAccountSyncJobToRedis', 'Enqueued provider account sync job in Redis', userId, {
    jobId: Number(jobId),
    queueName: PROVIDER_ACCOUNT_SYNC_QUEUE_NAME,
    redisDedupeKey,
    queueLength: enqueuedCount,
  })
}

export async function enqueueProviderAccountSyncJobsForUser(
  userId: string,
  provider?: ProviderAccountSyncProvider
): Promise<ProviderAccountSyncJobRow[]> {
  const providers = provider ? [provider] : SUPPORTED_PROVIDERS

  try {
    const eligibleAccountsResult = await queryNextAuth<EligibleAccountRow>(
      `SELECT a.id, a.user_id, a.provider, a.access_token, a.refresh_token, a.expires_at, a.updated_at
       FROM "next-auth".accounts a
       INNER JOIN "next-auth".users u ON u.id = a.user_id
       WHERE a.user_id = $1::uuid
         AND a.provider = ANY($2::text[])
         AND a.refresh_token IS NOT NULL
         AND (
           a.access_token IS NULL
           OR u.last_seen_at IS NULL
           OR u.last_seen_at <= NOW() - ($3::text || ' minutes')::interval
         )`,
      [userId, providers, String(PRESENCE_REFRESH_WINDOW_MINUTES)]
    )

    logger.logInfo('Presence', 'enqueueProviderAccountSyncJobsForUser', 'Evaluated provider account sync job eligibility', userId, {
      provider: provider ?? null,
      requestedProviders: providers,
      refreshWindowMinutes: PRESENCE_REFRESH_WINDOW_MINUTES,
      eligibleCount: eligibleAccountsResult.rows.length,
      eligibleAccounts: eligibleAccountsResult.rows.map(account => ({
        id: account.id,
        provider: account.provider,
        hasAccessToken: Boolean(account.access_token),
        hasRefreshToken: Boolean(account.refresh_token),
        expiresAt: account.expires_at,
        updatedAt: account.updated_at,
      })),
    })

    if (eligibleAccountsResult.rows.length === 0) {
      return []
    }

    const createdJobs: ProviderAccountSyncJobRow[] = []

    for (const account of eligibleAccountsResult.rows) {
      const dedupeKey = `presence_refresh:${account.user_id}:${account.provider}:${account.id}`
      const insertResult = await queryNextAuth<{ id: string }>(
        `INSERT INTO jobs.provider_account_sync_jobs (
           user_id,
           provider,
           account_id,
           dedupe_key,
           status,
           triggered_by
         )
         VALUES ($1::uuid, $2::text, $3::uuid, $4::text, 'pending', 'user_presence')
         ON CONFLICT (dedupe_key)
         WHERE status IN ('pending', 'running', 'retrying')
         DO NOTHING
         RETURNING id`,
        [account.user_id, account.provider, account.id, dedupeKey]
      )

      if (!insertResult.rows[0]) {
        continue
      }

      const jobId = insertResult.rows[0].id

      await pushProviderAccountSyncJobToRedis(jobId, account.user_id)

      createdJobs.push({
        id: jobId,
        provider: account.provider,
        account_id: account.id,
      })
    }

    if (createdJobs.length > 0) {
      logger.logInfo('Presence', 'enqueueProviderAccountSyncJobsForUser', 'Queued provider account sync jobs after user presence', userId, {
        provider: provider ?? null,
        queuedCount: createdJobs.length,
        jobIds: createdJobs.map(job => Number(job.id)),
      })
    }

    return createdJobs
  } catch (error) {
    logger.logError('Presence', 'enqueueProviderAccountSyncJobsForUser', 'Failed to enqueue provider account sync jobs', userId, {
      provider: provider ?? null,
      error,
    })
    throw error
  }
}

export async function touchUserPresence(
  userId: string,
  provider?: ProviderAccountSyncProvider
): Promise<{ touched: boolean; queuedJobs: ProviderAccountSyncJobRow[] }> {
  const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository')

  // Relire son réseau Bluesky et Mastodon s'il est dû : son propre verrou, jamais attendu, ne lève jamais.
  void queueActivitySyncs(userId)

  // Un seul appel par fenêtre fait le travail ; les appels parallèles d'un même écran s'arrêtent
  // ici. Redis injoignable (null) : on passe, la base garde ses propres conditions.
  const syncCheck = await redis.setNxEx(`presence:sync_check:${userId}`, '1', PROVIDER_ACCOUNT_SYNC_CHECK_INTERVAL_SECONDS)
  const queuedJobs = syncCheck === false ? [] : await enqueueProviderAccountSyncJobsForUser(userId, provider)

  const touchGate = await redis.setNxEx(`presence:touch:${userId}`, '1', PRESENCE_TOUCH_INTERVAL_SECONDS)
  const touched = touchGate === false
    ? false
    : await pgUserRepository.touchLastSeen(userId, PRESENCE_TOUCH_INTERVAL_SECONDS / 60)

  if (touched || queuedJobs.length > 0) {
    logger.logInfo('Presence', 'touchUserPresence', 'User presence processed', userId, {
      provider: provider ?? null,
      touched,
      queuedJobCount: queuedJobs.length,
      queuedJobIds: queuedJobs.map(job => Number(job.id)),
      queuedProviders: queuedJobs.map(job => job.provider),
    })
  }

  return { touched, queuedJobs }
}
