import { queryNextAuth } from '@/lib/database'
import logger from '@/lib/log_utils'
import { AccountService } from '@/lib/services/accountService'
import type { ProviderAccountSyncProvider } from '@/lib/services/providerAccountSyncService'

type ProviderAccountSyncJob = {
  id: string
  user_id: string
  provider: ProviderAccountSyncProvider
  account_id: string
  attempt_count: number | string
  max_attempts: number | string
  status: string
}

function parseJob(row: ProviderAccountSyncJob): ProviderAccountSyncJob {
  return {
    ...row,
    attempt_count: Number(row.attempt_count),
    max_attempts: Number(row.max_attempts),
  }
}

async function getProviderAccountSyncJobById(jobId: number): Promise<ProviderAccountSyncJob | null> {
  const result = await queryNextAuth<ProviderAccountSyncJob>(
    `SELECT id, user_id, provider, account_id, attempt_count, max_attempts, status
     FROM jobs.provider_account_sync_jobs
     WHERE id = $1
     LIMIT 1`,
    [jobId]
  )

  return result.rows[0] ? parseJob(result.rows[0]) : null
}

async function claimProviderAccountSyncJob(jobId: number): Promise<ProviderAccountSyncJob | null> {
  const result = await queryNextAuth<ProviderAccountSyncJob>(
    `UPDATE jobs.provider_account_sync_jobs
     SET status = 'running',
         started_at = COALESCE(started_at, NOW()),
         updated_at = NOW(),
         attempt_count = attempt_count + 1
     WHERE id = $1
       AND status IN ('pending', 'retrying')
       AND (next_retry_at IS NULL OR next_retry_at <= NOW())
     RETURNING id, user_id, provider, account_id, attempt_count, max_attempts, status`,
    [jobId]
  )

  return result.rows[0] ? parseJob(result.rows[0]) : null
}

async function claimNextProviderAccountSyncJob(): Promise<ProviderAccountSyncJob | null> {
  const result = await queryNextAuth<ProviderAccountSyncJob>(
    `WITH next_job AS (
       SELECT id
       FROM jobs.provider_account_sync_jobs
       WHERE status IN ('pending', 'retrying')
         AND (next_retry_at IS NULL OR next_retry_at <= NOW())
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE jobs.provider_account_sync_jobs job
     SET status = 'running',
         started_at = COALESCE(job.started_at, NOW()),
         updated_at = NOW(),
         attempt_count = job.attempt_count + 1
     FROM next_job
     WHERE job.id = next_job.id
     RETURNING job.id, job.user_id, job.provider, job.account_id, job.attempt_count, job.max_attempts, job.status`
  )

  return result.rows[0] ? parseJob(result.rows[0]) : null
}

async function markProviderAccountSyncJobSuccess(jobId: number, payload: Record<string, unknown>): Promise<void> {
  await queryNextAuth(
    `UPDATE jobs.provider_account_sync_jobs
     SET status = 'success',
         payload = COALESCE(payload, '{}'::jsonb) || $2::jsonb,
         finished_at = NOW(),
         updated_at = NOW(),
         last_error = NULL,
         next_retry_at = NULL
     WHERE id = $1`,
    [jobId, JSON.stringify(payload)]
  )
}

async function markProviderAccountSyncJobNeedsReauth(jobId: number, errorMessage: string): Promise<void> {
  await queryNextAuth(
    `UPDATE jobs.provider_account_sync_jobs
     SET status = 'needs_reauth',
         finished_at = NOW(),
         updated_at = NOW(),
         last_error = $2,
         next_retry_at = NULL
     WHERE id = $1`,
    [jobId, errorMessage]
  )
}

async function markProviderAccountSyncJobFailed(jobId: number, errorMessage: string): Promise<void> {
  await queryNextAuth(
    `UPDATE jobs.provider_account_sync_jobs
     SET status = 'failed',
         finished_at = NOW(),
         updated_at = NOW(),
         last_error = $2,
         next_retry_at = NULL
     WHERE id = $1`,
    [jobId, errorMessage]
  )
}

async function processClaimedProviderAccountSyncJob(job: ProviderAccountSyncJob): Promise<'success' | 'needs_reauth' | 'failed'> {
  const accountService = new AccountService()

  try {
    let result: { success: boolean; error?: string; requiresReauth?: boolean }

    if (job.provider === 'bluesky') {
      result = await accountService.verifyAndRefreshBlueskyToken(job.user_id)
    } else {
      result = {
        success: false,
        error: `Provider ${job.provider} refresh is not implemented`,
        requiresReauth: true,
      }
    }

    if (result.success) {
      await markProviderAccountSyncJobSuccess(Number(job.id), {
        provider: job.provider,
        account_id: job.account_id,
        processed_via: 'provider_account_sync_job_consumer',
      })
      return 'success'
    }

    if (result.requiresReauth) {
      await markProviderAccountSyncJobNeedsReauth(Number(job.id), result.error ?? 'Reauthentication required')
      return 'needs_reauth'
    }

    await markProviderAccountSyncJobFailed(Number(job.id), result.error ?? 'Provider account sync failed')
    return 'failed'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logError('Presence', 'processClaimedProviderAccountSyncJob', 'Unexpected provider account sync job failure', job.user_id, {
      jobId: Number(job.id),
      provider: job.provider,
      error,
    })
    await markProviderAccountSyncJobFailed(Number(job.id), message)
    return 'failed'
  }
}

export async function consumeProviderAccountSyncJob(jobId: number): Promise<'success' | 'needs_reauth' | 'failed' | 'skipped'> {
  const claimedJob = await claimProviderAccountSyncJob(jobId)
  if (!claimedJob) {
    return 'skipped'
  }

  return processClaimedProviderAccountSyncJob(claimedJob)
}

export async function consumeNextProviderAccountSyncJob(): Promise<'success' | 'needs_reauth' | 'failed' | 'empty'> {
  const claimedJob = await claimNextProviderAccountSyncJob()
  if (!claimedJob) {
    return 'empty'
  }

  return processClaimedProviderAccountSyncJob(claimedJob)
}

export async function getProviderAccountSyncJob(jobId: number): Promise<ProviderAccountSyncJob | null> {
  return getProviderAccountSyncJobById(jobId)
}
