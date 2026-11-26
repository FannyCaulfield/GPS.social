/**
 * Droits OAuth de notre application Mastodon (F10, 06/10/2026).
 *
 * Les droits d'une application Mastodon sont fixés à son enregistrement sur l'instance, et ceux
 * d'un jeton à l'autorisation. `instances.mastodon_instances.scopes` (migration 058) garde les
 * premiers, `"next-auth".accounts.scope` les seconds.
 * https://docs.joinmastodon.org/api/oauth-scopes/#granular
 */

/**
 * Ce que l'app demande : profil, suivre, poster / partager, images, liker, signets (26/11/2026).
 * Ajouter un droit ici ré-enregistre notre application sur chaque instance à la connexion suivante
 * (`createMastodonApp`) ; les jetons déjà émis restent valables, sans le nouveau droit.
 */
export const MASTODON_APP_SCOPES = 'read write:follows write:statuses write:media write:favourites write:bookmarks'

/** Ce qu'elle demandait avant F10 : les applications déjà enregistrées n'ont que ça. */
export const MASTODON_LEGACY_SCOPES = 'read write:follows write:statuses write:media'

export const MASTODON_LIKE_SCOPE = 'write:favourites'
/** Signets (26/11/2026) : une connexion d'avant ne l'a pas, découvert au premier signet. */
export const MASTODON_BOOKMARK_SCOPE = 'write:bookmarks'
export const MASTODON_REPOST_SCOPE = 'write:statuses'
/** Publier un post depuis l'onglet Feeds (04/11) : demandé depuis toujours, aucune reconnexion. */
export const MASTODON_PUBLISH_SCOPE = 'write:statuses'
export const MASTODON_MEDIA_SCOPE = 'write:media'

function tokens(scopes: string | null | undefined): string[] {
  return (scopes ?? '').split(/\s+/).filter(Boolean)
}

/** Un droit est accordé par lui-même ou par son parent (`write` couvre `write:favourites`). */
export function mastodonScopeAllows(granted: string | null | undefined, needed: string): boolean {
  const have = new Set(tokens(granted))
  return have.has(needed) || have.has(needed.split(':')[0])
}

/** Les droits enregistrés couvrent-ils tous ceux qu'on veut demander ? */
export function mastodonScopesCover(registered: string | null | undefined, wanted: string): boolean {
  return tokens(wanted).every((scope) => mastodonScopeAllows(registered, scope))
}
