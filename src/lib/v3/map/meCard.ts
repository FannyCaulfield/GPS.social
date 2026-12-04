/**
 * La carte « Vous êtes ici » (03/12, détaillée le 04/12) : ce qu'elle compte, en règles pures. Tout
 * vient de ce que la carte a déjà lu : mes abonnements placés (`map/me`, `MapRelation`) et la part de
 * mes followers par communauté (`map/relations`, 046).
 */

/** Une communauté où je suis des comptes : combien, combien retrouvés sur Bluesky ou Mastodon. */
export type MeCardFollowingRow = { community: number; count: number; found: number }

export type MeCardFollowing = {
  /** Les plus grosses d'abord. */
  rows: MeCardFollowingRow[]
  /** Le reste (communautés hors du top, ou hors du catalogue) ; null : rien d'autre. */
  others: { count: number; found: number } | null
}

/** Trois communautés nommées, puis « Autres » ; quatre ou moins : toutes, sans « Autres ». */
export const ME_CARD_TOP = 3

/**
 * Mes abonnements par communauté. `shown` : la communauté a un nom dans le catalogue (une communauté
 * masquée, 159, ou hors de la version va dans « Autres »). Égalité : le plus petit numéro d'abord.
 */
export function meCardFollowing(
  relations: readonly { community: number; found: boolean }[],
  shown: (community: number) => boolean,
  top: number = ME_CARD_TOP,
): MeCardFollowing {
  const byCommunity = new Map<number, MeCardFollowingRow>()
  let hiddenCount = 0
  let hiddenFound = 0
  for (const r of relations) {
    if (!shown(r.community)) {
      hiddenCount += 1
      if (r.found) hiddenFound += 1
      continue
    }
    const row = byCommunity.get(r.community) ?? { community: r.community, count: 0, found: 0 }
    row.count += 1
    if (r.found) row.found += 1
    byCommunity.set(r.community, row)
  }
  const sorted = [...byCommunity.values()].sort((a, b) => b.count - a.count || a.community - b.community)
  // Une seule ligne de plus que le top ne fait pas un « Autres » : elle s'affiche sous son nom.
  const keep = sorted.length <= top + 1 && hiddenCount === 0 ? sorted.length : top
  const rows = sorted.slice(0, keep)
  const rest = sorted.slice(keep)
  const count = rest.reduce((sum, r) => sum + r.count, hiddenCount)
  const found = rest.reduce((sum, r) => sum + r.found, hiddenFound)
  return { rows, others: count > 0 ? { count, found } : null }
}

/** La part de mes followers, les trois plus grosses communautés nommées, au-dessus de 0. */
export function meCardFollowers(
  communities: readonly { community: number; share: number }[],
  shown: (community: number) => boolean,
  top: number = ME_CARD_TOP,
): { community: number; share: number }[] {
  return communities
    .filter((c) => c.share > 0 && shown(c.community))
    .sort((a, b) => b.share - a.share || a.community - b.community)
    .slice(0, top)
}
