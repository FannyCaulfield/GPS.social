import logger from '@/lib/log_utils'
import { pgMemberHistoryRepository } from '@/lib/repositories/network/pg-member-history-repository'
import { signInPlatform, type MemberHistoryEntry } from '@/lib/v3/memberHistory'
import { userAgentDevice } from '@/lib/v3/userAgentDevice'

const SOURCE = 'MemberHistory'

/**
 * Ajoute une ligne au journal de « Votre historique » (network.member_history, 136). Ne lève
 * JAMAIS : le geste est fait, son journal ne le fait pas échouer (même règle que
 * network.feed_published_posts, 119). Sans 136 ou sur une erreur, l'échec part au journal du
 * serveur et le geste n'est pas gardé.
 */
export async function recordMemberHistory(entry: MemberHistoryEntry): Promise<void> {
  try {
    await pgMemberHistoryRepository.record(entry)
  } catch (error) {
    logger.logError(SOURCE, 'record', error instanceof Error ? error : new Error(String(error)), entry.userId, {
      kind: entry.kind,
      platform: entry.platform ?? null,
    })
  }
}

/**
 * Une connexion à GPS.social (139 ; 13/11/2026 : gardée un an) — une session OUVERTE, donc
 * rien quand une session l'était déjà (lier un compte, se reconnecter à un réseau). Le réseau de la
 * connexion, le navigateur et l'appareil ; jamais l'IP ni le user agent brut. Ne lève jamais.
 */
export async function recordSignIn(input: { userId: string | null | undefined; provider: string | null | undefined; userAgent: string | null; hadSession: boolean }): Promise<void> {
  if (!input.userId || input.hadSession) return
  const device = userAgentDevice(input.userAgent)
  await recordMemberHistory({
    userId: input.userId,
    kind: 'sign_in',
    platform: signInPlatform(input.provider),
    detail: { browser: device?.browser ?? null, device: device?.device ?? null },
  })
}
