import logger from '../log_utils'
import { pgMemberLinkedinRepository } from '../repositories/network/pg-member-linkedin-repository'
import type { MyNetworkAccount } from '../types/myNetwork'
import { linkedinAccountsByIdentity } from '../v3/memberLinkedin'

const NONE: ReadonlyMap<string, MyNetworkAccount> = new Map()

/**
 * Le compte LinkedIn des membres parmi ces identités, en UN appel (101) — pour des lignes déjà
 * servies : cartes de la recherche, lignes de Relations, carte d'un auteur du feed. Jamais
 * bloquant : sans 101 ou sur une erreur, les lignes partent sans LinkedIn.
 */
export async function linkedinAccountsOf(
  userId: string,
  identityIds: readonly (string | null | undefined)[],
  caller: string,
): Promise<ReadonlyMap<string, MyNetworkAccount>> {
  const ids = [...new Set(identityIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) return NONE
  try {
    return linkedinAccountsByIdentity(await pgMemberLinkedinRepository.findByIdentities(ids))
  } catch (error) {
    logger.logWarning('Service', caller, 'LinkedIn accounts unavailable, served without them', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}
