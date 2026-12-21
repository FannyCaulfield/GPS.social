import logger from '../log_utils'
import { pgNewsletterListingRepository } from '../repositories/consent/pg-newsletter-listing-repository'
import { pgPythonTasksRepository } from '../repositories/jobs/pg-python-tasks-repository'
import { notifyFeedConsentChange } from './feed-consent-notifier'

export type ConsentProcessingPayload = {
  user_id: string
  consent_type: 'bluesky_dm' | 'mastodon_dm' | 'email_newsletter' | 'oep_newsletter' | 'research_participation' | 'feed'
  consent_value: boolean
  old_consent_value?: boolean | null
  handle?: string | null
  metadata: {
    userAgent?: string | null
    ip?: string | null
    trigger_operation: 'INSERT' | 'UPDATE'
    timestamp: string
  }
}

export async function processConsentChange(payload: ConsentProcessingPayload): Promise<void> {
  const { user_id, consent_type, consent_value, handle } = payload

  // Ni le pseudo ni l'adresse IP dans le journal : le type et la valeur suffisent.
  logger.logInfo('ConsentProcessing', 'Processing consent change', `${consent_type}=${consent_value}`, user_id, {
    consent_type,
    consent_value,
  })

  switch (consent_type) {
    case 'bluesky_dm':
    case 'mastodon_dm':
      await handlePlatformDMConsent(user_id, consent_type, consent_value, handle)
      break

    case 'email_newsletter':
      await handleEmailNewsletterConsent(user_id, consent_value)
      break

    case 'feed':
      // Vers le service feed (POST /ingest/consent). Ne lève jamais : un service injoignable ne
      // fait pas échouer le traitement, le consentement est déjà enregistré.
      await notifyFeedConsentChange(user_id, consent_value)
      break

    default:
      logger.logInfo('ConsentProcessing', 'Ignoring unsupported consent type', consent_type, user_id)
  }

  logger.logInfo('ConsentProcessing', 'Consent change processed successfully', consent_type, user_id)
}

/**
 * Accompagnement personnalisé (`bluesky_dm`, `mastodon_dm`) :
 * - oui avec le pseudo du réseau (lu par le déclencheur 057) → un `test-dm` `pending`, que le worker
 *   envoie (message d'accueil) ; plus de tâche `waiting` sans pseudo, qui restait bloquée : sans
 *   pseudo, rien n'est créé (la route refuse déjà un oui sans compte du réseau) ;
 * - non (interrupteur ou réponse STOP au bot) → les messages en attente de ce réseau supprimés.
 * La liste Redis `consent_tasks:<jour>` n'est plus écrite : personne ne la lisait.
 */
async function handlePlatformDMConsent(
  userId: string,
  consentType: 'bluesky_dm' | 'mastodon_dm',
  consentValue: boolean,
  handle: string | null | undefined
) {
  const platform = consentType === 'bluesky_dm' ? 'bluesky' : 'mastodon'

  if (consentValue) {
    if (!handle) {
      logger.logWarning('ConsentProcessing', 'DM consent without a linked account handle: no task created', platform, userId)
      return
    }
    await createTestDMTask(userId, platform, handle)
    return
  }

  await pgPythonTasksRepository.deleteDmTasks(userId, platform, ['pending', 'waiting'])
  logger.logInfo('ConsentProcessing', 'Deleted pending/waiting DM tasks', platform, userId)
}

async function handleEmailNewsletterConsent(userId: string, consentValue: boolean) {
  if (consentValue) {
    await pgNewsletterListingRepository.insertNewsletterListing(userId)
    logger.logInfo('ConsentProcessing', 'Added user to newsletter listing', 'email_newsletter=true', userId)
    return
  }

  await pgNewsletterListingRepository.deleteNewsletterListing(userId)
  logger.logInfo('ConsentProcessing', 'Removed user from newsletter listing', 'email_newsletter=false', userId)
}

async function createTestDMTask(
  userId: string,
  platform: 'bluesky' | 'mastodon',
  handle: string
) {
  const exists = await pgPythonTasksRepository.pendingTaskExists(userId, platform, 'test-dm')
  if (exists) {
    logger.logInfo('ConsentProcessing', 'Pending test-dm task already exists', platform, userId)
    return
  }

  // La vérification ci-dessus ne suffit pas quand deux écouteurs traitent la même notification en
  // même temps : l'index unique de 202 tranche, l'insertion perdante ne crée rien.
  const taskId = await pgPythonTasksRepository.createPendingTask(userId, platform, 'test-dm', { handle })
  if (!taskId) {
    logger.logInfo('ConsentProcessing', 'test-dm task already queued (unique index)', platform, userId)
    return
  }
  logger.logInfo('ConsentProcessing', 'Created pending test-dm task', platform, userId)
}
