import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import { youtubeChannelUrl } from './youtubeChannel'

/**
 * La chaîne YouTube d'un membre sur ses cartes de profil (03/11 : à quiconque peut ouvrir sa
 * carte, comme son Bluesky, son Mastodon et son LinkedIn). Gardée par le worker dans la clé
 * `youtube` de `identity.platform_accounts.metadata` de sa ligne `youtube`, à chaque synchro.
 * **Une chaîne sans vidéo ne s'affiche pas** (28/10 : son pseudo automatique peut révéler
 * le nom réel de la personne). Jamais l'e-mail : c'est le `platform_username` de la ligne, jamais
 * lu ici. Règles pures.
 */

/** Une ligne lue dans `identity.platform_accounts` (clé `youtube` de `metadata`). */
export type MemberYoutubeRow = {
  identity_id: string
  channel_id: string | null
  custom_url: string | null
  title: string | null
  video_count: string | number | null
}

const MAX_LABEL = 200
const LOOKS_LIKE_EMAIL = /[^\s@]@[^\s@]+\.[^\s@]/

function labelPart(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed || trimmed.length > MAX_LABEL || LOOKS_LIKE_EMAIL.test(trimmed)) return null
  return trimmed
}

/**
 * Le libellé de la chaîne : son @pseudo (`custom_url`, quand il commence par « @ » — une ancienne
 * adresse personnalisée sans « @ » n'est pas un pseudo), sinon son titre.
 */
export function memberYoutubeLabel(row: Pick<MemberYoutubeRow, 'custom_url' | 'title'>): string | null {
  const custom = labelPart(row.custom_url)
  if (custom && /^@[^\s@]+$/.test(custom)) return custom
  return labelPart(row.title)
}

/** Le compte YouTube d'une carte : `accountId` = l'id de la chaîne (le lien), `handle` = son libellé. */
export function toMemberYoutubeAccount(row: MemberYoutubeRow): MyNetworkAccount | null {
  if (!youtubeChannelUrl(row.channel_id)) return null
  const videos = typeof row.video_count === 'number' ? row.video_count : Number(row.video_count)
  if (!Number.isFinite(videos) || videos <= 0) return null
  const handle = memberYoutubeLabel(row)
  if (!handle) return null
  return { network: 'youtube', accountId: row.channel_id, handle, instance: null, followedViaGps: false }
}

/** Les comptes YouTube par identité ; la première ligne d'une identité l'emporte. */
export function memberYoutubeAccountsByIdentity(rows: readonly MemberYoutubeRow[]): ReadonlyMap<string, MyNetworkAccount> {
  const accounts = new Map<string, MyNetworkAccount>()
  for (const row of rows) {
    if (accounts.has(row.identity_id)) continue
    const account = toMemberYoutubeAccount(row)
    if (account) accounts.set(row.identity_id, account)
  }
  return accounts
}

/** La chaîne ajoutée aux comptes d'une ligne, après les autres ; une chaîne déjà là n'est pas doublée. */
export function withMemberYoutubeAccount<T extends { accounts: MyNetworkAccount[] }>(item: T, account: MyNetworkAccount | null | undefined): T {
  if (!account) return item
  if (item.accounts.some((existing) => existing.network === 'youtube' && existing.accountId === account.accountId)) return item
  return { ...item, accounts: [...item.accounts, account] }
}
