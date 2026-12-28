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
 * Les disques de `map/clusters` manquent-ils tous (085 pas appliquée) ? Alors seulement la réponse est
 * provisoire et ne se garde que quelques minutes. Quelques disques estimés sont un état durable : une
 * sous-communauté sans nom n'a pas de ligne dans `graph.sub_communities`, donc pas de disque (4.18 et 4.20
 * en prod : la réponse, gardée 5 min, se recalculait en 1,6 s à presque chaque lecture, 25/12).
 * `>=` : `estimated` compte aussi les communautés masquées, retirées de `clusters`.
 */
export function clusterDiscsMissing(response: { clusters: readonly unknown[]; estimated: number }): boolean {
  return response.estimated > 0 && response.estimated >= response.clusters.length
}

/**
 * Le degré des nœuds (`&deg=bm`, 199) : une réponse au degré Twitter faute de 199 ne se garde pas sous
 * l'URL du degré Bluesky + Mastodon — sinon nginx la servirait 7 jours après l'application de 199.
 */
export function degreeCacheControl(requested: 'twitter' | 'bm', served: 'twitter' | 'bm' | undefined, cacheControl: string): string {
  return requested === (served ?? 'twitter') ? cacheControl : OTHER_VERSION_CACHE_CONTROL
}
