import type { CommunityInfluencer, CommunityListCard } from '@/lib/types/community';
import type { DiscoverCardResponse, DiscoverInfluencer } from '@/lib/types/discover';
import { DISCOVER_SEARCH_LIMIT, DISCOVER_SEARCH_MAX, DISCOVER_SEARCH_MIN } from '@/lib/types/discover';
import type { CommunityCatalog } from './communities';
import { v3EntryTarget } from './entry';
import { V3_APP_COMMUNITY_PATH, V3_APP_PATH, V3_LANDING_PATH } from './routes';
import { matchCatalog, type CatalogMatch } from './search';
import type { UmamiEvent } from './umami';

/**
 * « Explorer incognito » (`/discover`, la carte v3 sans compte ; `docs/etat/ETAT_discover.md`) : les règles
 * pures de la page — ses adresses d'API, ses événements Umami, la recherche dans le catalogue, ce que la
 * fiche et la vue Liste partagées avec la carte connectée reçoivent.
 */

/** Les routes publiques de la page (jamais une route connectée sans session). */
export const DISCOVER_API = {
  names: (version: number) => `/api/discover/names?v=${version}`,
  card: (community: number, sub: string | null) => `/api/discover/card?community=${community}${sub ? `&sub=${sub}` : ''}`,
  cards: '/api/discover/cards',
  search: (query: string) => `/api/discover/search?q=${encodeURIComponent(query)}`,
  account: (version: number, key: string) => `/api/discover/account?v=${version}&key=${encodeURIComponent(key)}`,
  feed: (networks: string | null = null) => `/api/discover/feed${networks ? `?networks=${networks}` : ''}`,
  profile: (key: string) => `/api/discover/profile?key=${encodeURIComponent(key)}`,
} as const;

/**
 * Le composant carte est celui de l'app (`CommunityMap`, mode `public`) : ses événements `map_*` qui ont
 * un sens sans compte prennent le nom de la page (16/11, règle `v3-umami`) ; les autres ne
 * partent pas (le « @ », ⌖, Relations, le feed : absents de la page).
 */
const DISCOVER_MAP_EVENTS: Partial<Record<UmamiEvent, UmamiEvent>> = {
  map_level_map: 'discover_level_map',
  map_level_cluster: 'discover_level_cluster',
  map_level_network: 'discover_level_network',
  map_cluster_soon_click: 'discover_cluster_soon_click',
  map_view_map_click: 'discover_view_map_click',
  map_view_list_click: 'discover_view_list_click',
  map_list_see_map_click: 'discover_list_see_map_click',
  map_load_error: 'discover_load_error',
  map_load_retry: 'discover_load_retry',
  map_list_error: 'discover_list_error',
  map_list_retry: 'discover_list_retry',
  map_account_focus: 'discover_account_focus',
  map_account_missing: 'discover_account_missing',
};

/** Le nom de la page pour un événement de la carte ; null : il ne part pas. */
export function discoverMapEvent(event: UmamiEvent): UmamiEvent | null {
  return DISCOVER_MAP_EVENTS[event] ?? null;
}

/**
 * Un compte influent public, sous la forme qu'affiche la fiche de la carte connectée (une ligne de la
 * recherche). Rien ne s'ouvre au tap : ni carte de profil, ni suivi — les champs de relation et de suivi
 * sont vides.
 */
export function discoverInfluencerRow(influencer: DiscoverInfluencer, community: number): CommunityInfluencer {
  const identityId = influencer.key.startsWith('i:') ? influencer.key.slice(2) : null;
  return {
    id: influencer.key,
    identityId,
    handle: influencer.handle?.replace(/^@+/, '') ?? null,
    handleNetwork: influencer.handleNetwork ?? 'twitter',
    name: influencer.name,
    avatarUrl: influencer.avatarUrl,
    community,
    relation: null,
    level: null,
    networks: [],
    followers: influencer.followers,
    // Le badge d'une personne morale (08/12).
    ...(influencer.badge ? { badge: influencer.badge } : {}),
  };
}

/** Une carte de la vue Liste publique : ni part de mon réseau, ni rang, ni post. */
export function discoverListCard(card: DiscoverCardResponse): CommunityListCard {
  return {
    community: card.community,
    ...(card.sub ? { sub: card.sub } : {}),
    size: card.size,
    share: null,
    post: null,
    rank: null,
    influencers: card.influencers.map((influencer) => discoverInfluencerRow(influencer, card.community)),
  };
}

/** Par taille décroissante (la règle d'un membre sans réseau, C4), puis par numéro. */
export function sortBySize<T extends { community: number; size: number | null }>(cards: readonly T[]): T[] {
  return [...cards].sort((a, b) => (b.size ?? -1) - (a.size ?? -1) || a.community - b.community);
}

/** La saisie qui part à la recherche des personnes morales : bords et `@` retirés, 3 à 64 caractères ; null sinon. */
export function discoverQuery(raw: string): string | null {
  // eslint-disable-next-line no-control-regex -- un caractère de contrôle n'est jamais une saisie.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(raw)) return null;
  const query = raw.trim().replace(/^@+/, '').trim();
  const length = [...query].length;
  return length >= DISCOVER_SEARCH_MIN && length <= DISCOVER_SEARCH_MAX ? query : null;
}

/**
 * La recherche dans le catalogue, partagée avec la recherche de l'app (`matchCatalog`, `search.ts`) :
 * toutes les communautés et sous-communautés trouvées, sans plafond — `rankDiscoverCatalog` en garde 4.
 */
export type DiscoverCatalogMatch = CatalogMatch;
export function matchDiscoverCatalog(raw: string | null, catalog: CommunityCatalog | null): DiscoverCatalogMatch[] {
  return matchCatalog(raw, catalog, Number.POSITIVE_INFINITY);
}

/**
 * Le tri de la recherche de `/discover` (Fanny, 26/11) : **le nom le plus court d'abord** — le nom qui
 * s'affiche, compté en caractères ; à longueur égale, le plus grand `weightOf` (la taille d'une
 * communauté) ; puis l'ordre reçu (le tri est stable : pour les personnes morales, celui de la base).
 */
export function byShortestName<T>(items: readonly T[], nameOf: (item: T) => string, weightOf?: (item: T) => number | null): T[] {
  const length = (item: T) => [...nameOf(item).trim()].length;
  return [...items].sort((a, b) => length(a) - length(b) || (weightOf ? (weightOf(b) ?? -1) - (weightOf(a) ?? -1) : 0));
}

/**
 * La liste des communautés et sous-communautés de la recherche de `/discover` (26/11) : 4 au plus
 * (`DISCOVER_SEARCH_LIMIT`), le nom affiché le plus court d'abord, à longueur égale la plus grande.
 * `nameOf` : le nom dans la langue de la page (`useCommunities`) ; `sizeOf` : sa taille, null si inconnue.
 */
export function rankDiscoverCatalog(
  raw: string | null,
  catalog: CommunityCatalog | null,
  nameOf: (match: DiscoverCatalogMatch) => string | null,
  sizeOf: (match: DiscoverCatalogMatch) => number | null,
  limit = DISCOVER_SEARCH_LIMIT,
): DiscoverCatalogMatch[] {
  const named = matchDiscoverCatalog(raw, catalog).filter((match) => nameOf(match));
  return byShortestName(named, (match) => nameOf(match) ?? '', sizeOf).slice(0, limit);
}

/**
 * Les comptes de la recherche de `/discover` (26/11 : personnes morales et membres visibles), triés par le service après les noms des
 * membres (`withMemberNames`) : 4 au plus, le nom affiché le plus court d'abord ; à longueur égale,
 * l'ordre de la base (142, 166 : un nom qui commence par la saisie, puis le degré du nœud).
 */
export function rankDiscoverAccounts<T extends { name: string }>(accounts: readonly T[], limit = DISCOVER_SEARCH_LIMIT): T[] {
  return byShortestName(accounts, (account) => account.name).slice(0, limit);
}

/**
 * Qui voit `/discover` : sans session, la page (null) ; sinon l'aiguillage du v3 (`v3EntryTarget`, règle
 * `v3-parcours`) — un membre onboardé, sa carte (`/app/communaute`, pas la fin de l'onboarding) ; une session
 * pas encore onboardée, son onboarding.
 */
export function discoverEntryRedirect(user: { has_onboarded?: boolean | null } | null | undefined): string | null {
  const target = v3EntryTarget(user);
  if (target === V3_LANDING_PATH) return null;
  return target === V3_APP_PATH ? V3_APP_COMMUNITY_PATH : target;
}
