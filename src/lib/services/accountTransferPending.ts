import { redis } from '@/lib/redis'

/**
 * L'écran « reprendre vos choix » attend-il pour ce profil ? (accountTransferChoices.ts garde les
 * choix ; ce module léger, sans chiffrement, sert aux routes de consentement qui acceptent alors
 * l'origine `transfer`.)
 */

export const transferChoicesKey = (userId: string) => `account_transfer:choices:${userId}`

/** Vrai tant que l'écran « reprendre vos choix » attend : les routes de consentement acceptent alors l'origine `transfer`. */
export async function hasPendingTransferChoices(userId: string): Promise<boolean> {
  try {
    return await redis.exists(transferChoicesKey(userId))
  } catch {
    return false
  }
}
