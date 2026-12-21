import { queryJobs } from '../../database'
import logger from '../../log_utils'

export type PythonTaskRow = {
  id: string
  user_id: string
  task_type: string
  platform: 'bluesky' | 'mastodon'
  payload: any
  created_at: string
  updated_at: string
  status: 'pending' | 'waiting' | 'processing' | 'completed' | 'failed'
}

function normalizePayload(payload: any): any {
  if (!payload) return null
  if (typeof payload === 'string') {
    try { return JSON.parse(payload) } catch { return null }
  }
  return payload
}

export const pgPythonTasksRepository = {
  async getRecentlyActivatedPendingTasks(
    userId: string,
    platform: 'bluesky' | 'mastodon',
    sinceIso: string,
    taskType: string
  ): Promise<PythonTaskRow[]> {
    try {
      const res = await queryJobs<PythonTaskRow>(
        `SELECT id, user_id, task_type, platform, payload, created_at, updated_at, status
         FROM jobs.python_tasks
         WHERE user_id = $1
           AND platform = $2
           AND status = 'pending'
           AND task_type = $3
           AND updated_at >= $4
         ORDER BY updated_at DESC`,
        [userId, platform, taskType, sinceIso]
      )
      return res.rows.map((r: PythonTaskRow) => ({ ...r, payload: normalizePayload((r as any).payload) }))
    } catch (error) {
      logger.logError('Repository', 'pgPythonTasksRepository.getRecentlyActivatedPendingTasks', 'Error fetching tasks', userId, { platform, taskType, sinceIso, error })
      throw error
    }
  },

  async getTasksForDayStatuses(
    statuses: Array<'pending' | 'waiting' | 'processing' | 'completed' | 'failed'>,
    dayIsoYYYYMMDD: string
  ): Promise<PythonTaskRow[]> {
    const start = `${dayIsoYYYYMMDD}T00:00:00Z`
    const startDate = new Date(`${dayIsoYYYYMMDD}T00:00:00Z`)
    const nextDay = new Date(startDate.getTime() + 24 * 60 * 60 * 1000)
    const end = `${nextDay.toISOString().split('T')[0]}T00:00:00Z`

    try {
      const res = await queryJobs<PythonTaskRow>(
        `SELECT id, user_id, task_type, platform, payload, created_at, updated_at, status
         FROM jobs.python_tasks
         WHERE status = ANY($1)
           AND created_at >= $2
           AND created_at < $3`,
        [statuses, start, end]
      )
      return res.rows.map((r: PythonTaskRow) => ({ ...r, payload: normalizePayload((r as any).payload) }))
    } catch (error) {
      logger.logError('Repository', 'pgPythonTasksRepository.getTasksForDayStatuses', 'Error fetching daily tasks', undefined, { statuses, dayIsoYYYYMMDD, error })
      throw error
    }
  },

  async pendingTaskExists(
    userId: string,
    platform: 'bluesky' | 'mastodon',
    taskType: string
  ): Promise<boolean> {
    try {
      const res = await queryJobs<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM jobs.python_tasks 
           WHERE user_id = $1 AND platform = $2 AND task_type = $3 AND status = 'pending'
         ) as exists`,
        [userId, platform, taskType]
      )
      return !!res.rows[0]?.exists
    } catch (error) {
      logger.logError('Repository', 'pgPythonTasksRepository.pendingTaskExists', 'Error checking pending task', userId, { platform, taskType, error })
      throw error
    }
  },

  async createPendingTask(
    userId: string,
    platform: 'bluesky' | 'mastodon',
    taskType: string,
    payload: any
  ): Promise<string | null> {
    try {
      // ON CONFLICT DO NOTHING : un `test-dm` déjà en attente ou en cours pour ce membre sur ce
      // réseau (index unique de la migration 202) n'en crée pas un second. Rend null dans ce cas.
      // Le 15/12, la prod est passée à douze processus de l'app, chacun avec son écouteur : la
      // vérification « déjà en attente ? » faite en même temps par les douze laissait passer douze
      // tâches, donc douze messages d'accueil.
      const res = await queryJobs<{ id: string }>(
        `INSERT INTO jobs.python_tasks (user_id, status, task_type, platform, payload)
         VALUES ($1, 'pending', $2, $3, $4::jsonb)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [userId, taskType, platform, JSON.stringify(payload)]
      )
      return res.rows[0]?.id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgPythonTasksRepository.createPendingTask', 'Error creating pending task', userId, { platform, taskType, error })
      throw error
    }
  },

  /**
   * Les messages du bot d'un membre sur un réseau (`test-dm`, `send-reco-newsletter`), au retrait de
   * l'interrupteur ou d'un STOP. Jamais les autres types de la file : une `automatic-reconnect` en
   * attente n'a rien à voir avec l'Accompagnement personnalisé.
   */
  async deleteDmTasks(
    userId: string,
    platform: 'bluesky' | 'mastodon',
    statuses: Array<'pending' | 'waiting' | 'processing' | 'completed' | 'failed'>
  ): Promise<void> {
    try {
      await queryJobs(
        `DELETE FROM jobs.python_tasks
         WHERE user_id = $1 AND platform = $2 AND status = ANY($3)
           AND task_type IN ('test-dm', 'send-reco-newsletter')`,
        [userId, platform, statuses]
      )
    } catch (error) {
      logger.logError('Repository', 'pgPythonTasksRepository.deleteDmTasks', 'Error deleting tasks', userId, { platform, statuses, error })
      throw error
    }
  },
}
