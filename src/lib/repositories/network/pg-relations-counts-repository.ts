import { transactionNetwork } from '../../database'
import logger from '../../log_utils'
import type { RelationsCounts } from '../../types/stats'

/**
 * Plafond de la requête. Mesuré sur nexus le 29/09 : ≈ 30 ms pour un compte courant, 0,5 s à
 * chaud pour le pire cas (≈ 134 000 suivis X), 32 s à froid (lectures disque sur network.nodes).
 * Au-delà, la requête est annulée (57014) : pas de chiffres, on réessaie au prochain affichage —
 * le cache de la base est alors chaud.
 */
export const RELATIONS_COUNTS_TIMEOUT_MS = 10_000

export const pgRelationsCountsRepository = {
  /** network.my_relations_counts (migration 047, SECURITY DEFINER) pour l'id de la session. */
  async getCounts(userId: string): Promise<RelationsCounts> {
    try {
      return await transactionNetwork(async (client) => {
        // SET LOCAL : le plafond ne vaut que pour cette transaction, la connexion rendue au pool
        // garde le sien. Une valeur entière, pas de paramètre possible dans un SET.
        await client.query(`SET LOCAL statement_timeout = ${RELATIONS_COUNTS_TIMEOUT_MS}`)
        const res = await client.query(
          `SELECT reconnectable, reconnected FROM network.my_relations_counts($1::uuid)`,
          [userId]
        )
        const row = res.rows[0]
        // bigint → string avec pg
        return {
          reconnected: Number(row?.reconnected ?? 0),
          reconnectable: Number(row?.reconnectable ?? 0),
        }
      })
    } catch (error) {
      logger.logError('Repository', 'pgRelationsCountsRepository.getCounts',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },
}
