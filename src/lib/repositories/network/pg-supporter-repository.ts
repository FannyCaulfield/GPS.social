import { queryNetwork } from '../../database'
import logger from '../../log_utils'

/**
 * Le badge « Soutien » (133 ; état : `docs/etat/ETAT_don.md`) : la liste des membres qui ont donné et
 * demandé le badge, tenue à la main. L'app ne lit jamais la table : deux fonctions SECURITY
 * DEFINER répondent oui ou non.
 *
 * Sans 133 (42883, fonction absente) : faux, un avertissement — la carte s'affiche sans badge. Toute
 * autre erreur remonte : la route la rend en 500, l'écran se passe du badge.
 */
function missing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === '42883'
}

export const pgSupporterRepository = {
  /** La carte de profil d'une clé `i:<identité>` / `x:<id X>` porte-t-elle le badge ? */
  async personSupporter(key: string): Promise<boolean> {
    try {
      const res = await queryNetwork<{ supporter: boolean | null }>(`SELECT network.person_supporter($1::text) AS supporter`, [key])
      return res.rows[0]?.supporter === true
    } catch (error) {
      if (missing(error)) {
        logger.logWarning('Repository', 'pgSupporterRepository.personSupporter', 'network.person_supporter missing (133 not applied)', 'system')
        return false
      }
      logger.logError('Repository', 'pgSupporterRepository.personSupporter', error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /** Le membre lui-même est-il dans la liste ? (l'aperçu « ma carte » des Réglages) */
  async userSupporter(userId: string): Promise<boolean> {
    try {
      const res = await queryNetwork<{ supporter: boolean | null }>(`SELECT network.user_supporter($1::uuid) AS supporter`, [userId])
      return res.rows[0]?.supporter === true
    } catch (error) {
      if (missing(error)) {
        logger.logWarning('Repository', 'pgSupporterRepository.userSupporter', 'network.user_supporter missing (133 not applied)', userId)
        return false
      }
      logger.logError('Repository', 'pgSupporterRepository.userSupporter', error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },
}
