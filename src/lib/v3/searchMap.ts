import type { FeedAuthorPlace } from '@/lib/types/feed'
import type { SearchAccount, SearchResponse } from '@/lib/types/search'
import { searchAccountLabel, showsSearchCommunities } from './searchScreen'

/**
 * Desktop DK7 — la Recherche dans le panneau, sur la carte du layout (06/11 et 09/11 ;
 * esquisse D9 `146:9488`). Règles pures : ce que la page de résultats affichée allume sur la carte.
 *
 * - **Avec une saisie** : chaque compte trouvé qui a une place (121 / 126 : visible sur le graphe,
 *   personne morale, un de mes abonnements ou de mes abonnés, moi) a sa balise et son nom ; les
 *   communautés trouvées ont leur anneau ; les bulles de ces communautés et de celles des balises
 *   restent allumées, les autres s'effacent.
 * - **Champ vide** (« Tous », des comptes au hasard ; 09/11 : A) : rien de posé d'office,
 *   rien d'effacé — seule la ligne survolée allume sa balise.
 * - **La ligne survolée** : sa balise, avec un halo, quelle que soit la saisie ; un compte sans place
 *   n'a rien, sans rien dire. Elle reste allumée jusqu'à une autre ligne ou une autre liste (choix de
 *   la session, 09/11 : sinon la flèche au bord partirait dès que la souris quitte la ligne).
 */

/** Une balise : la place du compte (coordonnées du graphe ; la carte les tourne, `toMapSpace`). */
export type SearchMapMark = FeedAuthorPlace & { key: string; label: string }

export type SearchMapLink = {
  /** La version du graphe des places : une carte sur une autre version n'allume rien. */
  version: number
  /** Les balises posées (avec une saisie) ; [] à champ vide. */
  marks: SearchMapMark[]
  /** La balise de la ligne survolée ; null : aucune, ou un compte sans place. */
  hovered: SearchMapMark | null
  /** Les communautés allumées, les autres effacées ; [] : rien d'effacé. */
  lit: number[]
  /** Les communautés trouvées : leur anneau pointillé. */
  rings: number[]
}

/** L'étiquette d'une balise : le texte principal de la ligne (vide : la balise sans nom). */
export function searchMarkLabel(account: SearchAccount): string {
  return searchAccountLabel(account) ?? ''
}

function markOf(account: SearchAccount, response: SearchResponse): SearchMapMark | null {
  const place = response.positions?.authors[account.id]
  return place ? { ...place, key: account.id, label: searchMarkLabel(account) } : null
}

/**
 * Le lien de la page affichée vers la carte ; null : rien à allumer (pas de positions — mobile, ou
 * illisibles — et rien de trouvé).
 */
export function searchMapLink(response: SearchResponse | null, hoveredKey: string | null): SearchMapLink | null {
  if (!response?.positions) return null
  const withQuery = response.query !== ''
  const marks: SearchMapMark[] = []
  if (withQuery) {
    for (const account of response.accounts) {
      const mark = markOf(account, response)
      if (mark) marks.push(mark)
    }
  }
  const hoveredAccount = hoveredKey === null ? undefined : response.accounts.find((account) => account.id === hoveredKey)
  const hovered = hoveredAccount ? markOf(hoveredAccount, response) : null
  const rings = withQuery && showsSearchCommunities(response.list) ? [...new Set(response.communities.map((community) => community.id))] : []
  const lit = withQuery && (marks.length > 0 || rings.length > 0) ? [...new Set([...rings, ...marks.map((mark) => mark.community)])] : []
  return { version: response.positions.version, marks, hovered, lit, rings }
}

const sameMark = (a: SearchMapMark | null, b: SearchMapMark | null) =>
  a === b || (a !== null && b !== null && a.key === b.key && a.x === b.x && a.y === b.y && a.community === b.community && a.label === b.label)

const sameList = <T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean) => a.length === b.length && a.every((x, i) => same(x, b[i]))

/** Deux liens qui montrent la même chose : la carte ne redessine rien. */
export function sameSearchMapLink(a: SearchMapLink | null, b: SearchMapLink | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.version === b.version &&
    sameMark(a.hovered, b.hovered) &&
    sameList(a.marks, b.marks, sameMark) &&
    sameList(a.lit, b.lit, (x, y) => x === y) &&
    sameList(a.rings, b.rings, (x, y) => x === y)
  )
}
