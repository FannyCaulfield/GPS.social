import logger from '../log_utils'
import { pgConsentRepository } from '../repositories/consent/pg-consent-repository'
import type { FollowJobView } from '../types/followJob'
import type { UnfollowJobView } from '../types/unfollowJob'
import { followJobService } from './followJobService'
import { latestImportStatus } from './importStatusService'
import { networkSyncStatusService, type NetworkSyncJobView } from './networkSyncStatusService'
import { unfollowJobService } from './unfollowJobService'

/** Les types d'archive suivis par l'app (X, LinkedIn) : ceux de `useArchiveImportProgress`. */
export const APP_ARCHIVE_JOB_TYPES = ['large_file_import', 'linkedin_archive_import'] as const
export type AppArchiveJobType = (typeof APP_ARCHIVE_JOB_TYPES)[number]

/** Le dernier import d'une archive, dans la forme de `GET /api/import-status` (`job`). */
export type AppArchiveJob = NonNullable<Awaited<ReturnType<typeof latestImportStatus>>>

/**
 * L'état de la personne que le shell de l'app relisait à chaque arrivée par des appels à part
 * (lot 3 de la charge, piste 9, 16/12/2026) : les syncs, les archives X et LinkedIn, le dernier
 * suivi, le dernier retrait, la sheet du partage des posts. Lu une fois par le layout de `/app`
 * et passé aux écrans (`AppStatusProvider`) ; les écrans ne relisent les routes que tant qu'un
 * job tourne. Chaque partie vaut `undefined` si sa lecture a échoué : l'écran la lit alors
 * lui-même, comme avant. Les dates sont des chaînes (passage du serveur au client).
 */
export type AppStatusSnapshot = {
  syncJobs?: NetworkSyncJobView[]
  archiveJobs?: Record<AppArchiveJobType, AppArchiveJob | null>
  followJob?: FollowJobView | null
  unfollowJob?: UnfollowJobView | null
  feedConsent?: { seenAt: string | null }
}

const ROUTE = 'app layout status'

async function part<T>(name: string, userId: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    // Aller-retour JSON : la forme que rendrait la route (dates en chaînes, pas d'undefined).
    return JSON.parse(JSON.stringify(await read())) as T
  } catch (error) {
    logger.logWarning('Service', 'appStatusService.snapshot', `Status part unreadable: ${name}`, userId, {
      error: error instanceof Error ? error.message : String(error),
    })
    return undefined
  }
}

export const appStatusService = {
  /** `hasOnboarded` : le layout n'est servi qu'à un membre passé par l'onboarding (vrai). */
  async snapshot(userId: string, hasOnboarded: boolean): Promise<AppStatusSnapshot> {
    const [syncJobs, archiveJobs, followJob, unfollowJob, feedConsent] = await Promise.all([
      part('sync', userId, async () => (await networkSyncStatusService.getStatus(userId, { hasOnboarded })).jobs),
      part('archives', userId, async () => {
        const [twitter, linkedin] = await Promise.all(
          APP_ARCHIVE_JOB_TYPES.map((jobType) => latestImportStatus(userId, { jobType }, ROUTE)),
        )
        return { large_file_import: twitter, linkedin_archive_import: linkedin }
      }),
      part('follow', userId, () => followJobService.getStatus(userId, null)),
      part('unfollow', userId, () => unfollowJobService.getStatus(userId, null)),
      part('feedConsent', userId, async () => ({ seenAt: (await pgConsentRepository.getFeedConsentState(userId)).seenAt })),
    ])
    return { syncJobs, archiveJobs, followJob, unfollowJob, feedConsent }
  },
}
