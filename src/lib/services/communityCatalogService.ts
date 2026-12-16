/**
 * Le catalogue des communautés de la version en cours du graphe (C6, migration 076) : numéros,
 * noms fr et en, teintes ; depuis C5, les noms des sous-communautés (081). Lu par le layout de
 * l'app (tous les écrans, `CommunitiesProvider`), par les routes qui reçoivent un numéro (fiche,
 * Feeds) et par la recherche (noms dans les deux langues).
 *
 * Cache : 1 h dans Redis, une clé PAR VERSION (`graph:catalog3:<version>` depuis les communautés
 * masquées, 159 ; `graph:catalog2:` depuis les sous-communautés, C5 ; `graph:catalog:` avant,
 * `graph:communities:` avant les noms courts : les anciennes formes ne sont plus relues) — un nouveau graphe a
 * une autre clé ; un nom corrigé en base pour la version en cours se voit en 1 h au plus. La version
 * vient de `graphMapService.currentVersion` (5 min). Redis en panne : on relit la base.
 *
 * Jamais bloquant : base en échec ou 076 pas appliquée → null (les écrans s'affichent sans noms ni
 * couleurs de communauté, avec un avertissement au journal).
 */
import logger from '@/lib/log_utils'
import { processMemo } from '@/lib/processMemo'
import { redis } from '@/lib/redis'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'
import { graphMapService } from '@/lib/services/graphMapService'
import type { CommunityCatalog } from '@/lib/v3/communities'

const CATALOG_TTL_SECONDS = 3600
/** Le catalogue d'une version, 10 s par processus (`processMemo`). */
const catalogMemo = processMemo<CommunityCatalog | undefined>({ ttlMs: 10_000, maxEntries: 4 })
export const communityCatalogKey = (version: number) => `graph:catalog3:${version}`

/** Une entrée de cache gardée seulement si elle a la forme attendue. */
export function parseCatalog(raw: string | null): CommunityCatalog | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as CommunityCatalog
    const valid =
      value &&
      Number.isInteger(value.version) &&
      Array.isArray(value.communities) &&
      value.communities.length > 0 &&
      value.communities.every(
        (c) =>
          Number.isInteger(c.id) &&
          typeof c.name?.fr === 'string' &&
          typeof c.name?.en === 'string' &&
          (c.description == null || (typeof c.description.fr === 'string' && typeof c.description.en === 'string')) &&
          (c.hue === null || Number.isInteger(c.hue)),
      ) &&
      (value.subCommunities === undefined ||
        (Array.isArray(value.subCommunities) &&
          value.subCommunities.every(
            (sub) =>
              typeof sub.key === 'string' &&
              Number.isInteger(sub.community) &&
              typeof sub.name?.fr === 'string' &&
              typeof sub.name?.en === 'string',
          ))) &&
      (value.hidden === undefined || (Array.isArray(value.hidden) && value.hidden.every((id) => Number.isInteger(id))))
    return valid ? value : null
  } catch {
    return null
  }
}

async function readCache(key: string): Promise<string | null> {
  try {
    return await redis.get(key)
  } catch {
    return null
  }
}

export const communityCatalogService = {
  /** Le catalogue de la version en cours ; null si illisible (jamais d'exception). */
  async current(): Promise<CommunityCatalog | null> {
    try {
      const version = await graphMapService.currentVersion()
      if (version) {
        // Déjà lu et vérifié dans ce processus il y a moins de 10 s (charge, piste 15) : le layout,
        // la page et les services le relisaient chacun dans Redis, et le reparsaient.
        const kept = await catalogMemo.get(String(version.id), async () => {
          const cached = parseCatalog(await readCache(communityCatalogKey(version.id)))
          return cached && cached.version === version.id ? cached : undefined
        })
        if (kept) return kept
      }
      const catalog = await pgGraphMapRepository.communityCatalog()
      if (catalog && catalog.communities.length > 0) {
        try {
          await redis.set(communityCatalogKey(catalog.version), JSON.stringify(catalog), CATALOG_TTL_SECONDS)
        } catch {
          // Redis en panne : la base répondra la prochaine fois.
        }
        return catalog
      }
      logger.logWarning('Service', 'communityCatalogService.current', 'No community catalog for the current graph version', 'system')
      return null
    } catch (error) {
      logger.logWarning('Service', 'communityCatalogService.current', 'Community catalog unavailable', 'system', {
        reason: error instanceof Error ? error.message : String(error),
      })
      return null
    }
  },

  /**
   * Les numéros masqués de la version en cours (159). Catalogue illisible : aucun (les écrans
   * s'affichent alors sans noms ni couleurs de communauté, la bulle d'une masquée resterait sans nom).
   */
  async hidden(): Promise<ReadonlySet<number>> {
    const catalog = await this.current()
    return new Set(catalog?.hidden ?? [])
  },

  /** Ce numéro est-il une communauté de la version en cours ? Faux si le catalogue est illisible. */
  async has(community: number): Promise<boolean> {
    const catalog = await this.current()
    return Boolean(catalog?.communities.some((c) => c.id === community))
  },
}
