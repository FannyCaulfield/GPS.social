/**
 * La carte v3 : version en cours du graphe et communautés (C1) ; fond, tuiles, noms, ma position
 * et mes relations (C2) ; avec le cache Redis.
 *
 * - la version en cours : 5 minutes dans Redis (un changement de version se voit en 5 minutes au
 *   plus) ; lue par les pages de la carte (URL de la route, « MÀJ du … ») ;
 * - les communautés : 24 h dans Redis, clé PAR VERSION — une version ne change pas, une nouvelle
 *   version a une autre clé. Redis en panne : on relit la base.
 * - le fond (C2) : 24 h, clé par version, comme les communautés ;
 * - les sous-communautés (C5) : 24 h, clé par version et révision de la géométrie,
 *   comme les communautés (trois parcours de la table au premier appel d'une version) ; 5 min
 *   seulement si un disque est estimé (085 pas encore appliquée : la réponse se corrige seule) ;
 * - les tuiles (C2) : PAS dans Redis (des milliers de clés de 200 Ko) : l'index (x, y) (073), le
 *   cache du navigateur et de nginx (version dans l'URL) suffisent ;
 * - les noms (C2) : 5 minutes, une clé par version pour tout le monde — un retrait de consentement
 *   disparaît en 5 minutes au plus (14/10) ; jamais dans un cache HTTP. Le nom d'un membre
 *   est celui de son identité (102 ; 29/10), sauf « séparément » : un changement dans ses
 *   Réglages se voit aussi en 5 minutes au plus ;
 * - ma position et mes relations (C2) : 30 minutes, une clé par personne et par version (choix de
 *   la session, 15/10 : le plus gros réseau coûte 2,8 s au premier appel ; une position bouge
 *   rarement) — une relation retrouvée entre-temps reste grise 30 minutes au plus ; jamais dans un
 *   cache HTTP. La première lecture, à la fin de l'onboarding, se fait sous l'overlay de position.
 * - la position d'un compte (« Voir sur la carte → », 04/11) : PAS dans Redis, une lecture par
 *   l'index de la vue, consentement relu à chaque appel ;
 * - le « @ » (C3) : PAS dans Redis — statuts de suivi et consentement relus à chaque appel, et la
 *   moitié des comptes est tirée au hasard à chaque fois ; le quota du jour est tenu par la route.
 */
import { ApiError } from '@/lib/api-errors'
import logger from '@/lib/log_utils'
import { processMemo } from '@/lib/processMemo'
import { redis } from '@/lib/redis'
import { readShared, SharedCacheBusyError, type SharedCacheOptions } from '@/lib/sharedCache'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'
import { pgViewerCommunityRepository } from '@/lib/repositories/graph/pg-viewer-community-repository'
import { clusterDiscsMissing } from '@/lib/services/graphVersionCache'
import { mapMeKey, memberJobsFingerprint } from '@/lib/services/memberPlaceCache'
import { memberIdentitiesByIdentityOf } from '@/lib/services/memberIdentityService'
import { shownIdentity } from '@/lib/v3/memberIdentity'
import { feedPositionRequests, searchPositionRequests, toFeedAuthorPositions, type FeedPositionRequest } from '@/lib/v3/feedAuthorPositions'
import type { FeedAuthorPositions, FeedPost } from '@/lib/types/feed'
import type {
  GraphMapAccountResponse,
  GraphMapBaseResponse,
  GraphMapClustersResponse,
  GraphMapCommunitiesResponse,
  GraphMapMeResponse,
  GraphMapName,
  GraphMapNamesResponse,
  GraphMapScreenResponse,
  GraphMapTileResponse,
  MapDegreeSource,
  GraphVersion,
} from '@/lib/types/graphMap'
import { MAP_CLUSTERS_REVISION, MAP_COMMUNITIES_REVISION, MAP_NODES_REVISION } from '@/lib/types/graphMap'

/**
 * Les communautés masquées de la version en cours (159), lues dans le catalogue. Import à la demande :
 * le catalogue lit lui-même `graphMapService.currentVersion` (dépendance circulaire sinon). Catalogue
 * illisible : aucune.
 */
async function hiddenCommunities(): Promise<ReadonlySet<number>> {
  try {
    const { communityCatalogService } = await import('@/lib/services/communityCatalogService')
    return await communityCatalogService.hidden()
  } catch {
    return new Set()
  }
}

/**
 * La place des comptes sans ceux d'une communauté masquée (159 ; Fanny, 05/12) : le feed et la
 * recherche ne les allument plus sur la carte, où ils ne sont plus des points. Le post et la ligne
 * de la recherche restent (« Mes abonnements », mes relations).
 */
async function withoutHiddenPlaces(positions: FeedAuthorPositions | null): Promise<FeedAuthorPositions | null> {
  if (!positions) return positions
  const hidden = await hiddenCommunities()
  if (hidden.size === 0) return positions
  const authors = Object.fromEntries(Object.entries(positions.authors).filter(([, place]) => !hidden.has(place.community)))
  return { ...positions, authors }
}

const VERSION_KEY = 'graph:map:current_version'
const VERSION_TTL_SECONDS = 300
/** La version déjà lue, 10 s par processus (`processMemo`) : un changement de version s'y voit 10 s plus tard au plus. */
const versionMemo = processMemo<GraphVersion | null | undefined>({ ttlMs: 10_000, maxEntries: 1 })
const COMMUNITIES_TTL_SECONDS = 24 * 3600
const communitiesKey = (version: number) => `graph:map:communities:${version}:r${MAP_COMMUNITIES_REVISION}`
const CLUSTERS_TTL_SECONDS = 24 * 3600
const CLUSTERS_ESTIMATED_TTL_SECONDS = 300
const clustersKey = (version: number) => `graph:map:clusters:${version}:r${MAP_CLUSTERS_REVISION}`
const BASE_TTL_SECONDS = 24 * 3600
const baseKey = (version: number, degree: MapDegreeSource = 'twitter') =>
  `graph:map:base:${version}:r${MAP_NODES_REVISION}${degree === 'bm' ? ':bm' : ''}`
const NAMES_TTL_SECONDS = 300
const namesKey = (version: number) => `graph:map:names:${version}`
const ME_TTL_SECONDS = 1800
// Ma position : clé, révision de la règle (r3 = 185) et empreinte des jobs dans `memberPlaceCache`.

/** Requête annulée par statement_timeout. */
const PG_QUERY_CANCELED = '57014'

function parseVersion(raw: string | null): GraphVersion | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<GraphVersion>
    return Number.isInteger(value.id) && typeof value.calculatedAt === 'string'
      ? { id: value.id as number, calculatedAt: value.calculatedAt }
      : null
  } catch {
    return null
  }
}

function parseCommunities(raw: string | null): GraphMapCommunitiesResponse | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as GraphMapCommunitiesResponse
    return value && parseVersion(JSON.stringify(value.version)) && Array.isArray(value.communities) ? value : null
  } catch {
    return null
  }
}

/** Une réponse en cache, gardée seulement si elle porte une version et le champ attendu. */
function parseCached<T extends { version: GraphVersion }>(raw: string | null, field: keyof T): T | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as T
    return value && parseVersion(JSON.stringify(value.version)) && Array.isArray(value[field]) ? value : null
  } catch {
    return null
  }
}

/** 57014 (statement_timeout) → 503, le reste remonte. */
async function capped<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === PG_QUERY_CANCELED) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', `${what} took too long`)
    }
    throw error
  }
}

async function readCache(key: string): Promise<string | null> {
  try {
    return await redis.get(key)
  } catch {
    return null
  }
}

async function writeCache(key: string, value: unknown, ttl: number): Promise<void> {
  try {
    await redis.set(key, JSON.stringify(value), ttl)
  } catch {
    // Redis en panne : la base répondra la prochaine fois.
  }
}

/**
 * Les sous-communautés (3 s) et les noms (1 s) sont communs à tout le monde et gardés quelques minutes :
 * à l'expiration, chaque lecture en cours relançait le calcul (test de charge du 14/12 : une dizaine à la
 * fois). Calculés UNE fois par expiration, tous processus confondus (`readShared`). Plus long que le délai
 * de la requête (10 s) ; une lecture qui attend plus longtemps rend 503, comme un délai dépassé.
 */
const MAP_SHARED_LOCK: SharedCacheOptions = { lockSeconds: 20, waitMs: 12_000 }

/** Un calcul qu'on ne garde pas sous cette clé (aucune version, ou une autre version entre-temps). */
class NotShared<T> {
  constructor(readonly value: T) {}
}

async function sharedMapRead<T extends { version: GraphVersion }>(
  version: GraphVersion,
  keyOf: (version: number) => string,
  ttlOf: (value: T) => number,
  parse: (raw: string | null) => T | null,
  compute: () => Promise<T | null>,
): Promise<T | null> {
  const key = keyOf(version.id)
  try {
    const raw = await readShared(key, (text) => ttlOf(JSON.parse(text) as T), async () => {
      const value = await compute()
      if (!value || value.version.id !== version.id) {
        if (value) await writeCache(keyOf(value.version.id), value, ttlOf(value))
        throw new NotShared(value)
      }
      return JSON.stringify(value)
    }, MAP_SHARED_LOCK)
    const parsed = parse(raw)
    if (parsed) return parsed
    // Entrée illisible : effacée, et la base répond pour cette lecture.
    await redis.del(key).catch(() => undefined)
    return await compute()
  } catch (error) {
    if (error instanceof NotShared) return error.value as T | null
    if (error instanceof SharedCacheBusyError) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Graph map still being computed')
    throw error
  }
}

/**
 * Les noms de la carte, celui d'un membre remplacé par son identité (102), sauf « séparément », avec
 * sa photo (DK3 : l'infobulle d'un nom ; une personne morale n'en a pas, l'initiale s'affiche). Une
 * lecture pour tous les noms ; jamais bloquant (sans 102 : les noms de network.map_names).
 */
export async function withMemberNames<T extends { key: string; name: string | null; avatarUrl?: string | null }>(names: T[]): Promise<T[]> {
  const identityOf = (key: string) => (key.startsWith('i:') ? key.slice(2) : null)
  const identities = await memberIdentitiesByIdentityOf('system', names.map(name => identityOf(name.key)), 'graphMapService.names', { badges: false })
  if (identities.size === 0) return names
  return names.map(name => {
    const id = identityOf(name.key)
    const identity = shownIdentity(id ? identities.get(id) : null)
    return identity ? { ...name, name: identity.name, avatarUrl: identity.avatarUrl } : name
  })
}

/**
 * La carte « Vous êtes ici » (04/12) : la sous-communauté de mon nœud, seulement quand « Vous » EST
 * ce nœud (`source: node`) — mon compte X lié, ou la personne morale dont j'ai lié le compte (185,
 * `network.member_place`, la même lecture que la position), gardée si elle est de la communauté de
 * « Vous ». Un membre posé d'après ses abonnements (`median`) n'en a pas (Fanny, 04/12 et 08/12).
 * Une lecture en échec : sans sous-communauté, la réponse part quand même.
 */
async function withOwnSub(userId: string, response: GraphMapMeResponse): Promise<GraphMapMeResponse> {
  const position = response.position
  if (position?.source !== 'node' || position.community === null) return response
  try {
    const place = await pgViewerCommunityRepository.memberPlace(userId)
    const sub = place && place.source !== 'median' && place.community === position.community
      && place.sub?.split('.')[0] === String(place.community) ? place.sub : null
    return { ...response, sub }
  } catch {
    // Déjà au journal par le dépôt.
    return response
  }
}

export const graphMapService = {
  /**
   * La version en cours. Jamais bloquant : null si la base ne répond pas ou si 071 n'est pas
   * appliquée (la carte affiche alors son état d'erreur, le reste de la page s'affiche).
   */
  async currentVersion(): Promise<GraphVersion | null> {
    // Lue plusieurs fois par page (layout, page, services) : 10 s dans la mémoire du processus
    // (charge, piste 15), par-dessus les 5 min de Redis.
    return versionMemo.get('current', async () => {
      const cached = parseVersion(await readCache(VERSION_KEY))
      if (cached) return cached
      try {
        const version = await pgGraphMapRepository.currentVersion()
        if (version) await writeCache(VERSION_KEY, version, VERSION_TTL_SECONDS)
        return version
      } catch (error) {
        logger.logWarning('Service', 'graphMapService.currentVersion', 'Graph version unavailable', 'system',
          { reason: error instanceof Error ? error.message : String(error) })
        // Pas gardée : la prochaine lecture retente.
        return undefined
      }
    }).then((version) => version ?? null)
  },

  /**
   * Les communautés de la version en cours que l'app montre : sans les masquées (159, le catalogue).
   * Lu par la route des bulles, les vues Liste (`/app`, `/discover`). null : aucune version en cours.
   */
  async communities(): Promise<GraphMapCommunitiesResponse | null> {
    const [response, hidden] = await Promise.all([this.allCommunities(), hiddenCommunities()])
    if (!response || hidden.size === 0) return response
    return { ...response, communities: response.communities.filter((c) => !hidden.has(c.id)) }
  },

  /**
   * Toutes les communautés de la version en cours, masquées comprises (le total des comptes de la
   * carte de `/discover` : leurs comptes restent des points). null : aucune version en cours.
   * 503 ERR_SRV_UNAVAILABLE si le GROUP BY dépasse son plafond.
   */
  async allCommunities(): Promise<GraphMapCommunitiesResponse | null> {
    const version = await this.currentVersion()
    if (version) {
      const cached = parseCommunities(await readCache(communitiesKey(version.id)))
      if (cached) return cached
    }

    let response: GraphMapCommunitiesResponse | null
    try {
      response = await pgGraphMapRepository.communities()
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_QUERY_CANCELED) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Graph communities took too long')
      }
      throw error
    }
    if (response) await writeCache(communitiesKey(response.version.id), response, COMMUNITIES_TTL_SECONDS)
    return response
  },

  /**
   * Les sous-communautés de la version en cours (C5), sans celles des communautés masquées (159).
   * null : aucune version en cours ; `clusters` vide : la version n'a pas de sous-communautés.
   * 503 au-delà du plafond.
   */
  async clusters(): Promise<GraphMapClustersResponse | null> {
    const [response, hidden] = await Promise.all([this.allClusters(), hiddenCommunities()])
    if (!response || hidden.size === 0) return response
    return { ...response, clusters: response.clusters.filter((c) => !hidden.has(c.community)) }
  },

  /** Toutes les sous-communautés de la version en cours, masquées comprises (Redis, 24 h). */
  async allClusters(): Promise<GraphMapClustersResponse | null> {
    const version = await this.currentVersion()
    const ttl = (response: GraphMapClustersResponse) => (clusterDiscsMissing(response) ? CLUSTERS_ESTIMATED_TTL_SECONDS : CLUSTERS_TTL_SECONDS)
    const compute = () => capped('Graph map clusters', () => pgGraphMapRepository.clusters())
    if (!version) {
      const response = await compute()
      if (response) await writeCache(clustersKey(response.version.id), response, ttl(response))
      return response
    }
    return sharedMapRead(version, clustersKey, ttl, (raw) => {
      const cached = parseCached<GraphMapClustersResponse>(raw, 'clusters')
      return cached && Number.isInteger(cached.estimated) ? cached : null
    }, compute)
  },

  /**
   * Le fond de la version en cours, au degré demandé (`bm` : 199). null : aucune version en cours.
   * Un degré `bm` servi en Twitter (199 absente) n'est pas gardé dans Redis.
   */
  async base(degree: MapDegreeSource = 'twitter'): Promise<GraphMapBaseResponse | null> {
    const version = await this.currentVersion()
    if (version) {
      const cached = parseCached<GraphMapBaseResponse>(await readCache(baseKey(version.id, degree)), 'nodes')
      if (cached) return cached
    }
    const response = await capped('Graph map base', () => pgGraphMapRepository.base(degree))
    if (response && (response.degree ?? 'twitter') === degree) await writeCache(baseKey(response.version.id, degree), response, BASE_TTL_SECONDS)
    return response
  },

  /** Une tuile de la version en cours (sans Redis), au degré demandé. null : aucune version en cours. */
  async tile(z: number, tx: number, ty: number, degree: MapDegreeSource = 'twitter'): Promise<GraphMapTileResponse | null> {
    const response = await capped('Graph map tile', () => pgGraphMapRepository.tile(z, tx, ty, degree))
    return response ? { ...response, z, tx, ty } : null
  },

  /** Tous les noms de la carte (5 minutes dans Redis). null : aucune version en cours. */
  async allNames(): Promise<GraphMapNamesResponse | null> {
    const version = await this.currentVersion()
    const compute = async () => {
      const read = await capped('Graph map names', () => pgGraphMapRepository.names())
      return read ? { ...read, names: await withMemberNames(read.names) } : null
    }
    if (!version) {
      const response = await compute()
      if (response) await writeCache(namesKey(response.version.id), response, NAMES_TTL_SECONDS)
      return response
    }
    return sharedMapRead(version, namesKey, () => NAMES_TTL_SECONDS, (raw) => parseCached<GraphMapNamesResponse>(raw, 'names'), compute)
  },

  /**
   * Les noms de la carte, sans ceux d'une communauté masquée (159 ; Fanny, 05/12 : ses comptes ne sont
   * plus des points de la carte). Filtré après Redis : un masquage changé vaut tout de suite.
   */
  async names(): Promise<GraphMapNamesResponse | null> {
    const [response, hidden] = await Promise.all([this.allNames(), hiddenCommunities()])
    if (!response || hidden.size === 0) return response
    return { ...response, names: response.names.filter((n) => !hidden.has(n.community)) }
  },

  /**
   * La position d'UN compte (« Voir sur la carte → » de la carte de profil, 04/11 ; 118). PAS dans
   * Redis : une lecture par l'index de la vue, le consentement relu à chaque appel. Le nom d'un
   * membre est celui de son identité, comme sur la carte. null : aucune version, compte non
   * montrable sur la carte ou sans position, d'une communauté masquée (159 ; Fanny, 05/12), ou 118
   * absente — la même réponse.
   */
  async account(key: string): Promise<GraphMapAccountResponse | null> {
    const read = await capped('Graph map account', () => pgGraphMapRepository.account(key))
    if (!read?.account) return null
    if ((await hiddenCommunities()).has(read.account.community)) return null
    const [account] = await withMemberNames([read.account])
    return { version: read.version, account }
  },

  /**
   * Desktop (09/11) : la place d'un compte pour la carte de profil du panneau quand 118 dit non —
   * une de MES relations MUTUELLES, même non visible sur le graphe (128, 10/11 — avant : tous mes
   * abonnements et abonnés, 121 / 126 ; jamais les relations de relations). Le nom : celui de son identité de membre, sinon vide (la
   * carte de profil a le sien). null : aucune place pour moi.
   */
  async accountForViewer(userId: string, key: string): Promise<GraphMapAccountResponse | null> {
    const places = await this.places(userId, searchPositionRequests([key]))
    const place = places?.authors[key]
    if (!places || !place) return null
    const version = await this.currentVersion()
    if (!version || version.id !== places.version) return null
    const [account] = await withMemberNames([{ key, name: '', x: place.x, y: place.y, community: place.community }])
    return { version, account }
  },

  /**
   * Ma position et mes relations (30 minutes dans Redis, par personne). null : aucune version.
   * `sub` (04/12, la carte « Vous êtes ici ») : relu à chaque appel, jamais dans Redis.
   */
  async me(userId: string): Promise<GraphMapMeResponse | null> {
    // L'empreinte de mes jobs dans la clé (185) : une synchro ou un import fini, une archive
    // supprimée changent ma place ; un lien ou une déliaison vident la clé (`memberPlaceCache`).
    const [version, fingerprint] = await Promise.all([this.currentVersion(), memberJobsFingerprint(userId)])
    if (version && fingerprint !== null) {
      const cached = parseCached<GraphMapMeResponse>(await readCache(mapMeKey(version.id, userId, fingerprint)), 'relations')
      if (cached) return withOwnSub(userId, cached)
    }
    const response = await capped('Graph map me', () => pgGraphMapRepository.me(userId))
    if (response && fingerprint !== null) await writeCache(mapMeKey(response.version.id, userId, fingerprint), response, ME_TTL_SECONDS)
    return response ? withOwnSub(userId, response) : null
  },

  /**
   * Desktop DK4 : la place des auteurs de ces posts (121), pour le feed du panneau de l'accueil.
   * Jamais dans Redis (consentements et abonnements relus à chaque appel). null : aucune version,
   * 121 absente, ou aucun auteur à chercher. Lève sur une erreur de base (l'appelant sert le feed
   * sans positions).
   */
  async feedAuthors(userId: string, posts: readonly FeedPost[]): Promise<FeedAuthorPositions | null> {
    return withoutHiddenPlaces(await this.places(userId, feedPositionRequests(posts)))
  },

  /**
   * Desktop DK7 : la place des comptes d'une page de la recherche (121 / 126, par leur clé `i:` /
   * `x:`), pour la carte de la Recherche dans le panneau. Mêmes règles que `feedAuthors`.
   */
  async searchAccounts(userId: string, ids: readonly string[]): Promise<FeedAuthorPositions | null> {
    return withoutHiddenPlaces(await this.places(userId, searchPositionRequests(ids)))
  },

  /** La place d'une liste de comptes (121 / 126) ; null : aucune version ou 121 absente. */
  async places(userId: string, requests: readonly FeedPositionRequest[]): Promise<FeedAuthorPositions | null> {
    if (requests.length === 0) {
      const version = await this.currentVersion()
      return version ? { version: version.id, authors: {} } : null
    }
    const read = await pgGraphMapRepository.feedAuthors(userId, requests)
    return read ? toFeedAuthorPositions(read.version.id, read.rows, requests) : null
  },

  /**
   * Le « @ » (C3) : les comptes suivables d'une fenêtre du graphe. null : aucune version. Sans ceux
   * d'une communauté masquée (159 ; Fanny, 05/12), retirés après la base : `total` perd ceux qu'elle
   * a rendus, pas ceux qu'elle a comptés sans les rendre (au-delà de MAP_SCREEN_MAX).
   */
  async screen(
    userId: string,
    window: { minX: number; maxX: number; minY: number; maxY: number },
  ): Promise<GraphMapScreenResponse | null> {
    const [response, hidden] = await Promise.all([
      capped('Graph map screen', () => pgGraphMapRepository.screenAccounts(userId, window)),
      hiddenCommunities(),
    ])
    if (!response || hidden.size === 0) return response
    const accounts = response.accounts.filter((a) => a.community === null || !hidden.has(a.community))
    const dropped = response.accounts.length - accounts.length
    return dropped === 0 ? response : { ...response, accounts, total: Math.max(accounts.length, response.total - dropped) }
  },
}
