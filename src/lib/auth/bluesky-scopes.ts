/**
 * Les droits demandés à Bluesky à la connexion (scopes OAuth atproto).
 *
 * Avant : `atproto transition:generic`, l'équivalent d'un mot de passe d'application (tout écrire,
 * tout lire). L'écran de consentement de Bluesky l'affichait comme un accès à presque tout.
 * Ici : seulement ce que l'app et le worker font avec la session de la personne.
 *
 * - suivre et ne plus suivre (worker : follow, unfollow, reconnexion automatique) ;
 * - liker, reposter, et les annuler (Feeds) ;
 * - publier un post, avec des images (Feeds, partage) — on ne supprime jamais de post ;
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
  'repo:app.bsky.feed.post?action=create',
  'blob:image/*',
  `rpc:app.bsky.feed.getPosts?aud=${APPVIEW}`,
  `rpc:app.bsky.actor.getProfile?aud=${APPVIEW}`,
  `rpc:app.bsky.actor.getProfiles?aud=${APPVIEW}`,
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
