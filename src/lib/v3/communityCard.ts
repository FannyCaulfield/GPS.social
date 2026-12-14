/**
 * Fiche d'une communauté — règles pures (lot 1 du 13/10/2026 : comptes, part de mes abonnés, post).
 */
import type { FeedNetworkPost, FeedPost } from '@/lib/types/feed'

/**
 * Le post mis en cache est le même pour tout le monde : sans ce que la personne qui l'a fait
 * calculer a liké ou partagé depuis l'app.
 */
export function withoutViewerState(post: FeedNetworkPost): FeedNetworkPost {
  const actions = { liked: false, reposted: false }
  return { ...post, actions, twin: post.twin ? { ...post.twin, actions } : null }
}

/**
 * Huit comptes influents lus (09/11 : sur desktop, une mosaïque de 4 × 2 avatars, les chiffres au
 * survol) ; le mobile en montre trois, comme la maquette (Cluster_Sheet 93:11255).
 */
export const COMMUNITY_INFLUENCERS_LIMIT = 8
/** Les comptes influents montrés sur mobile (la fiche, la liste) : trois lignes, comme la maquette. */
export const COMMUNITY_INFLUENCERS_MOBILE = 3

/**
 * La liste commune des comptes influents d'une communauté (189, 14/12) : recalculée au plus une
 * fois par heure pour toute la plateforme ; le droit d'apparaître est revérifié à chaque lecture. Huit
 * de marge au-delà des huit montrés : la lectrice elle-même, ceux qui se sont retirés depuis le calcul.
 */
export const COMMUNITY_CANDIDATES_LIMIT = 16
export const COMMUNITY_CANDIDATES_TTL_SECONDS = 3600

/** Les sous-communautés montrées avant « Voir + » dans le bloc de la fiche (10/11). */
export const COMMUNITY_SUBS_COLLAPSED = 5

/**
 * Le bloc « Sous-communautés » de la fiche (10/11) : les 5 premières (dans l'ordre reçu),
 * puis « Voir + » qui déplie toute la liste sur place ; dépliée, « Voir − » la replie. Cinq ou moins :
 * toute la liste, pas de bouton.
 */
export function visibleSubCommunities<T>(subs: readonly T[], open: boolean): { shown: readonly T[]; toggle: 'more' | 'less' | null } {
  if (subs.length <= COMMUNITY_SUBS_COLLAPSED) return { shown: subs, toggle: null }
  return open ? { shown: subs, toggle: 'less' } : { shown: subs.slice(0, COMMUNITY_SUBS_COLLAPSED), toggle: 'more' }
}
/**
 * Le post d'une communauté est gardé 5 minutes, pour tout le monde : c'est le rythme auquel le
 * service feed recalcule ses feeds — un post retiré disparaît de la fiche aussi vite que du feed.
 */
export const COMMUNITY_POST_TTL_SECONDS = 300

/** « Le plus populaire sur les 48 dernières heures » (13/10). */
export const COMMUNITY_POST_WINDOW_MS = 48 * 60 * 60 * 1000

type Rankable = Pick<FeedPost, 'likes' | 'reposts' | 'createdAt'>

const popularity = (post: Rankable) => (Number.isFinite(post.likes) ? post.likes : 0) + (Number.isFinite(post.reposts) ? post.reposts : 0)
const timeOf = (post: Rankable) => {
  const time = Date.parse(post.createdAt)
  return Number.isFinite(time) ? time : null
}

/**
 * Le post de la fiche : le plus de ♡ + ↻ parmi les posts de moins de 48 h ; à égalité, le plus
 * récent. Aucun post dans la fenêtre : le plus populaire de la liste (la fiche montre son âge).
 * Liste vide : null. C'est un choix PARMI ce que le feed de la communauté sert (200 posts au
 * plus, déjà classés par le service), pas un classement de tous les posts de la communauté.
 */
export function mostPopularPost<T extends Rankable>(posts: readonly T[], now: number): T | null {
  const better = (candidate: T, best: T | null) =>
    best === null ||
    popularity(candidate) > popularity(best) ||
    (popularity(candidate) === popularity(best) && (timeOf(candidate) ?? 0) > (timeOf(best) ?? 0))

  let inWindow: T | null = null
  let overall: T | null = null
  for (const post of posts) {
    const time = timeOf(post)
    if (time !== null && now - time <= COMMUNITY_POST_WINDOW_MS && better(post, inWindow)) inWindow = post
    if (better(post, overall)) overall = post
  }
  return inWindow ?? overall
}

/**
 * La part de mes abonnés dans la communauté, en pour cent. Aucun abonné connu dans le graphe :
 * null (le bloc est masqué) ; des abonnés, aucun dans cette communauté : 0.
 */
export function communityShare(
  stats: { communities: ReadonlyArray<{ community: number; percentage: number }>; totalFollowersInGraph: number } | null,
  community: number,
): number | null {
  if (!stats || !(stats.totalFollowersInGraph > 0)) return null
  const percentage = stats.communities.find((entry) => entry.community === community)?.percentage ?? 0
  return Number.isFinite(percentage) ? Math.min(100, Math.max(0, percentage)) : null
}

/*
 * La vue Liste de la carte (C4, GET /api/communities/cards) : toutes les cartes de communauté
 * d'un coup, préchargées (15/10).
 */

/** Ce qui est à moi (part, comptes influents) : quelques minutes dans Redis, par personne et par version. */
export const COMMUNITY_CARDS_TTL_SECONDS = 300
/** Lectures par communauté (post, comptes influents) menées en même temps : le pool de la base est partagé. */
export const COMMUNITY_CARDS_CONCURRENCY = 4

type Sortable = { community: number; size: number | null; share: number | null }

/**
 * L'ordre de la liste (15/10) : par part de mon réseau, la plus grande d'abord (« 1er »),
 * puis par taille ; sans aucune part connue (pas d'abonné dans le graphe), par taille directement.
 * Le rang n'est donné qu'à une carte dont la part est connue ; à égalité, le plus petit numéro.
 */
export function rankCommunityCards<T extends Sortable>(cards: readonly T[]): Array<T & { rank: number | null }> {
  const bySize = (a: T, b: T) => (b.size ?? -1) - (a.size ?? -1) || a.community - b.community
  const withShare = cards.some((card) => card.share !== null)
  const sorted = [...cards].sort((a, b) => {
    if (!withShare) return bySize(a, b)
    if (a.share === null || b.share === null) return a.share === null ? (b.share === null ? bySize(a, b) : 1) : -1
    return b.share - a.share || bySize(a, b)
  })
  return sorted.map((card, index) => ({ ...card, rank: card.share !== null ? index + 1 : null }))
}

/** `items` lus `limit` par `limit` au plus, l'ordre gardé. */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, read: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await read(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return results
}
