import { transactionNetwork } from '@/lib/database'
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { ApiError } from '@/lib/api-errors'
import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive'
import { clearMemberPlaceCaches } from '@/lib/services/memberPlaceCache'

/**
 * Supprimer son archive X ou LinkedIn, sur demande (Fanny, 08/12/2026 ; Réglages › Mes archives).
 * État : docs/etat/ETAT_reglages.md.
 *
 * Tout se fait dans network.archive_delete (migration 184, SECURITY DEFINER, une transaction) :
 * - refus (`busy`) si un import de cette archive attend ou tourne, ou — pour X — si un suivi de la
 *   personne attend ou tourne (il peut lire l'archive) ; un suivi EN PAUSE lancé par la reconnexion
 *   automatique est arrêté (comme quand on la désactive), un suivi lancé depuis Relations continue ;
 * - X : network.sources de la personne (cascade : sources_targets, sources_followers,
 *   public.share_events), sa partition sf_big_* vidée retirée, l'historique de ses imports X ;
 * - LinkedIn : network.linkedin_connections_edges de la personne, l'historique de ses imports LinkedIn ;
 * - une ligne `archive_delete` au journal de « Votre historique » (si quelque chose a été effacé).
 * Restent : les suivis faits (network.identity_follows, et les suivis d'avant le v3 de
 * network.legacy_follows, 183), les retraits (network.identity_unfollows), `has_onboarded` (jamais
 * remis à faux : la personne ne retombe pas dans l'onboarding).
 *
 * Les caches rangés par empreinte de jobs (relations, résultats, relations en commun, communautés
 * des abonnés) changent d'eux-mêmes : l'empreinte compte les imports, qui viennent d'être effacés.
 * On vide ici ceux qui n'en ont pas.
 */

/** Plafond de la suppression ; au-delà, 503 ERR_SRV_UNAVAILABLE et rien n'est effacé. */
export const ARCHIVE_DELETE_TIMEOUT_MS = 60_000

export type ArchiveDeleteResult = { deleted: boolean; cancelledFollowJob: boolean }

type ArchiveDeleteRow = { status?: string; deleted?: boolean; cancelled_follow_job?: boolean }

export async function deleteArchive(userId: string, network: ArchiveNetwork): Promise<ArchiveDeleteResult> {
  let row: ArchiveDeleteRow | null
  try {
    row = await transactionNetwork(async (client) => {
      // Une très grosse archive X (partition sf_big_*, des centaines de milliers de lignes) : plafonnée.
      await client.query(`SET LOCAL statement_timeout = ${ARCHIVE_DELETE_TIMEOUT_MS}`)
      const result = await client.query<{ result: ArchiveDeleteRow | null }>(
        'SELECT network.archive_delete($1::uuid, $2::text) AS result',
        [userId, network],
      )
      return result.rows[0]?.result ?? null
    })
  } catch (error) {
    // Délai dépassé : rien n'a été effacé (une transaction), on peut réessayer.
    if ((error as { code?: unknown } | null)?.code === '57014') {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Archive deletion took too long')
    }
    throw error
  }
  if (row?.status === 'busy') {
    throw new ApiError(409, 'ERR_UPLOAD_ARCHIVE_BUSY', 'An import or a follow job is using the archive')
  }
  if (row?.status !== 'ok') {
    throw new Error(`archive_delete: unexpected status ${String(row?.status)}`)
  }

  const done: ArchiveDeleteResult = { deleted: row.deleted === true, cancelledFollowJob: row.cancelled_follow_job === true }
  logger.logInfo('API', 'DELETE /api/archive', 'Archive deleted', userId, { network, ...done })

  if (done.deleted) await clearArchiveCaches(userId)
  return done
}

/**
 * Les caches de la personne qui ne suivent pas l'empreinte de ses jobs, et ma place (185 : les clés
 * suivent l'empreinte, mais une archive sans import gardé ne la changerait pas). Jamais bloquant.
 */
export async function clearArchiveCaches(userId: string): Promise<void> {
  await clearMemberPlaceCaches(userId, 'archive_delete')
  try {
    await Promise.all([
      redis.del(`user:stats:${userId}`),
      redis.del(`search:ranking:relevant:${userId}`),
      redis.deleteByPattern(`community:cards:${userId}:*`),
    ])
  } catch (error) {
    logger.logWarning('API', 'DELETE /api/archive', 'Archive caches not cleared (non-critical)', userId, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
