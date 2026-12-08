import { queryNetwork, queryJobs } from '@/lib/database'
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { ApiError } from '@/lib/api-errors'
import { pgAccountRepository } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { notifyFeedConsentChange } from '@/lib/consent/feed-consent-notifier'
import { recordAccountProfile } from '@/lib/services/memberIdentityService'
import { publishSSEEvent } from '@/lib/sse-publisher'
import {
  deleteTransferProof,
  readTransferProof,
  type TransferProof,
} from '@/lib/auth/accountTransferProof'
import {
  diffTransferChoices,
  storeTransferChoices,
  type ProfileConsents,
} from './accountTransferChoices'
import type { TransferDone, TransferOffer } from '@/lib/v3/accountTransfer'
import { clearMemberPlaceCaches } from '@/lib/services/memberPlaceCache'

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md).
 * La base fait le transfert en une transaction (`network.account_transfer`, migration 178) ; ce
 * service vérifie la preuve, puis, APRÈS la transaction : jetons neufs, service feed (l'autre profil
 * d'abord, le profil gardé ensuite), synchro du réseau déplacé, Redis de l'autre profil, choix à
 * reprendre.
 */

type PreviewRow = {
  status: 'ok' | 'not_owner'
  other_deleted: boolean
  archive_moves: boolean
}

type TransferRow = {
  status: 'ok' | 'not_owner' | 'job_running'
  other_deleted: boolean
  kept_onboarded: boolean
  other_consents: ProfileConsents | null
}

/** La preuve de la session, ou l'erreur de la route (410 : plus de preuve valable). */
async function proofFor(cookieValue: string | undefined, userId: string): Promise<{ key: string; proof: TransferProof }> {
  const result = await readTransferProof(cookieValue, userId)
  if (result.status !== 'ok') {
    throw new ApiError(410, 'ERR_AUTH_TRANSFER_EXPIRED', `Transfer proof ${result.status}`)
  }
  return { key: result.key, proof: result.proof }
}

function transferArgs(proof: TransferProof): unknown[] {
  return [proof.keptUserId, proof.otherUserId, proof.provider, proof.providerAccountId, proof.instance]
}

/** Ce que l'écran de proposition montre. 410 si la preuve manque ou ne vaut plus (le compte a changé de mains entre-temps compris). */
export async function getTransferOffer(cookieValue: string | undefined, userId: string): Promise<TransferOffer> {
  const { proof } = await proofFor(cookieValue, userId)
  const result = await queryNetwork<{ preview: PreviewRow }>(
    `SELECT network.account_transfer_preview($1::uuid, $2::uuid, $3::text, $4::text, $5::text) AS preview`,
    transferArgs(proof)
  )
  const preview = result.rows[0]?.preview
  if (!preview || preview.status !== 'ok') {
    throw new ApiError(410, 'ERR_AUTH_TRANSFER_EXPIRED', 'Account no longer owned by the other profile')
  }
  return {
    network: proof.provider,
    account: proof.display,
    otherProfileDeleted: preview.other_deleted,
    archiveMoves: preview.other_deleted && preview.archive_moves,
  }
}

/** Le réseau dont le worker récupère le réseau par API (synchro relancée après le transfert). */
function syncProvider(provider: TransferProof['provider']): 'bluesky' | 'mastodon' | 'youtube' | null {
  return provider === 'bluesky' || provider === 'mastodon' || provider === 'youtube' ? provider : null
}

async function enqueueSync(userId: string, provider: 'bluesky' | 'mastodon' | 'youtube'): Promise<void> {
  await queryJobs(
    `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by)
     VALUES ($1::uuid, $2::text, 'full_sync', $3::text, 'pending', 'account_transfer')
     ON CONFLICT (dedupe_key) WHERE status IN ('pending', 'running', 'retrying') DO NOTHING`,
    [userId, provider, `account_transfer:${userId}:${provider}:full_sync`]
  )
}

/** Les clés Redis rangées sous l'autre profil (comme /api/delete) : un profil supprimé n'en garde aucune. */
async function cleanOtherProfileRedis(otherUserId: string): Promise<void> {
  await Promise.all([
    redis.del(`user:stats:${otherUserId}`),
    redis.deleteByPattern(`rate:*:${otherUserId}:*`),
  ])
}

/**
 * « Rattacher ici ». Lève ApiError : 410 ERR_AUTH_TRANSFER_EXPIRED (preuve absente, expirée, autre
 * session, compte qui a changé de mains), 409 ERR_AUTH_TRANSFER_JOB_RUNNING (un job de l'autre
 * profil attend ou tourne).
 */
export async function confirmTransfer(cookieValue: string | undefined, userId: string): Promise<TransferDone> {
  const { key, proof } = await proofFor(cookieValue, userId)

  const result = await queryNetwork<{ transfer: TransferRow }>(
    `SELECT network.account_transfer($1::uuid, $2::uuid, $3::text, $4::text, $5::text) AS transfer`,
    transferArgs(proof)
  )
  const transfer = result.rows[0]?.transfer
  if (!transfer || transfer.status === 'not_owner') {
    await deleteTransferProof(key)
    throw new ApiError(410, 'ERR_AUTH_TRANSFER_EXPIRED', 'Account no longer owned by the other profile')
  }
  if (transfer.status === 'job_running') {
    // La preuve reste : « Réessayer » dans quelques minutes, tant qu'elle vaut.
    throw new ApiError(409, 'ERR_AUTH_TRANSFER_JOB_RUNNING', 'A job of the other profile is pending or running')
  }
  await deleteTransferProof(key)

  // 1. Les jetons neufs de la connexion, sur la ligne qui est maintenant celle du profil gardé.
  if (proof.tokens?.access_token) {
    try {
      await pgAccountRepository.upsertAccount({
        user_id: userId,
        type: 'oauth',
        provider: proof.provider,
        provider_account_id: proof.providerAccountId,
        ...(proof.provider === 'mastodon' ? { instance: proof.instance } : {}),
        access_token: proof.tokens.access_token,
        refresh_token: proof.tokens.refresh_token ?? null,
        expires_at: proof.tokens.expires_at ?? null,
        token_type: proof.tokens.token_type ?? null,
        scope: proof.tokens.scope ?? null,
        id_token: proof.tokens.id_token ?? null,
      } as Parameters<typeof pgAccountRepository.upsertAccount>[0])
    } catch (error) {
      // Le compte est passé ; une reconnexion remettra les jetons.
      logger.logError('Auth', 'accountTransfer.tokens', 'New tokens not written after transfer', userId, {
        provider: proof.provider,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  if (proof.provider === 'bluesky' || proof.provider === 'mastodon') {
    await recordAccountProfile(userId, proof.provider, { id: proof.providerAccountId, instance: proof.instance }, {
      displayName: proof.display.name ?? undefined,
      avatar: proof.display.avatar ?? undefined,
      username: proof.display.handle ?? undefined,
    })
  }

  // 2. Le service feed : l'autre profil d'abord (sans ce compte ; vide s'il est supprimé), puis le
  //    profil gardé, avec sa valeur effective (un oui ne part que si sa ligne active le dit).
  await notifyFeedConsentChange(proof.otherUserId, !transfer.other_deleted)
  await notifyFeedConsentChange(userId, true)

  // 3. La synchro du réseau déplacé, pour le profil gardé.
  const provider = syncProvider(proof.provider)
  if (provider) {
    try {
      await enqueueSync(userId, provider)
    } catch (error) {
      logger.logWarning('Auth', 'accountTransfer.sync', 'Network sync not enqueued after transfer', userId, {
        provider,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // « Ma communauté » (185) : le compte rattaché change ma place, et celle de l'autre profil s'il
  // reste. Jamais bloquant.
  await Promise.all([clearMemberPlaceCaches(userId, 'account_transfer'), clearMemberPlaceCaches(proof.otherUserId, 'account_transfer')])

  // 4. Redis de l'autre profil, et les noms du graphe (un compte X a changé de profil, donc de choix).
  try {
    if (transfer.other_deleted) await cleanOtherProfileRedis(proof.otherUserId)
    if (proof.provider === 'twitter') {
      const now = Date.now()
      await Promise.all([redis.del('graph:labels:public'), redis.set('graph:labels:version', now.toString())])
      await publishSSEEvent('labels', { version: now, invalidated: true })
    }
  } catch (error) {
    logger.logWarning('Auth', 'accountTransfer.redis', 'Redis cleanup after transfer failed (non-critical)', userId, {
      error: error instanceof Error ? error.message : String(error),
    })
  }

  // 5. Les choix de l'ancien profil qui diffèrent d'ici, gardés pour l'écran « reprendre vos choix ».
  let choicesPending = false
  let differing: string[] = []
  if (transfer.other_deleted && transfer.other_consents) {
    try {
      const [currentRow, socialAccounts] = await Promise.all([
        queryNetwork<{ consents: ProfileConsents }>(`SELECT network.account_transfer_consents($1::uuid) AS consents`, [userId]),
        pgSocialAccountRepository.getSocialAccountsByUserId(userId),
      ])
      const current = currentRow.rows[0]?.consents ?? {}
      const linked = new Set(socialAccounts.map((account) => account.provider))
      const choices = diffTransferChoices(transfer.other_consents, current, linked)
      differing = choices.map((choice) => choice.key)
      choicesPending = await storeTransferChoices(userId, choices, transfer.other_consents.email ?? null, current.email ?? null)
    } catch (error) {
      logger.logWarning('Auth', 'accountTransfer.choices', 'Previous choices not kept for review', userId, {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Le journal du rattachement : ce qui permet de dire, après coup, pourquoi l'écran des choix a paru ou non.
  logger.logInfo('Auth', 'accountTransfer.confirm', 'Account moved to this profile', userId, {
    provider: proof.provider,
    otherUserId: proof.otherUserId,
    otherDeleted: transfer.other_deleted,
    differingChoices: differing,
    choicesPending,
  })

  return {
    network: proof.provider,
    otherProfileDeleted: transfer.other_deleted,
    choicesPending,
    hasOnboarded: transfer.kept_onboarded,
  }
}
