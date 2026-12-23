import type { FeedAuthorPlace, FeedAuthorPositions, FeedNetworkPost } from '@/lib/types/feed';
import { publicAccountIdOf, toFeedPost } from './feed';
import { feedPositionKey } from './feedAuthorPositions';

/**
 * Le feed de `/discover`, sans compte (Fanny, 22/12 ; `docs/etat/ETAT_discover.md`) : le Global de l'app, **seuls
 * les posts des organisations** (personnes morales), jamais celui d'une personne. Pur, appelé par le serveur : ce qui
 * est écarté ici ne sort jamais.
 *
 * - Un post d'organisation : un post Bluesky ou Mastodon que le service rend avec `public_account_id` (sa migration
 *   029), le seul critère. Tout le reste est écarté, une vidéo YouTube aussi : le service y dit l'organisation par
 *   l'absence d'un auteur membre, une absence n'est pas une preuve.
 * - Ce qui sort d'un post : son texte, ses images, son auteur (l'organisation), ses compteurs. Jamais le post cité
 *   (il peut être celui d'une personne), ni l'avant-goût des réponses, ni ♡ ↻, signet, jumeau, preuve d'auteur, clé
 *   de carte, id de l'organisation.
 * - Sans texte ni image une fois la citation retirée : écarté, la carte serait vide.
 * - Un auteur d'une communauté masquée (159) : écarté, comme dans la recherche et la carte de profil de la page.
 */

/** Une minute dans Redis, la même réponse pour tout le monde : un retrait ou une suppression se voit vite. */
export const DISCOVER_FEED_TTL_SECONDS = 60;
export const DISCOVER_FEED_KEY = 'discover:feed';
/** Filtré par plateforme (22/12) : une réponse gardée par sélection. */
export const discoverFeedKey = (networks: string | null) => (networks ? `${DISCOVER_FEED_KEY}:${networks}` : DISCOVER_FEED_KEY);

/** Un post tel qu'il part sans compte : une liste FERMÉE de champs (un champ nouveau du feed n'y entre pas seul). */
export function toPublicFeedPost(post: FeedNetworkPost): FeedNetworkPost {
  return {
    platform: post.platform,
    uri: post.uri,
    url: post.url,
    handle: post.handle,
    displayName: post.displayName,
    avatarUrl: post.avatarUrl,
    ...(post.badge ? { badge: post.badge } : {}),
    text: post.text,
    createdAt: post.createdAt,
    likes: post.likes,
    reposts: post.reposts,
    replies: post.replies,
    media: post.media,
    actions: { liked: false, reposted: false },
    twin: null,
    organisation: true,
  };
}

/** Les posts d'organisations d'une réponse du service, dans son ordre ; `idsByUri` : pour les badges, jamais servi. */
export function organisationPosts(
  rawPosts: readonly unknown[],
  hidden: ReadonlySet<number>,
): { posts: FeedNetworkPost[]; idsByUri: Map<string, string> } {
  const posts: FeedNetworkPost[] = [];
  const idsByUri = new Map<string, string>();
  for (const raw of rawPosts) {
    const id = publicAccountIdOf(raw);
    if (!id) continue;
    const community = (raw as { author_community?: unknown }).author_community;
    if (typeof community === 'number' && hidden.has(community)) continue;
    const post = toFeedPost(raw);
    if (!post || post.platform === 'youtube') continue;
    if (!post.text.trim() && post.media.length === 0) continue;
    posts.push(toPublicFeedPost(post));
    idsByUri.set(post.uri, id);
  }
  return { posts, idsByUri };
}

/**
 * La place des organisations sur la carte, par compte auteur du post (ce que l'écran sait lire, `feedPositionKey`) :
 * `places` est lu par clé de carte (`i:` / `x:`), qui ne sort pas. `keyById` : la clé de chaque organisation.
 */
export function organisationPositions(
  posts: readonly FeedNetworkPost[],
  idsByUri: ReadonlyMap<string, string>,
  keyById: ReadonlyMap<string, string>,
  places: FeedAuthorPositions,
): FeedAuthorPositions {
  const authors: Record<string, FeedAuthorPlace> = {};
  for (const post of posts) {
    const id = idsByUri.get(post.uri);
    const cardKey = id ? keyById.get(id) : undefined;
    const place = cardKey ? places.authors[cardKey] : undefined;
    const author = feedPositionKey(post);
    if (author && place) authors[author] = place;
  }
  return { version: places.version, authors };
}
