import type { FeedAction } from '@/lib/types/feedActions'
import { bareHost } from '@/lib/v3/feedActions'

/**
 * Le journal de « Votre historique » (network.member_history, migration 136 ; 13/11/2026)
 * — types et règles pures, partagés par les écrivains (H2) et la page qui le lira (H1).
 * État : docs/etat/ETAT_historique.md.
 */

export const MEMBER_HISTORY_KINDS = [
  'like',
  'unlike',
  'repost',
  'unrepost',
  'account_link',
  'account_unlink',
  'identity_change',
  'sign_in',
  // Les signets (167, 26/11/2026) : gardé ou retiré chez gps.social, quoi qu'en dise le réseau.
  'bookmark',
  'unbookmark',
  // Une archive X ou LinkedIn supprimée par la personne (184, 08/12/2026), platform = twitter | linkedin.
  'archive_delete',
] as const
export type MemberHistoryKind = (typeof MEMBER_HISTORY_KINDS)[number]

export type MemberHistoryPlatform = 'bluesky' | 'mastodon' | 'twitter' | 'youtube' | 'linkedin' | 'fediverse'

/** Ce qui change dans Mon nom et ma photo : le compte du nom, celui de la photo, « séparément ». */
export type IdentityChangeDetail =
  | { change: 'name'; account: string | null }
  | { change: 'photo'; account: string | null }
  | { change: 'separate'; separate: boolean }

/** Une connexion (139) : le navigateur et l'appareil tirés du user agent, jamais le user agent brut ni l'IP. */
export type SignInDetail = { browser: string | null; device: string | null }

export type MemberHistoryDetail = { account: string | null } | IdentityChangeDetail | SignInDetail

export interface MemberHistoryEntry {
  userId: string
  kind: MemberHistoryKind
  platform?: MemberHistoryPlatform | null
  /** Le post (at-uri Bluesky, URI du statut Mastodon). */
  uri?: string | null
  /** Son adresse web. */
  url?: string | null
  /** Le compte de l'auteur du post. Jamais son texte. */
  author?: string | null
  detail?: MemberHistoryDetail | null
}

/** Le geste d'une action du feed : `like` + annulation = `unlike`. */
export function feedHistoryKind(action: FeedAction, undo: boolean): MemberHistoryKind {
  if (action === 'like') return undo ? 'unlike' : 'like'
  return undo ? 'unrepost' : 'repost'
}

const BLUESKY_POST_URI = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/?#]+)$/

/** L'adresse web d'un post Bluesky (bsky.app), sous le handle de l'auteur s'il est connu. */
export function blueskyPostUrl(uri: string, handle?: string | null): string | null {
  const match = BLUESKY_POST_URI.exec(uri)
  if (!match) return null
  const profile = handle && handle.trim() ? handle.trim() : match[1]
  return `https://bsky.app/profile/${encodeURIComponent(profile)}/post/${encodeURIComponent(match[2])}`
}

/**
 * Le compte d'un auteur Mastodon, toujours sous la forme `pseudo@instance` : `acct` est relatif à
 * l'instance qui l'a rendu (un compte de la même instance n'a pas de `@instance`).
 */
export function mastodonAuthor(acct: string | null | undefined, answeringHost: string): string | null {
  const value = (acct ?? '').trim().replace(/^@/, '')
  if (!value) return null
  return value.includes('@') ? value : `${value}@${answeringHost}`
}

/**
 * Le compte lié ou délié, tel qu'on le montre : handle Bluesky, pseudo X, `pseudo@instance`
 * Mastodon. YouTube et LinkedIn : rien — leur `username` est l'adresse e-mail, qui n'a pas sa
 * place dans le journal.
 */
export function linkedAccountLabel(account: {
  provider: string
  username?: string | null
  instance?: string | null
}): string | null {
  const username = (account.username ?? '').trim().replace(/^@/, '')
  if (!username) return null
  if (account.provider === 'bluesky' || account.provider === 'twitter') return username
  if (account.provider === 'mastodon') {
    const host = bareHost(account.instance)
    return host ? `${username}@${host}` : username
  }
  return null
}

/** Le réseau d'une connexion, d'après le fournisseur NextAuth (`piaille` = une instance Mastodon). */
export function signInPlatform(provider: string | null | undefined): MemberHistoryPlatform | null {
  if (provider === 'piaille') return 'mastodon'
  return provider === 'bluesky' || provider === 'mastodon' || provider === 'twitter' || provider === 'youtube' || provider === 'linkedin' || provider === 'fediverse'
    ? provider
    : null
}
