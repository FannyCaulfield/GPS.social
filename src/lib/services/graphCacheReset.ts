import { redis } from '@/lib/redis'

/**
 * Le bouton de dev des Réglages (`DEV_CACHE_RESET=on`) : vide dans Redis les caches de la carte
 * et de ce qui dépend du graphe, pour voir tout de suite une version rechargée en base (vu le
 * 21/10 : L2 remplacée par LC2 dans la même table, la beta servait encore L2).
 *
 * Ne touche PAS au cache de nginx ni à celui du navigateur (tuiles, communautés, fond : rangés
 * par URL, `?v=<graph.versions.id>`) : depuis la migration 092, chaque bascule donne un nouvel id,
 * donc de nouvelles URL ; ce bouton sert pour le reste (version en cours gardée 5 min, catalogue
 * 1 h, fond 24 h, cartes et feed par personne).
 *
 * Seulement des caches du v3, rangés par version du graphe. Jamais les clés de l'ancien front
 * (`graph:labels:*`, `graph:nodes:version`, `graph:node-type-*` : des états, pas des caches).
 */
export const GRAPH_CACHE_PATTERNS = [
  'graph:map:*',                         // version en cours, communautés, clusters, fond, noms, ma position
  'graph:catalog*',                      // catalogue des communautés (communityCatalogService)
  'graph:followers-communities:*',       // Relations : communautés de mes followers
  'graph:followers-sub-communities:*',
  'community:top_post:*',                // fiche de communauté
  'community:cards:*',
  'feed:community:*',                    // ma communauté pour le feed
  'search:community_sizes:*',            // tailles des communautés de la recherche
] as const

/** Vrai si le drapeau du serveur ouvre le bouton (lu à chaque appel : pas de rebuild). */
export function graphCacheResetEnabled(): boolean {
  return process.env.DEV_CACHE_RESET === 'on'
}

/** Efface les clés de chaque motif ; rend le total effacé. Lève si Redis est en panne. */
export async function resetGraphCaches(): Promise<{ deleted: number; byPattern: Record<string, number> }> {
  const byPattern: Record<string, number> = {}
  let deleted = 0
  for (const pattern of GRAPH_CACHE_PATTERNS) {
    const n = await redis.deleteByPattern(pattern)
    byPattern[pattern] = n
    deleted += n
  }
  return { deleted, byPattern }
}
