import logger from '../log_utils'
import { UserService } from '../services/userServices'
import { FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS, feedConsentDefaultSince, isNewMember } from './feedConsentPolicy'

/**
 * F13, règle 3 — à la création d'un compte, semer la ligne `feed` d'origine `default` d'un NOUVEAU
 * membre (`users.created_at` postérieur à la variable FEED_CONSENT_DEFAULT_SINCE), à la valeur
 * FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS. Par `UserService.updateConsent` : même transaction, même
 * trigger 057 (la ligne est notifiée ; le service l'ignore pour un membre qu'il ne connaît pas),
 * même audit trail. Depuis le partage par défaut (10/11/2026), la ligne ne change plus la
 * valeur effective (sans ligne, c'est oui aussi) : gardée, elle date l'inscription et dit à la
 * sheet d'information qu'il s'agit d'un nouveau membre (texte `titleNew`). Sans ip ni user
 * agent (pas de requête HTTP à ce moment : voulu), et SANS poser `have_seen_newsletter` (sinon la
 * modale newsletter de l'ancien front ne s'afficherait plus).
 *
 * Ne lève jamais : un échec est journalisé, le compte est créé quand même (la personne verra le
 * texte de la sheet d'information destiné aux anciens membres ; elle partage par défaut de même). Appelé par `createUser` de l'adapter, après l'INSERT,
 * sur les deux chemins de création — jamais sur le rattachement d'un Bluesky à une session ouverte.
 */
export async function seedFeedConsentForNewMember(
  user: { id: string; created_at?: Date | string | null },
  since: string | null = feedConsentDefaultSince(),
  userService: Pick<UserService, 'updateConsent'> = new UserService()
): Promise<boolean> {
  if (!isNewMember(user.created_at, since)) return false
  try {
    await userService.updateConsent(user.id, 'feed', FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS, undefined, {
      origin: 'default',
      markNewsletterSeen: false,
    })
    logger.logInfo('FeedConsent', 'seedFeedConsentForNewMember', `feed default line seeded (value=${FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS})`, user.id)
    return true
  } catch (error) {
    logger.logError(
      'FeedConsent',
      'seedFeedConsentForNewMember',
      `Failed to seed the default feed consent line (account created anyway): ${error instanceof Error ? error.message : String(error)}`,
      user.id
    )
    return false
  }
}
