/**
 * Cache des routes publiques de la carte v3 rangées par version (`?v=<graph.versions.id>`) :
 * `communities`, `map/base`, `map/clusters`, `map/tiles`.
 *
 * Elles servent toujours la version EN COURS. Leur réponse ne se garde longtemps (navigateur et
 * nginx) que sous l'URL de cette version : demandée avec un autre `v` (une page restée sur une
 * ancienne version, ou un numéro pas encore attribué), la réponse part en `no-store`. Sinon un
 * numéro à venir serait gardé avec le graphe d'aujourd'hui et servi après la bascule. L'écran sait
 * déjà quoi faire d'une réponse d'une autre version (il lit son numéro).
 */
export const OTHER_VERSION_CACHE_CONTROL = 'no-store'

/** L'en-tête de cache d'une réponse de la version `servedVersionId`, demandée avec `requested`. */
export function versionedCacheControl(requested: string | null, servedVersionId: number, cacheControl: string): string {
  return requested === String(servedVersionId) ? cacheControl : OTHER_VERSION_CACHE_CONTROL
}

/**
 * Le degré des nœuds (`&deg=bm`, 199) : une réponse au degré Twitter faute de 199 ne se garde pas sous
 * l'URL du degré Bluesky + Mastodon — sinon nginx la servirait 7 jours après l'application de 199.
 */
export function degreeCacheControl(requested: 'twitter' | 'bm', served: 'twitter' | 'bm' | undefined, cacheControl: string): string {
  return requested === (served ?? 'twitter') ? cacheControl : OTHER_VERSION_CACHE_CONTROL
}
