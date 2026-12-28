import logger from '../log_utils'
import { redis } from '../redis'
import { pgNetworkSyncJobsRepository, type NetworkSyncProvider } from '../repositories/jobs/pg-network-sync-jobs-repository'

/**
 * La synchro d'activité (28/12/2026) : relire le réseau Bluesky et Mastodon d'un membre dès
 * qu'il est actif, au plus toutes les `NETWORK_SYNC_ACTIVITY_HOURS` heures. Avant, seule une connexion
 * le relisait, et une session dure 30 jours. État : `docs/etat/ETAT_synchro_reseau.md`.
 *
 * Silencieuse : ni barre, ni bandeau, ni message d'échec ; ce qu'elle a trouvé se dit au bandeau de la
 * connexion suivante (`network.get_sync_changes`, migration 211).
 */

/** La base n'est interrogée qu'une fois par quart d'heure et par membre ; c'est elle qui décide. */
const CHECK_INTERVAL_SECONDS = 15 * 60

/** Le réglage, en heures. Absent, vide ou invalide : null, la synchro d'activité est éteinte. */
export function activitySyncHours(raw: string | undefined = process.env.NETWORK_SYNC_ACTIVITY_HOURS): number | null {
  const value = raw?.trim()
  if (!value) return null
  const hours = Number(value)
  return Number.isFinite(hours) && hours > 0 ? hours : null
}

/** Crée les synchros dues de ce membre, et rend leurs réseaux. Ne lève jamais : un échec se journalise. */
export async function queueActivitySyncs(userId: string): Promise<NetworkSyncProvider[]> {
  const hours = activitySyncHours()
  if (hours === null) return []
  try {
    // Redis injoignable (null) : on passe, les conditions de l'INSERT suffisent.
    const gate = await redis.setNxEx(`presence:network_sync:${userId}`, '1', CHECK_INTERVAL_SECONDS)
    if (gate === false) return []
    const providers = await pgNetworkSyncJobsRepository.enqueueDueActivitySyncs(userId, hours)
    if (providers.length > 0) {
      logger.logInfo('Service', 'networkSyncActivityService.queueActivitySyncs', 'Activity network sync queued', userId, { providers, hours })
    }
    return providers
  } catch (error) {
    logger.logError('Service', 'networkSyncActivityService.queueActivitySyncs',
      error instanceof Error ? error.message : String(error), userId, { hours })
    return []
  }
}
