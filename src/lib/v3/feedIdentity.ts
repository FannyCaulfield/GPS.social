import type { FeedPost } from '@/lib/types/feed'
import { feedAuthorLookup } from './feedAuthor'
import { blueskyAuthorKey, mastodonAuthorKey, shownIdentity, type MemberIdentity } from './memberIdentity'
import { mergeBadges } from './memberBadge'

/**
 * Les posts des feeds sous l'identité de la personne (29/10) : deux posts d'une même
 * personne, sur Bluesky et sur Mastodon, portent le même nom et la même photo. Le pseudo du compte
 * qui a publié reste dessous, et l'icône de son réseau (`handle`, `platform` : inchangés). Règles
 * pures ; la personne est retrouvée par le compte auteur (`postAuthorKey`), côté serveur.
 */

/**
 * La clé du compte auteur d'un post : `b:<DID>` (tiré de l'at-uri), `m:<pseudo>@<instance>` ; pour
 * la vidéo d'un membre, son compte auteur (`author`). null : vidéo d'une personne morale, ou post
 * dont le compte ne se lit pas.
 */
export function postAuthorKey(post: FeedPost): string | null {
  if (post.platform === 'youtube') {
    if (!post.author) return null
    if (post.author.platform === 'bluesky') return blueskyAuthorKey(post.author.id)
    const at = post.author.id.lastIndexOf('@')
    return at > 0 ? mastodonAuthorKey(post.author.id.slice(0, at), post.author.id.slice(at + 1)) : null
  }
  const lookup = feedAuthorLookup(post.platform, post.uri, post.handle)
  if (!lookup) return null
  if (post.platform === 'bluesky') return lookup.accountId ? blueskyAuthorKey(lookup.accountId) : null
  return lookup.username && lookup.instance ? mastodonAuthorKey(lookup.username, lookup.instance) : null
}

/** Le nom et la photo de chaque post remplacés par l'identité de son auteur, s'il est membre (pas « séparément ») ; son badge, toujours. */
export function withPostIdentities<T extends FeedPost>(posts: readonly T[], identities: ReadonlyMap<string, MemberIdentity>): T[] {
  if (identities.size === 0) return [...posts]
  return posts.map(post => {
    const key = postAuthorKey(post)
    const member = key ? identities.get(key) : null
    const identity = shownIdentity(member)
    // Le badge (07/12) suit la personne, « séparément » compris ; réuni à celui d'une personne morale
    // déjà posé (une organisation qui est aussi membre, 08/12).
    const badge = mergeBadges(post.badge, member?.badge)
    if (identity) return { ...post, displayName: identity.name, avatarUrl: identity.avatarUrl, badge }
    return badge ? { ...post, badge } : post
  })
}
