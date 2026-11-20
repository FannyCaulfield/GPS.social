import { SUB_COMMUNITY_KEY_PATTERN, V3_COMMUNITY_PARAM, V3_MAP_FOCUS_PARAM, V3_SUB_COMMUNITY_PARAM } from './routes'

/**
 * Les paramètres de l'adresse de la carte des communautés, lus par la page (`MapScreen`, serveur) et,
 * sur desktop, par la carte du layout de `/app` (DK5, `useSearchParams`) : une seule lecture des deux
 * côtés. La validation contre la version (catalogue, sous-communautés) est faite par l'appelant.
 */
type Params = Record<string, string | string[] | undefined> | URLSearchParams

function read(params: Params, name: string): string | string[] | undefined {
  return params instanceof URLSearchParams ? (params.get(name) ?? undefined) : params[name]
}

/** `?community=<numéro>` : un entier positif, sinon null. */
export function communityParam(params: Params): number | null {
  const raw = read(params, V3_COMMUNITY_PARAM)
  return typeof raw === 'string' && /^\d{1,4}$/.test(raw) ? Number(raw) : null
}

/** `&sub=<C.k>` (C5) : une clé de sous-communauté de la communauté ouverte, sinon null. */
export function subCommunityParam(params: Params, community: number | null): string | null {
  const raw = read(params, V3_SUB_COMMUNITY_PARAM)
  return community !== null && typeof raw === 'string' && SUB_COMMUNITY_KEY_PATTERN.test(raw) && raw.split('.')[0] === String(community)
    ? raw
    : null
}

/**
 * `?focus=<C.k>` (03/11) : la sous-communauté sur laquelle cadrer la carte, sans fiche
 * (« Voir sur la carte → » d'une carte de profil) ; ignoré quand une fiche est ouverte.
 */
export function focusSubParam(params: Params, community: number | null): string | null {
  const raw = read(params, V3_MAP_FOCUS_PARAM)
  return community === null && typeof raw === 'string' && SUB_COMMUNITY_KEY_PATTERN.test(raw) ? raw : null
}
