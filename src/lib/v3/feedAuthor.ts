import { z } from 'zod'
import type { FeedPost } from '@/lib/types/feed'
import type { FeedAuthorProfile, ProfileItem } from '@/lib/types/feedAuthor'
import { FEED_PLATFORMS, type FeedPlatform } from '@/lib/types/feedActions'
import type { MyNetworkFollowTarget } from '@/lib/types/myNetwork'
import { isFeedPostUri } from '@/lib/v3/feedActions'

/**
 * Carte de profil d'un auteur du feed et Suivre (F8) — règles pures. Décisions du 07/10/2026 :
 * tout auteur d'un post affiché peut être suivi ; sur Bluesky ET Mastodon quand il a les deux et
 * que la personne a lié les deux ; « Suivre en retour » s'il me suit ; réseau non lié →
 * « Connecter … pour suivre ».
 */

/* ── Désigner l'auteur (serveur) ─────────────────────────────────────────── */

const HANDLE = /^@?[A-Za-z0-9._:%-]{1,253}(@[A-Za-z0-9.-]{1,253})?$/
const BLUESKY_AUTHOR = /^at:\/\/(did:[a-z]+:[A-Za-z0-9._:%-]+)\//
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/

/**
 * Corps de POST /api/contents/author. `uri` et `handle` sont exclus des filtres de sécurité du
 * middleware (un hôte en punycode contient `--`) : ce schéma est leur seule validation.
 */
export const FeedAuthorBodySchema = z
  .object({
    platform: z.enum(FEED_PLATFORMS),
    uri: z.string().min(1).max(600),
    handle: z.string().max(520),
    /** La preuve posée par GET /api/contents/feed (`authorProof`). Absente ou fausse : `{ profile: null }`, pas un 400. */
    proof: z.string().max(100).optional(),
  })
  .strict()
  .refine((body) => isFeedPostUri(body.platform, body.uri), { message: 'Invalid post uri', path: ['uri'] })
  .refine((body) => body.handle === '' || HANDLE.test(body.handle), { message: 'Invalid handle', path: ['handle'] })

/** Ce que network.feed_author_profile (059) attend pour retrouver l'identité. */
export interface FeedAuthorLookup {
  platform: FeedPlatform
  /** Bluesky : le DID. Mastodon : null (l'identifiant d'un compte est local à une instance). */
  accountId: string | null
  username: string | null
  /** Mastodon : hôte nu, en minuscules. */
  instance: string | null
}

/**
 * Bluesky : le DID est dans l'`uri` du post. Mastodon : `nom@instance` du `handle` ; à défaut,
 * l'hôte et le `/@nom/` de l'adresse du statut. Null si rien ne désigne un compte.
 */
export function feedAuthorLookup(platform: FeedPlatform, uri: string, handle: string): FeedAuthorLookup | null {
  const name = handle.trim().replace(/^@/, '')

  if (platform === 'bluesky') {
    const did = BLUESKY_AUTHOR.exec(uri)?.[1] ?? null
    const username = name && !name.startsWith('did:') && !name.includes('@') ? name : null
    return did || username ? { platform, accountId: did, username, instance: null } : null
  }

  const at = name.lastIndexOf('@')
  if (at > 0) {
    const instance = name.slice(at + 1).toLowerCase()
    return HOST.test(instance) ? { platform, accountId: null, username: name.slice(0, at), instance } : null
  }
  try {
    const url = new URL(uri)
    const fromPath = /^\/@([A-Za-z0-9._-]{1,253})(\/|$)/.exec(url.pathname)?.[1] ?? null
    const username = name || fromPath
    const instance = url.hostname.toLowerCase()
    return username && HOST.test(instance) ? { platform, accountId: null, username, instance } : null
  } catch {
    return null
  }
}

/* ── La carte (écran) ────────────────────────────────────────────────────── */

type LinkedNetworks = Record<FeedPlatform, boolean>

/** La carte tant que le profil n'est pas lu, ou quand l'auteur est introuvable : ce que le post dit. */
export function provisionalProfile(post: Pick<FeedPost, 'platform' | 'uri' | 'handle' | 'displayName' | 'avatarUrl'>): ProfileItem {
  const handle = post.handle.trim().replace(/^@/, '')
  return {
    id: `p:${post.uri}`,
    name: post.displayName?.trim() || (handle ? `@${handle}` : null),
    avatarUrl: post.avatarUrl,
    community: null,
    relation: null,
    accounts: [{ network: post.platform, accountId: null, handle: handle || null, instance: null, followedViaGps: false }],
    follow: null,
    becameFollowableAt: null,
    commonRelations: null,
  }
}

const FOLLOWABLE: readonly MyNetworkFollowTarget['status'][] = ['available', 'failed_retry']

export type ProfileAction =
  /** « Suivre » / « Suivre en retour » sur `networks` (les réseaux liés où il est suivable). */
  | { kind: 'follow'; back: boolean; networks: FeedPlatform[] }
  /** Le suivi de cet auteur est dans le job en cours. */
  | { kind: 'pending' }
  /** Aucun de ses réseaux n'est lié chez moi. */
  | { kind: 'connect'; network: FeedPlatform }
  /** Mon compte du réseau est à reconnecter (le job de follow l'a dit). */
  | { kind: 'reconnect'; network: FeedPlatform }
  /** Rien à proposer : déjà suivi, introuvable, injoignable, moi-même, profil inconnu. */
  | { kind: 'none' }

/**
 * Le bouton de la carte ouverte depuis le feed.
 * - `needsReauth` : réseaux dont le dernier job de follow a demandé la reconnexion ;
 * - `pending` : l'identité est dans le job en cours ;
 * - `preferred` : réseau du post, proposé en premier pour « Connecter … ».
 */
export function feedProfileAction(
  profile: Pick<FeedAuthorProfile, 'self' | 'relation' | 'follow'> | null,
  linked: LinkedNetworks,
  options: { needsReauth?: readonly FeedPlatform[]; pending?: boolean; preferred?: FeedPlatform } = {},
): ProfileAction {
  if (!profile || profile.self || !profile.follow) return { kind: 'none' }

  const followable = profile.follow.targets.filter((target) => FOLLOWABLE.includes(target.status)).map((target) => target.network)
  const onLinked = followable.filter((network) => linked[network])

  if (onLinked.length > 0) {
    if (options.pending) return { kind: 'pending' }
    const usable = onLinked.filter((network) => !(options.needsReauth ?? []).includes(network))
    if (usable.length === 0) return { kind: 'reconnect', network: onLinked[0] }
    return { kind: 'follow', back: profile.relation === 'follows_you', networks: usable }
  }

  // Déjà suivi sur un réseau : on ne pousse pas à en connecter un autre pour le suivre aussi
  // (08/10 : « Connecter Mastodon pour suivre » sur un compte suivi sur Bluesky était
  // trop précis). La carte montre l'étiquette « Suivi », sans bouton.
  const alreadyFollowed =
    profile.relation === 'following' ||
    profile.relation === 'mutual' ||
    profile.follow.targets.some((target) => target.status === 'followed')
  if (alreadyFollowed) return { kind: 'none' }

  const onUnlinked = followable.filter((network) => !linked[network])
  if (onUnlinked.length === 0) return { kind: 'none' }
  const network = options.preferred && onUnlinked.includes(options.preferred) ? options.preferred : onUnlinked[0]
  return { kind: 'connect', network }
}

/** `both` quand le suivi part sur les deux réseaux (Umami `feed_follow_click`). */
export function followNetworksLabel(networks: readonly FeedPlatform[]): FeedPlatform | 'both' {
  return networks.length > 1 ? 'both' : networks[0]
}

const authorKey = (post: Pick<FeedPost, 'platform' | 'handle'>) => `${post.platform}:${post.handle.trim().replace(/^@/, '').toLowerCase()}`

/**
 * Le dernier post de la carte ouverte depuis le feed : le plus récent de l'auteur dans la liste
 * affichée (même réseau, même pseudo), sinon celui sur lequel on a tapé. Aucun appel.
 */
export function authorLastPost<T extends Pick<FeedPost, 'platform' | 'handle' | 'createdAt'>>(posts: readonly T[], tapped: T): T {
  const key = authorKey(tapped)
  let latest = tapped
  for (const post of posts) {
    if (authorKey(post) === key && Date.parse(post.createdAt) > Date.parse(latest.createdAt)) latest = post
  }
  return latest
}
