import logger from '../log_utils'
import { pgCertifierRepository } from '../repositories/network/pg-certifier-repository'
import {
  DEFAULT_CERTIFIER_FILTER,
  certifierChoiceToStore,
  certifierFilterFrom,
  certifierShown,
  type CertifierFilter,
  type MemberProofsRow,
  type PublicAccountProofsRow,
} from '../v3/memberBadge'

/**
 * Les certificateurs (Fanny, 17/12 et 21/12 ; `docs/etat/ETAT_identite.md` §1 ; migration 200) : le choix de
 * chaque membre, et les certifications collectées des émetteurs que Bluesky ne reconnaît pas. Jamais
 * bloquant pour l'affichage : sans 200, ou sur une erreur, le défaut et le badge d'avant.
 */

/** Une lectrice sans compte (`/discover`) : le défaut, sans lecture. */
const ANONYMOUS = new Set(['anonymous', 'system', ''])

/** Le choix des certificateurs de cette lectrice ; le défaut sans compte, sans 200 ou en échec. */
export async function certifierFilterOf(viewerId: string, caller: string): Promise<CertifierFilter> {
  if (ANONYMOUS.has(viewerId)) return DEFAULT_CERTIFIER_FILTER
  try {
    return certifierFilterFrom(await pgCertifierRepository.findChoices(viewerId))
  } catch (error) {
    logger.logWarning('Service', caller, 'Certifier choices unavailable, default served', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return DEFAULT_CERTIFIER_FILTER
  }
}

/** Les certifications collectées de ces membres, en forme de preuves ; aucune sans 200 ou en échec. */
export async function collectedMemberProofs(viewerId: string, userIds: readonly string[], caller: string): Promise<MemberProofsRow[]> {
  if (userIds.length === 0) return []
  try {
    return await pgCertifierRepository.findMemberCollected(userIds)
  } catch (error) {
    logger.logWarning('Service', caller, 'Collected certifications unavailable, served without', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

/** Les certifications collectées de ces personnes morales ; aucune sans 200 ou en échec. */
export async function collectedPublicAccountProofs(
  viewerId: string,
  query: { ids?: readonly string[]; twitterIds?: readonly string[]; twitterUsernames?: readonly string[] },
  caller: string,
): Promise<PublicAccountProofsRow[]> {
  try {
    return await pgCertifierRepository.findPublicAccountCollected(query)
  } catch (error) {
    logger.logWarning('Service', caller, 'Collected certifications of public accounts unavailable, served without', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

/** Un certificateur tel que les Réglages le montrent (le DID d'un émetteur public, pas d'un membre). */
export type CertifierItem = {
  did: string
  name: string | null
  handle: string | null
  /** Reconnu par Bluesky : coché par défaut. */
  trusted: boolean
  /** Le nombre de nos comptes (membres, personnes morales) qu'il certifie. */
  accounts: number
  checked: boolean
}

/** Tous les certificateurs connus, cochés selon le choix de cette lectrice. Lève sans 200. */
export async function certifiersFor(viewerId: string): Promise<CertifierItem[]> {
  const [rows, choices] = await Promise.all([pgCertifierRepository.listCertifiers(), pgCertifierRepository.findChoices(viewerId)])
  const filter = certifierFilterFrom(choices)
  return rows.map(row => ({
    did: row.issuer_did,
    name: row.display_name,
    handle: row.handle,
    trusted: row.trusted,
    accounts: row.certified_accounts,
    checked: certifierShown(row.issuer_did, row.trusted, filter),
  }))
}

/**
 * Coche ou décoche un certificateur pour cette lectrice : la ligne s'efface quand le choix revient au défaut.
 * Rend false pour un certificateur inconnu. Lève sans 200.
 */
export async function setCertifierChoice(viewerId: string, issuerDid: string, checked: boolean): Promise<boolean> {
  const certifier = await pgCertifierRepository.findCertifier(issuerDid)
  if (!certifier) return false
  await pgCertifierRepository.saveChoice(viewerId, issuerDid, certifierChoiceToStore(certifier.trusted, checked))
  return true
}
