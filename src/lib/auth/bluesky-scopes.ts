/**
 * Les droits demandés à Bluesky à la connexion (scopes OAuth atproto).
 *
 * Avant : `atproto transition:generic`, l'équivalent d'un mot de passe d'application (tout écrire,
 * tout lire). L'écran de consentement de Bluesky l'affichait comme un accès à presque tout.
 * Ici : seulement ce que l'app et le worker font avec la session de la personne.
 *
 * - suivre et ne plus suivre (worker : follow, unfollow, reconnexion automatique) ;
 * - liker, reposter, et les annuler (Feeds) ;
 * - publier un post, avec des images (Feeds, partage), et supprimer une de SES réponses (Feeds,
 *   27/11/2026 : `action=delete` ; une session d'avant ne l'a pas → « Reconnecter Bluesky ») ;
 * - mettre un post en signet et l'en retirer (Feeds, Réglages › Signets, 26/11/2026). Un signet
 *   Bluesky n'est pas un enregistrement du dépôt de la personne : c'est une procédure de l'AppView
 *   (`app.bsky.bookmark.createBookmark` / `deleteBookmark`), appelée par le PDS pour elle, d'où un
 *   droit `rpc:` avec `aud` = l'AppView, comme les lectures ;
 * - trois lectures qui passent par la session : `getPosts` (dit si la personne a déjà liké ou
 *   reposté, il doit rester connecté), `getProfile` (retour de connexion), `getProfiles` (worker).
 *
 * `com.atproto.server.getSession` est un appel au PDS lui-même : `atproto` suffit.
 */

const APPVIEW = 'did:web:api.bsky.app%23bsky_appview'

export const BLUESKY_REQUESTED_SCOPE = [
  'atproto',
  'repo:app.bsky.graph.follow?action=create&action=delete',
  'repo:app.bsky.feed.like?action=create&action=delete',
  'repo:app.bsky.feed.repost?action=create&action=delete',
  'repo:app.bsky.feed.post?action=create&action=delete',
  'blob:image/*',
  `rpc:app.bsky.feed.getPosts?aud=${APPVIEW}`,
  `rpc:app.bsky.actor.getProfile?aud=${APPVIEW}`,
  `rpc:app.bsky.actor.getProfiles?aud=${APPVIEW}`,
  `rpc:app.bsky.bookmark.createBookmark?aud=${APPVIEW}`,
  `rpc:app.bsky.bookmark.deleteBookmark?aud=${APPVIEW}`,
].join(' ')

/** L'ancien droit large : ce que portent les sessions ouvertes avant le passage aux scopes précis. */
export const BLUESKY_LEGACY_SCOPE = 'atproto transition:generic'

/**
 * Ce que déclarent les métadonnées du client (`/client-metadata.json`). Le serveur d'autorisation
 * refuse un scope demandé qui n'y figure pas ; il y garde `transition:generic` pendant la
 * transition, pour que les sessions déjà ouvertes continuent de se renouveler et pour le repli
 * d'un PDS qui ne connaît pas encore les scopes précis (`authorizeBluesky`, route de départ).
 * À retirer quand plus aucune session ouverte ne porte `transition:generic`.
 */
export const BLUESKY_CLIENT_METADATA_SCOPE = `${BLUESKY_REQUESTED_SCOPE} transition:generic`

/**
 * Les droits d'une session permettent-ils de supprimer un de ses posts (sa réponse, 27/11) ?
 * `transition:generic` couvre tout ; sinon `repo:app.bsky.feed.post` (ou `repo:*`) avec
 * `action=delete`, ou sans `action` (toutes). `null` : droits inconnus — on essaie, le PDS dira.
 */
export function blueskyScopeAllowsPostDelete(scope: string | null | undefined): boolean | null {
  if (typeof scope !== 'string' || !scope.trim()) return null
  const granted = scope.split(/\s+/).filter(Boolean)
  if (granted.includes('transition:generic')) return true
  return granted.some((token) => {
    const match = /^repo:(app\.bsky\.feed\.post|\*)(\?(.*))?$/.exec(token)
    if (!match) return false
    const actions = new URLSearchParams(match[3] ?? '').getAll('action')
    return actions.length === 0 || actions.includes('delete')
  })
}

/** Les deux procédures des signets (lexicons `app.bsky.bookmark.*`). */
export const BLUESKY_BOOKMARK_METHODS = ['app.bsky.bookmark.createBookmark', 'app.bsky.bookmark.deleteBookmark'] as const

/**
 * Les droits d'une session (gardés avec elle : `tokenSet.scope`) permettent-ils les signets ?
 * `transition:generic` couvre tout `app.bsky.*` ; sinon il faut les deux `rpc:` (quel que soit
 * l'encodage de `#` dans `aud`). `null` : droits inconnus — on essaie, le PDS dira.
 */
export function blueskyScopeAllowsBookmarks(scope: string | null | undefined): boolean | null {
  if (typeof scope !== 'string' || !scope.trim()) return null
  const granted = scope.split(/\s+/).filter(Boolean)
  if (granted.includes('transition:generic')) return true
  return BLUESKY_BOOKMARK_METHODS.every((method) =>
    granted.some((token) => token === `rpc:${method}` || token.startsWith(`rpc:${method}?`) || token === 'rpc:*' || token.startsWith('rpc:*?')),
  )
}
