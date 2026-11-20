import logger from '../log_utils'
import { pgMemberYoutubeRepository } from '../repositories/network/pg-member-youtube-repository'
import type { MyNetworkAccount } from '../types/myNetwork'
import { memberYoutubeAccountsByIdentity } from '../v3/memberYoutube'

const NONE: ReadonlyMap<string, MyNetworkAccount> = new Map()

/**
 * La chaîne YouTube des membres parmi ces identités, en UN appel — pour des lignes déjà servies :
 * cartes de la recherche, lignes de Relations, carte d'un auteur du feed. Seulement une chaîne qui
 * a des vidéos. Jamais bloquant : sur une erreur, les lignes partent sans elle.
 */
export async function memberYoutubeAccountsOf(
  userId: string,
  identityIds: readonly (string | null | undefined)[],
  caller: string,
): Promise<ReadonlyMap<string, MyNetworkAccount>> {
  const ids = [...new Set(identityIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) return NONE
  try {
    return memberYoutubeAccountsByIdentity(await pgMemberYoutubeRepository.findByIdentities(ids))
  } catch (error) {
    logger.logWarning('Service', caller, 'Member YouTube channels unavailable, served without them', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}
