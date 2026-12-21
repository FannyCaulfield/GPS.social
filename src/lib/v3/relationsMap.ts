import { MAP_RELATION_MODAL_ROWS } from '@/lib/types/graphMap'
import { toMapSpace, type MapStretch } from './map/frame'

/**
 * Desktop, DK5 (Relations dans le panneau, esquisse D8 `146:8573` ; `docs/etat/ETAT_desktop.md`) :
 * les règles pures de la carte de l'écran Relations — la part de mes relations par bulle, la modale
 * « Vos relations dans <nom> » et ses points.
 */

/** Les premières lignes de la modale (D8 en dessine quatre). */
export const RELATIONS_MODAL_ROWS = MAP_RELATION_MODAL_ROWS

/**
 * Ce que la carte allume pour l'onglet ouvert de Relations (06/11 et 09/11) : Suivi = mes
 * abonnements, Vous suit = mes abonnés, Lien mutuel = les deux, À suivre = les personnes à suivre
 * (125).
 */
export type RelationsMapTab = 'following' | 'followers' | 'mutual' | 'to_follow'

export function relationsMapTab(tab: string | null | undefined): RelationsMapTab | null {
  return tab === 'following' || tab === 'followers' || tab === 'mutual' || tab === 'to_follow' ? tab : null
}

/**
 * La part de mes relations par communauté et par sous-communauté, pour l'onglet (Vous suit : 046, 084 ;
 * Suivi, Lien mutuel : 123 ; À suivre : 125), en cache côté serveur.
 */
export function relationsSharesUrl(versionId: number, tab: RelationsMapTab = 'followers'): string {
  return `/api/graph/v3/map/relations?v=${versionId}&tab=${tab}`
}

/** Les points de l'onglet (123), 20 000 au plus, les plus gros degrés d'abord. */
export function relationsTabPointsUrl(versionId: number, tab: RelationsMapTab): string {
  return `/api/graph/v3/map/relations/tab-points?v=${versionId}&tab=${tab}`
}

/**
 * Les points d'une bulle, tous : mes abonnés (122) ; un autre onglet (129, 10/11 : la modale suit
 * l'onglet ouvert), ses personnes. Vous suit garde l'adresse d'avant (sans `tab`).
 */
export function relationsPointsUrl(versionId: number, community: number, sub: string | null, tab: RelationsMapTab = 'followers'): string {
  return `/api/graph/v3/map/relations/points?v=${versionId}&community=${community}${sub ? `&sub=${sub}` : ''}${tab === 'followers' ? '' : `&tab=${tab}`}`
}

/**
 * Les premières lignes de la modale (128, 129, 10/11) : les personnes de l'onglet ouvert dans la
 * bulle qui ont consenti ou qui sont mutuelles, les plus influentes d'abord — une relation seule non
 * consentante n'y est jamais (point anonyme). Le filtre est en base.
 */
export function relationsModalRowsUrl(versionId: number, community: number, sub: string | null, tab: RelationsMapTab = 'followers'): string {
  return `/api/graph/v3/map/relations/rows?v=${versionId}&community=${community}${sub ? `&sub=${sub}` : ''}&tab=${tab}`
}

/** « Voir les N dans le panneau → » : seule la liste Vous suit sait se filtrer par bulle (10/11, « A »). */
export function relationsModalSeesAll(tab: RelationsMapTab): boolean {
  return tab === 'followers'
}

/**
 * Les points rendus à plat par la route ([x0, y0, f0, x1, y1, f1…], coordonnées du graphe, f = 1
 * retrouvé) → deux tableaux à plat dans l'espace de la carte (tournée d'un quart de tour,
 * `toMapSpace`), prêts pour deck.gl sans un objet par point (jusqu'à des dizaines de milliers).
 * Un triplet incomplet ou non numérique est sauté.
 */
export function splitRelationPoints(flat: readonly number[], stretch: MapStretch = 1): { found: Float32Array; missing: Float32Array } {
  let foundCount = 0
  let missingCount = 0
  const n = Math.floor(flat.length / 3)
  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(flat[3 * i]) || !Number.isFinite(flat[3 * i + 1])) continue
    if (flat[3 * i + 2] === 1) foundCount += 1
    else missingCount += 1
  }
  const found = new Float32Array(foundCount * 2)
  const missing = new Float32Array(missingCount * 2)
  let f = 0
  let m = 0
  for (let i = 0; i < n; i += 1) {
    const x = flat[3 * i]
    const y = flat[3 * i + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const [mx, my] = toMapSpace(x, y, stretch)
    if (flat[3 * i + 2] === 1) {
      found[f++] = mx
      found[f++] = my
    } else {
      missing[m++] = mx
      missing[m++] = my
    }
  }
  return { found, missing }
}

/** Une clé stable d'une modale (onglet, communauté, sous-communauté) : un autre onglet, une autre lecture. */
export function relationsModalKey(target: { community: number; sub: string | null } | null, tab: RelationsMapTab = 'followers'): string {
  return target ? `${tab}:${target.community}:${target.sub ?? ''}` : ''
}
