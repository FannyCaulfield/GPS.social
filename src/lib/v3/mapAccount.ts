/**
 * « Voir sur la carte → » d'une carte de profil (04/11) : les règles pures, partagées par la
 * carte de profil (`ProfileSheet`), la page de la carte (`MapScreen`) et la carte (`CommunityMap`).
 *
 * Qui a le bouton se décide côté serveur (GET /api/graph/v3/map/account, migration 118 : visible
 * sur le graphe ou personne morale, avec une place dans la version en cours) : l'écran ne déduit
 * rien, il évite seulement une lecture qui ne peut pas répondre oui (carte sans communauté).
 */
import type { GraphMapAccountResponse, GraphMapName } from '@/lib/types/graphMap'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'
import type { ApiResult } from '@/lib/v3/apiRequest'
import { V3_APP_COMMUNITY_PATH, V3_MAP_ACCOUNT_PARAM } from '@/lib/v3/routes'
import type { ProfileSource } from '@/lib/v3/umami'

/** La route de la position d'un compte, pour une version. */
export function mapAccountUrl(version: number, key: string, options: { mine?: boolean } = {}): string {
  // Desktop, la carte de profil du panneau : mes relations mutuelles aussi (09/11 ; 10/11, 128).
  return `/api/graph/v3/map/account?v=${version}&key=${encodeURIComponent(key)}${options.mine ? '&mine=1' : ''}`
}

/** La carte des communautés sur ce compte. */
export function mapAccountHref(key: string): string {
  return `${V3_APP_COMMUNITY_PATH}?${V3_MAP_ACCOUNT_PARAM}=${encodeURIComponent(key)}`
}

/**
 * La clé dont la carte de profil demande la position, ou null (pas de lecture, pas de bouton) :
 * une carte ouverte depuis la carte elle-même (04/11 : on y est déjà), une vitrine (sans
 * `source`), un catalogue illisible (sans version), une carte sans communauté (consentement feed
 * seul, relation non visible sur le graphe, compte hors graphe : la route dirait non), une clé
 * qui n'est ni `i:` ni `x:`.
 *
 * Desktop (DK3, `inPanel`) : la carte de profil du panneau de l'accueil lit la position pour poser
 * sa balise sur la carte — aussi pour une carte ouverte depuis la carte (pas de bouton).
 */
export function profileMapKey(
  item: { id: string; community: number | null } | null,
  source: ProfileSource | undefined,
  version: number | null,
  inPanel = false,
): string | null {
  if (!item || source === undefined || (source === 'map' && !inPanel) || version === null) return null
  // Dans le panneau (desktop), sans communauté aussi : une de mes relations non visible sur le graphe a
  // sa place pour moi (`mine=1`) ; la route en décide.
  if ((item.community === null && !inPanel) || !SEARCH_PERSON_KEY_PATTERN.test(item.id)) return null
  return item.id
}

/**
 * Le compte placé, ou null : une réponse en erreur (404 : pas de place ; 429, 503…), d'une autre
 * version que celle qu'on a en main (d'autres positions), ou d'une autre clé.
 */
export function mapAccountFrom(result: ApiResult<GraphMapAccountResponse>, version: number, key: string): GraphMapName | null {
  if (!result.ok || result.data.version?.id !== version) return null
  const account = result.data.account
  return account && account.key === key ? account : null
}

/** `?account=` de la page de la carte : une clé de carte de profil, ignorée quand une fiche est ouverte. */
export function mapAccountParam(raw: string | string[] | undefined, community: number | null): string | null {
  return community === null && typeof raw === 'string' && SEARCH_PERSON_KEY_PATTERN.test(raw) ? raw : null
}
