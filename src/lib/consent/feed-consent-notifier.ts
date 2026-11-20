import logger from '../log_utils'
import { pgSocialAccountRepository } from '../repositories/auth/pg-social-account-repository'
import { pgConsentRepository } from '../repositories/consent/pg-consent-repository'
import { effectiveFeedConsent } from './feedConsentPolicy'

/**
 * Propagation du consentement `feed` vers le service feed (contrat v1.1, §7.1) :
 * `POST ${FEED_API_URL}/ingest/consent`, `Authorization: Bearer <FEED_INGEST_SECRET>`.
 * Repris de `feature/content-algo-lab`, avec des essais répétés (décidé le 02/10).
 *
 * - Sans `FEED_API_URL` : rien (la fonctionnalité est facultative).
 * - Avec l'URL mais sans secret : refus, aucun appel — jamais de POST non authentifié.
 * - JAMAIS bloquant : un échec est journalisé et avalé. Le consentement est déjà enregistré dans
 *   consent.newsletter_consents ; le filet est la réconciliation du worker (F2).
 * - Le secret n'est jamais journalisé : seuls un statut HTTP ou le message d'une erreur le sont.
 *
 * Trois essais sur coupure réseau, délai dépassé, 5xx ou 429 ; un autre 4xx est définitif (payload
 * ou secret refusé : réessayer ne changerait rien). Ce qui reste hors d'atteinte : une notification
 * perdue avant d'arriver ici (écouteur pg-notify coupé pendant un déploiement).
 *
 * Ce qui part est la VALEUR EFFECTIVE (`effectiveFeedConsent`, la même règle que le worker) :
 * vrai sauf un « non » sur la ligne active (partage par défaut, 10/11/2026). Un `true` est
 * relu en base avant l'envoi (une écriture plus récente a pu le changer) ; un `false` part tel quel.
 * Opposition (règle 6) : la suppression du compte et la déliaison d'un compte Bluesky / Mastodon
 * appellent aussi ce notifier, avec `false` et, pour la déliaison, le seul compte délié.
 *
 * Le geste le plus récent gagne (29/10/2026) : l'envoi porte la date de la ligne `feed` active
 * (`consent_timestamp`, la même que celle du worker). Le service ne laisse pas un envoi plus ancien
 * que la date qu'il connaît changer le consentement : un bloc de réconciliation lu avant un retrait,
 * ou un `true` réessayé après un `false`, n'annule plus le retrait. Sans ligne active, ou si la
 * lecture échoue, pas de date : la valeur s'applique toujours.
 */

export type FeedConsentAccount = {
  platform: 'bluesky' | 'mastodon'
  provider_account_id: string | null
  username: string | null
  instance: string | null
}

export type FeedConsentPayload = {
  schema_version: 1
  source: 'consent'
  viewer_user_id: string
  consent_feed: boolean
  accounts: FeedConsentAccount[]
  /** Date ISO de la ligne `feed` active ; omise sans ligne. */
  consent_timestamp?: string
}

export const FEED_CONSENT_MAX_ATTEMPTS = 3
/** Attente avant le 2e puis le 3e essai. */
export const FEED_CONSENT_RETRY_DELAYS_MS = [1_000, 3_000] as const
const ATTEMPT_TIMEOUT_MS = 10_000

/**
 * `social_accounts.instance` peut porter un schéma (`https://host`) ou être un hostname nu : on
 * ramène tout au host nu en minuscules, la forme que le service attend pour `username@instance`.
 */
export function normalizeInstance(instance: string | null | undefined): string | null {
  const trimmed = (instance ?? '').trim()
  if (!trimmed) return null
  const host = trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()
  return host || null
}

/** Handle sans arobase de tête, casse d'origine (le service renormalise). */
function trimUsername(username: string | null | undefined): string | null {
  const trimmed = (username ?? '').trim().replace(/^@+/, '')
  return trimmed || null
}

type SocialAccountLike = {
  provider: string
  provider_account_id?: string | null
  username?: string | null
  instance?: string | null
}

/**
 * Un compte Bluesky / Mastodon au format `accounts` du §7.1 (un compte Fediverse est enregistré en
 * `mastodon`), ou `null` s'il ne peut pas être résolu par le service : Bluesky sans DID, Mastodon
 * sans pseudo ou sans instance, tout autre réseau.
 */
export function toFeedConsentAccount(account: SocialAccountLike): FeedConsentAccount | null {
  if (account.provider === 'bluesky') {
    const did = (account.provider_account_id ?? '').trim()
    if (!did) return null
    return { platform: 'bluesky', provider_account_id: did, username: trimUsername(account.username), instance: null }
  }
  if (account.provider === 'mastodon') {
    const username = trimUsername(account.username)
    const instance = normalizeInstance(account.instance)
    if (!username || !instance) return null
    return {
      platform: 'mastodon',
      provider_account_id: (account.provider_account_id ?? '').trim() || null,
      username,
      instance,
    }
  }
  return null
}

/** Comptes Bluesky / Mastodon de la personne, au format `accounts` du §7.1. */
export async function buildFeedConsentAccounts(userId: string): Promise<FeedConsentAccount[]> {
  const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId)
  const accounts: FeedConsentAccount[] = []
  for (const account of socialAccounts) {
    const entry = toFeedConsentAccount(account)
    if (entry) accounts.push(entry)
  }
  return accounts
}

export function buildFeedConsentPayload(
  userId: string,
  consentValue: boolean,
  accounts: FeedConsentAccount[],
  consentTimestamp: string | null = null
): FeedConsentPayload {
  const payload: FeedConsentPayload = {
    schema_version: 1,
    source: 'consent',
    viewer_user_id: userId,
    consent_feed: consentValue,
    accounts,
  }
  if (consentTimestamp) payload.consent_timestamp = consentTimestamp
  return payload
}

type AttemptOutcome = { ok: true } | { ok: false; retry: boolean; reason: string }

async function postOnce(url: string, secret: string, body: string): Promise<AttemptOutcome> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body,
      signal: controller.signal,
    })
    if (response.ok) return { ok: true }
    return { ok: false, retry: response.status >= 500 || response.status === 429, reason: `HTTP ${response.status}` }
  } catch (error) {
    return { ok: false, retry: true, reason: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timeout)
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export type NotifyFeedConsentOptions = {
  /**
   * Comptes à envoyer à la place de ceux lus en base (déliaison : le seul compte qui part, lu
   * AVANT son effacement). Une liste vide est envoyée telle quelle.
   */
  accounts?: FeedConsentAccount[]
}

/**
 * Envoie le changement de consentement `feed` au service. Ne lève JAMAIS. `wait` : l'attente
 * entre deux essais (remplacée dans les tests). `consentValue` : la valeur demandée ; un `true`
 * n'est envoyé que si la ligne active, relue, n'est pas un « non » (valeur effective), sinon `false` part.
 */
export async function notifyFeedConsentChange(
  userId: string,
  consentValue: boolean,
  wait: (ms: number) => Promise<void> = sleep,
  options: NotifyFeedConsentOptions = {}
): Promise<void> {
  try {
    const baseUrl = (process.env.FEED_API_URL || '').trim().replace(/\/+$/, '')
    if (!baseUrl) {
      logger.logInfo('FeedConsent', 'FEED_API_URL not set — feed consent propagation disabled (no-op)', `feed=${consentValue}`, userId)
      return
    }

    const secret = (process.env.FEED_INGEST_SECRET || '').trim()
    if (!secret) {
      logger.logWarning('FeedConsent', 'notifyFeedConsentChange', 'FEED_INGEST_SECRET not set while FEED_API_URL is — skipping POST (fail closed)', userId)
      return
    }

    // Valeur effective : un `true` ne part que si la ligne active, relue, n'est pas un « non » (la
    // notification peut être traitée après une autre écriture).
    let effective = consentValue
    if (consentValue) {
      const state = await pgConsentRepository.getFeedConsentState(userId)
      effective = effectiveFeedConsent(state)
      if (!effective) {
        logger.logInfo('FeedConsent', 'Feed consent true but the active line is now false — sending effective false', `value=${String(state.value)}`, userId)
      }
    }

    const accounts = options.accounts ?? await buildFeedConsentAccounts(userId)
    let consentTimestamp: string | null = null
    try {
      consentTimestamp = await pgConsentRepository.getActiveFeedConsentTimestamp(userId)
    } catch {
      // Sans date, la valeur s'applique toujours côté service : jamais un retrait perdu.
      consentTimestamp = null
    }
    const body = JSON.stringify(buildFeedConsentPayload(userId, effective, accounts, consentTimestamp))
    const url = `${baseUrl}/ingest/consent`

    let reason = ''
    for (let attempt = 1; attempt <= FEED_CONSENT_MAX_ATTEMPTS; attempt++) {
      const outcome = await postOnce(url, secret, body)
      if (outcome.ok) {
        logger.logInfo('FeedConsent', 'Feed consent propagated to the feed service', `feed=${effective} accounts=${accounts.length} attempt=${attempt}`, userId)
        return
      }
      reason = outcome.reason
      if (!outcome.retry || attempt === FEED_CONSENT_MAX_ATTEMPTS) break
      logger.logWarning('FeedConsent', 'notifyFeedConsentChange', `/ingest/consent attempt ${attempt} failed (${reason}) — retrying`, userId)
      await wait(FEED_CONSENT_RETRY_DELAYS_MS[attempt - 1])
    }

    // Un retrait non propagé laisse les posts de la personne dans les feeds jusqu'à la
    // réconciliation du worker : c'est le journal à surveiller.
    logger.logError(
      'FeedConsent',
      'notifyFeedConsentChange',
      `Feed consent NOT propagated to the feed service (feed=${effective}, ${reason}) — consent stays recorded, reconciliation must catch up`,
      userId
    )
  } catch (error) {
    logger.logError(
      'FeedConsent',
      'notifyFeedConsentChange',
      `Failed to propagate feed consent (non-blocking): ${error instanceof Error ? error.message : String(error)}`,
      userId
    )
  }
}
