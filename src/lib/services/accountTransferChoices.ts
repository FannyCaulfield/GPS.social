import { redis } from '@/lib/redis'
import logger from '@/lib/log_utils'
import { encrypt, decrypt } from '@/lib/encryption'
import { transferChoicesKey } from './accountTransferPending'
import { TRANSFER_CHOICE_ORDER, type TransferChoice, type TransferChoiceKey, type TransferChoices } from '@/lib/v3/accountTransfer'

/**
 * L'écran « reprendre vos choix » d'un rattachement de compte (docs/etat/ETAT_transfert_compte.md) :
 * quand l'autre profil est supprimé et que ses choix différaient, ils sont gardés côté serveur
 * (Redis, une heure, sous le profil gardé) le temps de l'écran. Rien n'est recopié d'office : chaque
 * valeur approuvée passe par la route des Réglages qui la gère, avec l'origine `transfer`, que ces
 * routes n'acceptent que si ce dépôt existe. « Plus tard » ou la validation l'effacent.
 */

export const TRANSFER_CHOICES_TTL_S = 60 * 60

const choicesKey = transferChoicesKey

/** Les consentements d'un profil tels que les rend la base (`network.account_transfer_consents`, 178) : null = pas de ligne. */
export type ProfileConsents = Partial<Record<TransferChoiceKey, boolean | null>> & { email?: string | null }

/**
 * La valeur que vit la personne : sans ligne, le partage des posts est un oui (partage par défaut,
 * 131) ; tout le reste est un non.
 */
export function effectiveConsent(key: TransferChoiceKey, value: boolean | null | undefined): boolean {
  if (value === null || value === undefined) return key === 'feed'
  return value
}

/**
 * Les choix qui diffèrent entre l'ancien profil et le profil gardé, dans l'ordre de l'écran. Un « oui »
 * aux messages privés du bot n'est proposé que si le réseau est lié ici (la route le refuserait).
 */
export function diffTransferChoices(
  previous: ProfileConsents,
  current: ProfileConsents,
  linkedProviders: ReadonlySet<string>
): TransferChoice[] {
  const choices: TransferChoice[] = []
  for (const key of TRANSFER_CHOICE_ORDER) {
    const before = effectiveConsent(key, previous[key])
    const now = effectiveConsent(key, current[key])
    if (before === now) continue
    if (before && key === 'bluesky_dm' && !linkedProviders.has('bluesky')) continue
    if (before && key === 'mastodon_dm' && !linkedProviders.has('mastodon')) continue
    choices.push({ key, previous: before, current: now })
  }
  return choices
}

type StoredChoices = { choices: TransferChoice[]; email: string | null }

/** Gardés pour l'écran ; l'adresse de l'ancien profil, chiffrée, seulement si une newsletter est proposée et que le profil gardé n'en a pas. */
export async function storeTransferChoices(
  userId: string,
  choices: TransferChoice[],
  previousEmail: string | null,
  currentEmail: string | null
): Promise<boolean> {
  if (choices.length === 0) return false
  const newsletterOffered = choices.some((choice) => choice.previous && (choice.key === 'email_newsletter' || choice.key === 'oep_newsletter'))
  const email = newsletterOffered && !currentEmail && previousEmail ? encrypt(previousEmail) : null
  try {
    return await redis.set(choicesKey(userId), JSON.stringify({ choices, email } satisfies StoredChoices), TRANSFER_CHOICES_TTL_S)
  } catch (error) {
    logger.logWarning('Auth', 'accountTransfer.storeChoices', 'Previous choices not kept', userId, {
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}

export async function readTransferChoices(userId: string): Promise<TransferChoices | null> {
  const raw = await redis.get(choicesKey(userId))
  if (!raw) return null
  try {
    const stored = JSON.parse(raw) as StoredChoices
    let email: string | null = null
    if (stored.email) {
      try {
        email = decrypt(stored.email)
      } catch {
        email = null
      }
    }
    return { choices: Array.isArray(stored.choices) ? stored.choices : [], email }
  } catch {
    return null
  }
}

export { hasPendingTransferChoices } from './accountTransferPending'

export async function dropTransferChoices(userId: string): Promise<void> {
  try {
    await redis.del(choicesKey(userId))
  } catch {
    // Ils expirent seuls dans l'heure.
  }
}
