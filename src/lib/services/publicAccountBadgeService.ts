import logger from '../log_utils'
import { pgPublicAccountProofsRepository } from '../repositories/network/pg-public-account-proofs-repository'
import { NO_PUBLIC_ACCOUNT_BADGES, publicAccountBadges, type PublicAccountBadges } from '../v3/memberBadge'
import { certifierFilterOf, collectedPublicAccountProofs } from './certifierService'

/**
 * Les badges « Certifié » / « Vérifié » de ces personnes morales (08/12 ; `docs/etat/ETAT_identite.md`).
 * Jamais bloquant : sans 179, ou sur une erreur, aucun badge — l'écran part comme avant. Vu par la
 * lectrice (200, 21/12) : ses certificateurs, et les certifications collectées en plus des preuves.
 */
export async function publicAccountBadgesOf(
  viewerId: string,
  query: { ids?: readonly string[]; twitterIds?: readonly string[]; twitterUsernames?: readonly string[] },
  caller: string,
): Promise<PublicAccountBadges> {
  if (!query.ids?.length && !query.twitterIds?.length && !query.twitterUsernames?.length) return NO_PUBLIC_ACCOUNT_BADGES
  try {
    const [proofs, collected, filter] = await Promise.all([
      pgPublicAccountProofsRepository.find(query),
      collectedPublicAccountProofs(viewerId, query, caller),
      certifierFilterOf(viewerId, caller),
    ])
    return publicAccountBadges([...proofs, ...collected], filter)
  } catch (error) {
    logger.logWarning('Service', caller, 'Public account badges unavailable, served without', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NO_PUBLIC_ACCOUNT_BADGES
  }
}
