import logger from '../log_utils'
import { redis } from '../redis'
import { pgImportJobsRepository } from '../repositories/jobs/pg-import-jobs-repository'
import type { ImportJobRow } from '../repositories/jobs/pg-import-jobs-repository'

/**
 * La mise en forme d'un import d'archive pour l'écran d'attente, partagée par
 * `GET /api/import-status/[jobId]` et `GET /api/import-status`.
 *
 * Deux sources, deux formes — c'est le contrat en prod de `[jobId]`, à ne pas lisser ici :
 * l'entrée Redis `job:{id}` (écrite par le worker, avec les phases) sort sous `id`, la ligne
 * `jobs.import_jobs` sort sous `jobId`.
 */

/**
 * `error_log` est le journal brut du worker : ni traduisible, ni présentable, parfois bavard.
 * Il reste dans les journaux serveur ; l'écran ne reçoit qu'un code quand le job a échoué.
 */
export function importJobFailureFields(
  job: { status?: string; error_log?: string | null },
  userId: string,
  jobId: string | undefined,
  routeLabel: string,
): { error: string | null; code?: 'ERR_JOB_FAILED' } {
  if (job.status !== 'failed') return { error: null }
  logger.logWarning('API', routeLabel, 'Import job failed', userId, {
    jobId,
    errorLog: job.error_log ?? null,
  })
  return { error: 'Import job failed', code: 'ERR_JOB_FAILED' }
}

/** L'entrée Redis `job:{jobId}`, ou null si elle n'existe pas. Lève si Redis ou le JSON lâche. */
export async function readCachedImportJob(jobId: string | undefined): Promise<any | null> {
  const cachedJob = await redis.get(`job:${jobId}`)
  return cachedJob ? JSON.parse(cachedJob) : null
}

export function shapeCachedImportJob(job: any, userId: string, jobId: string | undefined, routeLabel: string) {
  const stats = job.stats || {
    total: job.total_items || 0,
    progress: 0,
    followers: { total: 0, processed: 0 },
    following: { total: 0, processed: 0 },
    processed: 0
  }

  const normalizedStats = (() => {
    const s: any = stats
    const isFlat = typeof s?.followers === 'number' || typeof s?.following === 'number'
    if (!isFlat) return s
    return {
      total: typeof s.total === 'number' ? s.total : job.total_items || 0,
      progress: typeof s.progress === 'number' ? s.progress : 0,
      processed: typeof s.processed === 'number' ? s.processed : (typeof s.followers === 'number' && typeof s.following === 'number' ? s.followers + s.following : 0),
      followers: {
        processed: typeof s.followers === 'number' ? s.followers : 0,
        total: typeof s.followers_total === 'number' ? s.followers_total : 0
      },
      following: {
        processed: typeof s.following === 'number' ? s.following : 0,
        total: typeof s.following_total === 'number' ? s.following_total : 0
      }
    }
  })()

  // Optional Redis-only meta fields for richer frontend UX
  const phase = (job.phase as ('pending'|'nodes'|'edges'|'completed'|'failed'|undefined)) ?? 'pending'
  const phase_progress = typeof job.phase_progress === 'number' ? job.phase_progress : undefined
  const nodes_total = typeof job.nodes_total === 'number' ? job.nodes_total : undefined
  const nodes_processed = typeof job.nodes_processed === 'number' ? job.nodes_processed : undefined
  const edges_total = typeof job.edges_total === 'number' ? job.edges_total : undefined
  const edges_processed = typeof job.edges_processed === 'number' ? job.edges_processed : undefined

  return {
    id: job.id,
    status: job.status,
    progress: normalizedStats.processed,
    totalItems: job.total_items || stats.total,
    stats: normalizedStats,
    ...importJobFailureFields(job, userId, jobId, routeLabel),
    phase,
    phase_progress,
    nodes_total,
    nodes_processed,
    edges_total,
    edges_processed,
  }
}

export function shapeDbImportJob(job: any, userId: string, jobId: string | undefined, routeLabel: string) {
  const stats = job.stats || {
    followers: 0,
    following: 0,
    total: job.total_items || 0,
    processed: 0
  }

  return {
    jobId: job.id,
    status: job.status,
    progress: stats.processed,
    totalItems: stats.total,
    stats,
    ...importJobFailureFields(job, userId, jobId, routeLabel),
    // Provide a default phase when coming from DB fallback
    phase: 'pending' as const,
    phase_progress: undefined
  }
}

/**
 * Le dernier import d'archive de la personne, dans la forme de `GET /api/import-status` (`job`), ou
 * null s'il n'y en a aucun. Partagé par la route et par la lecture d'état du layout de l'app
 * (`appStatusService`, lot 3 de la charge : plus de deux appels à l'arrivée sur `/app`).
 * Redis d'abord (l'avancement du worker), la base ensuite ; lève si la base lâche.
 */
export async function latestImportStatus(
  userId: string,
  options: { since?: string; jobType?: ImportJobRow['job_type'] },
  routeLabel: string,
) {
  const row = await pgImportJobsRepository.getLatestJobForUser(userId, options.since, options.jobType)
  if (!row) return null

  let cached: any | null = null
  try {
    cached = await readCachedImportJob(row.id)
  } catch (redisError) {
    logger.logWarning('API', routeLabel, 'Redis unavailable, fallback to DB', userId, {
      jobId: row.id,
      error: redisError instanceof Error ? redisError.message : 'Unknown Redis error',
    })
  }

  // La ligne vient d'être lue pour cette personne : une entrée Redis qui en nomme une autre
  // est incohérente, on s'en tient à la base.
  if (cached && cached.user_id !== userId) {
    logger.logWarning('API', routeLabel, 'Cached job owner mismatch, fallback to DB', userId, { jobId: row.id })
    cached = null
  }

  // L'entrée Redis du worker ne porte un statut qu'en fin de job, et un échec constaté hors
  // du worker (tentatives épuisées) n'existe qu'en base : la ligne comble ces deux trous.
  const body = cached
    ? shapeCachedImportJob(
        { ...cached, status: cached.status ?? row.status, error_log: cached.error_log ?? row.error_log },
        userId, row.id, routeLabel,
      )
    : shapeDbImportJob(row, userId, row.id, routeLabel)

  // jobType : X (large_file_import) ou LinkedIn (linkedin_archive_import) — l'écran d'import du
  // parcours v3 nomme la ligne d'après lui ; createdAt : ordre des lignes.
  return { ...body, jobId: row.id, jobType: row.job_type, createdAt: row.created_at }
}
