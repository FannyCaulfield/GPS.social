import { queryNetwork } from '../../database'
import logger from '../../log_utils'
import type { SyncChanges } from '../../types/syncChanges'

function count(value: unknown): number {
  // bigint → string avec pg : on repasse en nombre (un compte ne dépasse pas 2^53).
  return Number(value ?? 0)
}

function countOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

export const pgSyncChangesRepository = {
  /**
   * Une ligne par réseau (Bluesky, Mastodon) des jobs reçus, s'ils sont à la personne (ni annulés
   * ni en échec ; en cours : seul `firstImport` est juste).
   * Tout le calcul est dans network.get_sync_changes (120, puis 211 : depuis la connexion d'avant, synchros
   * d'activité comprises ; SECURITY DEFINER).
   */
  async getChanges(userId: string, jobIds: readonly string[]): Promise<SyncChanges[]> {
    try {
      const res = await queryNetwork(
        `SELECT provider, first_import, followings_added, followers_added, followings_removed, followers_removed
         FROM network.get_sync_changes($1::uuid, $2::bigint[])`,
        [userId, jobIds]
      )
      return res.rows.map((row: any) => ({
        provider: row.provider,
        firstImport: row.first_import === true,
        followings: { added: count(row.followings_added), removed: countOrNull(row.followings_removed) },
        followers: { added: count(row.followers_added), removed: countOrNull(row.followers_removed) },
      }))
    } catch (error) {
      logger.logError('Repository', 'pgSyncChangesRepository.getChanges',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },
}
