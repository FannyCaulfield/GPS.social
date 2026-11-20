import type { MyNetworkAccount } from '@/lib/types/myNetwork'
import { linkedinProfileUrl } from '@/lib/v3/memberLinkedin'
import { youtubeChannelUrl } from '@/lib/v3/youtubeChannel'

/**
 * Les liens des pseudos X, Bluesky et Mastodon de la carte de profil (03/11). De simples
 * adresses : aucun appel à un réseau (l'API X est fermée). Règles pures.
 *
 * - X : `https://x.com/<pseudo>`.
 * - Bluesky : le profil sur l'app de la personne qui REGARDE — Eurosky si son pseudo Bluesky est
 *   en `.eurosky.social` (`https://mu.social/profile/<handle>`, l'app web d'Eurosky), sinon
 *   `https://bsky.app/profile/<handle>` (03/11 : la base ne garde pas le serveur Bluesky
 *   d'un membre, le pseudo est le seul signe).
 * - Mastodon : sur l'instance de la personne qui regarde quand elle a un compte Mastodon lié
 *   (`https://<mon instance>/@pseudo@son instance`, où elle peut suivre ou répondre d'un clic),
 *   sinon — ou si son instance n'est pas un Mastodon (Fediverse : Pixelfed, Misskey…) — sur
 *   l'instance de la personne affichée (`https://<son instance>/@pseudo`) (03/11).
 *
 * Un pseudo vide, en forme d'e-mail ou qui n'a pas la forme du réseau, une instance absente : pas
 * de lien (le pseudo reste du texte).
 */

/** Ce que la carte sait de la personne qui regarde (depuis sa session). */
export type ProfileLinkViewer = {
  /** L'app où ouvrir un profil Bluesky. */
  blueskyApp: 'bluesky' | 'eurosky'
  /** L'hôte de son instance Mastodon (un Mastodon, pas une autre instance du Fediverse) ; null sans. */
  mastodonInstance: string | null
}

export const DEFAULT_PROFILE_LINK_VIEWER: ProfileLinkViewer = { blueskyApp: 'bluesky', mastodonInstance: null }

type ViewerTarget = { networkId: string; input: string }

/**
 * La personne qui regarde, depuis les cibles de reconnexion de sa session (`accountCardTargets`) :
 * le réseau y est déjà résolu (Eurosky par le pseudo, Fediverse par le type de l'instance).
 */
export function profileLinkViewer(reconnect: { bluesky?: ViewerTarget; mastodon?: ViewerTarget } | null | undefined): ProfileLinkViewer {
  const mastodon = reconnect?.mastodon
  const host = mastodon && mastodon.networkId === 'mastodon' ? normalizedHost(mastodon.input) : null
  return {
    blueskyApp: reconnect?.bluesky?.networkId === 'eurosky' ? 'eurosky' : 'bluesky',
    mastodonInstance: host,
  }
}

const LOOKS_LIKE_EMAIL = /[^\s@]@[^\s@]+\.[^\s@]/
const TWITTER_HANDLE = /^[A-Za-z0-9_]{1,15}$/
// Un handle atproto : un nom de domaine (au moins deux libellés), sans `@`.
const BLUESKY_HANDLE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i
const FEDIVERSE_USER = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/
const HOST = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i

function stripAt(handle: string | null | undefined): string | null {
  const value = handle?.trim().replace(/^@/, '') ?? ''
  return value.length > 0 ? value : null
}

function normalizedHost(value: string | null | undefined): string | null {
  const host = value?.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '') ?? ''
  return HOST.test(host) ? host : null
}

/** `https://x.com/<pseudo>` ; null pour un pseudo qui n'en est pas un. */
export function twitterProfileUrl(handle: string | null | undefined): string | null {
  const value = stripAt(handle)
  return value && TWITTER_HANDLE.test(value) ? `https://x.com/${value}` : null
}

/** Le profil Bluesky sur l'app de la personne qui regarde ; null pour un handle qui n'en est pas un. */
export function blueskyProfileUrl(handle: string | null | undefined, app: ProfileLinkViewer['blueskyApp']): string | null {
  const value = stripAt(handle)?.toLowerCase()
  if (!value || !BLUESKY_HANDLE.test(value)) return null
  return app === 'eurosky' ? `https://mu.social/profile/${value}` : `https://bsky.app/profile/${value}`
}

/**
 * Le profil Mastodon : `pseudo@instance` (ou `pseudo` + `instance`). Sur l'instance de la personne
 * qui regarde quand elle en a une (et que ce n'est pas la même), sinon sur celle de la personne.
 */
export function mastodonProfileUrl(
  account: { handle: string | null | undefined; instance: string | null | undefined },
  viewerInstance: string | null,
): string | null {
  const value = stripAt(account.handle)
  if (!value) return null
  const [user, handleHost, ...rest] = value.split('@')
  if (rest.length > 0 || !user || !FEDIVERSE_USER.test(user)) return null
  const host = normalizedHost(handleHost ?? account.instance)
  if (!host) return null
  const mine = normalizedHost(viewerInstance)
  return mine && mine !== host ? `https://${mine}/@${user}@${host}` : `https://${host}/@${user}`
}

/**
 * Le lien d'un compte de la carte de profil : la chaîne YouTube d'une personne morale, la page
 * LinkedIn d'un membre ; les profils X, Bluesky et Mastodon (03/11). null : le pseudo reste
 * du texte.
 */
export function accountHref(account: Pick<MyNetworkAccount, 'network' | 'accountId' | 'handle' | 'instance'>, viewer: ProfileLinkViewer): string | null {
  switch (account.network) {
    case 'youtube':
      return youtubeChannelUrl(account.accountId)
    case 'linkedin':
      return linkedinProfileUrl(account.accountId)
    case 'twitter':
      return twitterProfileUrl(account.handle)
    case 'bluesky':
      return blueskyProfileUrl(account.handle, viewer.blueskyApp)
    case 'mastodon':
      return mastodonProfileUrl(account, viewer.mastodonInstance)
    default:
      return null
  }
}

/** Le pseudo d'un compte tel que la carte l'affiche ; null : rien à afficher. */
export function accountHandleLabel(account: Pick<MyNetworkAccount, 'network' | 'handle' | 'instance'>): string | null {
  if (!account.handle) return null
  // YouTube et LinkedIn : le seul « pseudo » que la base garde pour leurs comptes connectés est
  // l'e-mail de la personne. Une valeur en forme d'e-mail ne s'affiche jamais.
  if ((account.network === 'youtube' || account.network === 'linkedin') && LOOKS_LIKE_EMAIL.test(account.handle)) return null
  // Une chaîne YouTube (personne morale) : son titre ; un LinkedIn (membre) : son prénom et son nom. Pas un pseudo.
  if (account.network === 'youtube' || account.network === 'linkedin') return account.handle
  const handle = account.handle.startsWith('@') ? account.handle : `@${account.handle}`
  if (account.network === 'mastodon' && account.instance && !handle.slice(1).includes('@')) return `${handle}@${account.instance}`
  return handle
}
