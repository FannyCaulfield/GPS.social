import { ApiError } from '../api-errors'
import logger from '../log_utils'
import {
  PG_INVALID_PARAMETER_VALUE,
  pgMyNetworkRepository,
  type MyNetworkRow,
  type MyNetworkUnlinkedRow,
} from '../repositories/network/pg-my-network-repository'
import {
  MY_NETWORK_RECENT_PREVIEW,
  MY_NETWORK_UNLINKED_PREVIEW,
  type MyNetworkAccount,
  type MyNetworkItem,
  type MyNetworkRecentBlock,
  type MyNetworkResponse,
  type MyNetworkTab,
  type MyNetworkUnlinkedBlock,
} from '../types/myNetwork'
import { MAP_RELATION_MODAL_ROWS, type GraphMapRelationRowsResponse, type GraphMapRelationTab } from '../types/graphMap'
import { withLinkedinAccount } from '../v3/memberLinkedin'
import { withMemberYoutubeAccount } from '../v3/memberYoutube'
import { withMemberIdentity, type MemberIdentity } from '../v3/memberIdentity'
import { profileTwitterIds, withYoutubeChannels } from '../v3/youtubeChannel'
import { decodeMyNetworkCursor, encodeMyNetworkCursor, type MyNetworkCommunityFilter } from '../v3/myNetworkCursor'
import { communityCatalogService } from './communityCatalogService'
import { relationsCountsService } from './relationsCountsService'
import { graphMapService } from './graphMapService'
import { linkedinAccountsOf } from './memberLinkedinService'
import { memberYoutubeAccountsOf } from './memberYoutubeService'
import { memberIdentitiesByIdentityOf } from './memberIdentityService'
import { youtubeChannelsOf, type PublicAccountChannel } from './publicAccountChannelsService'

type LinkedAccount = { provider: string }

export type MyNetworkQuery = {
  tab: MyNetworkTab
  /** Curseur opaque de la page précédente, ou null pour la première page. */
  cursor: string | null
  limit: number
  /**
   * 090 : Vous suit réduit à une communauté de la version en cours du graphe (un clic sur une
   * pastille du bloc « Communautés de vos followers »). `followers` seulement.
   */
  community?: number | null
  /**
   * 122 (desktop DK5) : avec `community`, Vous suit réduit à une de ses sous-communautés (`C.k`)
   * dans la version en cours. `followers` seulement.
   */
  sub?: string | null
}

/** Une page du bloc « Suivis ces 7 derniers jours » (052), après ses 20 premières lignes. */
export type MyNetworkRecentQuery = {
  cursor: string | null
  limit: number
}

function invalidCursor(): ApiError {
  return new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid cursor')
}

/** SQLSTATE d'une requête annulée par son plafond (statement_timeout). */
const PG_QUERY_CANCELED = '57014'
/** SQLSTATE d'une fonction absente : 122 pas appliquée (filtre par sous-communauté), 128 (modale de la carte). */
const PG_UNDEFINED_FUNCTION = '42883'
/** SQLSTATE d'une colonne absente : une version sans sous-communautés (modale de la carte). */
const PG_UNDEFINED_COLUMN = '42703'

/**
 * Le filtre d'une page (090) : la communauté doit être dans le catalogue de la version en cours,
 * dont la version part dans le curseur. Hors catalogue → 400 ; catalogue illisible → 503 (les
 * pastilles n'ont alors pas de nom : on ne peut pas avoir cliqué dessus, sauf entre deux versions).
 */
async function communityFilter(community: number, sub: string | null): Promise<MyNetworkCommunityFilter> {
  const catalog = await communityCatalogService.current()
  if (!catalog) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Community catalog unavailable')
  if (!catalog.communities.some(c => c.id === community)) {
    throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown community')
  }
  if (sub == null) return { community, version: catalog.version }
  // 122 : une sous-communauté de cette communauté dans la version en cours (toutes, nommées ou
  // non : graphMapService.clusters, comme la fiche). Illisibles → 503, comme le catalogue.
  if (sub.split('.')[0] !== String(community)) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
  const clusters = await graphMapService.clusters().catch(() => null)
  if (!clusters) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Sub-communities unavailable')
  if (!clusters.clusters.some(c => c.key === sub && c.community === community)) {
    throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
  }
  return { community, version: catalog.version, sub }
}

/** Chiffres « Communs » d'une réponse, par identité. Vide = aucun chiffre (tout à null). */
type CommonRelations = ReadonlyMap<string, number | null>

const NO_COMMON_RELATIONS: CommonRelations = new Map()

/**
 * Les relations en commun des lignes d'une réponse, en UN appel (062). Jamais bloquant : sans la
 * migration, sur un délai dépassé ou une erreur, les lignes partent sans chiffre.
 */
async function commonRelationsOf(userId: string, rows: readonly MyNetworkRow[]): Promise<CommonRelations> {
  const identities = [...new Set(rows.map(row => row.identity_id).filter((id): id is string => id != null))]
  if (identities.length === 0) return NO_COMMON_RELATIONS
  try {
    return await pgMyNetworkRepository.getCommonRelations(userId, identities)
  } catch (error) {
    logger.logWarning('Service', 'myNetworkService.commonRelationsOf',
      'Common relations unavailable, page served without them', userId,
      { reason: error instanceof Error ? error.message : String(error) })
    return NO_COMMON_RELATIONS
  }
}

/**
 * Ce qu'une réponse ajoute à ses lignes : « Communs » (062), le LinkedIn d'un membre (101) et son
 * identité — le même nom et la même photo partout (102) —, par identité ; la chaîne YouTube d'une
 * personne morale (094), par id X.
 */
type RowExtras = {
  common: CommonRelations
  linkedin: ReadonlyMap<string, MyNetworkAccount>
  youtube: ReadonlyMap<string, PublicAccountChannel[]>
  memberYoutube: ReadonlyMap<string, MyNetworkAccount>
  identities: ReadonlyMap<string, MemberIdentity>
}

const NO_EXTRAS: RowExtras = { common: NO_COMMON_RELATIONS, linkedin: new Map(), youtube: new Map(), memberYoutube: new Map(), identities: new Map() }

const rowTwitterIds = (row: MyNetworkRow) => profileTwitterIds({ id: row.person_key, accounts: row.accounts })

/** Les cinq lectures d'une réponse, en parallèle ; aucune n'est bloquante. */
async function extrasOf(userId: string, rows: readonly MyNetworkRow[]): Promise<RowExtras> {
  const [common, linkedin, youtube, memberYoutube, identities] = await Promise.all([
    commonRelationsOf(userId, rows),
    linkedinAccountsOf(userId, rows.map(row => row.identity_id), 'myNetworkService.linkedinAccountsOf'),
    youtubeChannelsOf(userId, rows.flatMap(rowTwitterIds), 'myNetworkService.youtubeChannelsOf'),
    memberYoutubeAccountsOf(userId, rows.map(row => row.identity_id), 'myNetworkService.memberYoutubeAccountsOf'),
    memberIdentitiesByIdentityOf(userId, rows.map(row => row.identity_id), 'myNetworkService.memberIdentitiesOf'),
  ])
  return { common, linkedin, youtube, memberYoutube, identities }
}

function toItem(row: MyNetworkRow, extras: RowExtras = NO_EXTRAS): MyNetworkItem {
  const channels = rowTwitterIds(row).flatMap(id => extras.youtube.get(id) ?? [])
  const identity = row.identity_id == null ? undefined : extras.identities.get(row.identity_id)
  const memberYoutube = row.identity_id == null ? undefined : extras.memberYoutube.get(row.identity_id)
  return withLinkedinAccount(withMemberYoutubeAccount(withYoutubeChannels(withMemberIdentity({
    id: row.person_key,
    name: row.name,
    avatarUrl: row.avatar_url,
    community: row.community,
    relation: row.relation,
    accounts: row.accounts,
    follow: row.follow,
    becameFollowableAt: row.sort_at,
    commonRelations: row.identity_id == null ? null : extras.common.get(row.identity_id) ?? null,
  }, identity), channels), memberYoutube), row.identity_id == null ? null : extras.linkedin.get(row.identity_id))
}

/** Curseur de la page suivante du bloc « Suivis ces 7 derniers jours » : date du suivi, clé de personne. */
function recentCursorAfter(last: MyNetworkRow): string | null {
  if (!last.sort_at || !last.seg_key) return null
  return encodeMyNetworkCursor({ v: 1, t: 'recent', at: last.sort_at, k: last.seg_key })
}

/** Le curseur de la page suivante = la dernière ligne servie. */
function cursorAfter(tab: MyNetworkTab, last: MyNetworkRow, filter: MyNetworkCommunityFilter | null): string | null {
  if (tab === 'to_follow') {
    if (!last.sort_at || !last.identity_id) return null
    return encodeMyNetworkCursor({ v: 2, t: 'to_follow', at: last.sort_at, i: last.identity_id })
  }
  return encodeMyNetworkCursor({
    v: 1, t: tab, s: last.segment, k: last.seg_key,
    ...(filter ? { c: filter.community, g: filter.version } : {}),
    ...(filter?.sub ? { sc: filter.sub } : {}),
  })
}

/** Les lignes d'aperçu, déjà triées par le SQL, regroupées en un bloc par réseau. */
function toUnlinkedBlocks(rows: MyNetworkUnlinkedRow[], extras: RowExtras): MyNetworkUnlinkedBlock[] {
  const blocks: MyNetworkUnlinkedBlock[] = []
  for (const { network, total, row } of rows) {
    let block = blocks.find(b => b.network === network)
    if (!block) {
      block = { network, count: total, preview: [] }
      blocks.push(block)
    }
    block.preview.push(toItem(row, extras))
  }
  return blocks
}

export const myNetworkService = {
  /**
   * Une page d'un onglet. Demande `limit + 1` lignes au SQL : la ligne en trop dit s'il y a une
   * page suivante, sans COUNT. Aucun cache : les listes se rechargent à l'ouverture et quand un
   * SSE annonce la fin d'un job (décidé le 23/09).
   *
   * À suivre : les contacts qu'on ne peut suivre que sur un réseau non lié sortent de la liste
   * (filtre SQL, avant le LIMIT) ; la première page les renvoie en blocs (`unlinked`), lus en
   * parallèle. Les réseaux liés viennent de la session, comme `linked`.
   *
   * Un curseur illisible, d'un autre onglet, ou refusé par le SQL (22023) → 400 ERR_SRV_VALIDATION.
   *
   * Vous suit filtré par communauté (090, `community`) : une communauté hors du catalogue de la
   * version en cours, ou un curseur d'un autre filtre ou d'une autre version → 400 ; page plus
   * longue que son plafond → 503 ERR_SRV_UNAVAILABLE.
   *
   * Par sous-communauté (122, `sub` avec `community`) : une sous-communauté d'une autre
   * communauté ou absente de la version, sans `community`, ou un curseur d'une autre
   * sous-communauté → 400 ; sous-communautés illisibles, plafond, 122 absente → 503.
   */
  async getPage(userId: string, query: MyNetworkQuery, accounts: readonly LinkedAccount[] | undefined): Promise<MyNetworkResponse> {
    const { tab, limit } = query
    if (query.community != null && tab !== 'followers') {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Community filter on followers only')
    }
    // 122 : une sous-communauté seulement avec sa communauté.
    if (query.sub != null && query.community == null) {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Sub-community filter needs its community')
    }
    const filter = query.community != null ? await communityFilter(query.community, query.sub ?? null) : null
    const cursor = query.cursor == null ? null : decodeMyNetworkCursor(query.cursor, tab, filter)
    if (query.cursor != null && cursor == null) throw invalidCursor()

    const linked = {
      bluesky: (accounts ?? []).some(a => a.provider === 'bluesky'),
      mastodon: (accounts ?? []).some(a => a.provider === 'mastodon'),
    }
    // Blocs des réseaux non liés : première page d'À suivre seulement. Tout lié → aucun bloc,
    // on n'interroge pas la base.
    const withUnlinked = tab === 'to_follow' && cursor == null
    const allLinked = linked.bluesky && linked.mastodon

    // Bloc « Suivis ces 7 derniers jours » : première page de Suivi seulement (052).
    const withRecent = tab === 'following' && cursor == null

    let rows: MyNetworkRow[]
    let unlinkedRows: MyNetworkUnlinkedRow[] = []
    let newCount = 0
    let recent: MyNetworkRecentBlock | undefined
    try {
      if (tab === 'to_follow') {
        const after = cursor?.t === 'to_follow' ? cursor : null
        // 193 : la première page, ses blocs et les chiffres « Mes relations » d'un seul calcul des candidats
        // (avant : trois, avec GET /api/stats/relations), les chiffres gardés pour cette route. Sans 193, ou
        // pour les pages suivantes : les appels d'avant.
        const first = withUnlinked
          ? await relationsCountsService.withCountsFromToFollow(userId, async () => {
              const result = await pgMyNetworkRepository.getToFollowFirst(userId, limit + 1, linked, MY_NETWORK_UNLINKED_PREVIEW)
              return { result, counts: result?.counts ?? null }
            })
          : null
        let toFollowPage
        if (first) {
          toFollowPage = first.page
          unlinkedRows = first.unlinked
        } else {
          ;[toFollowPage, unlinkedRows] = await Promise.all([
            pgMyNetworkRepository.getToFollowPage(userId, after?.at ?? null, after?.i ?? null, limit + 1, linked),
            withUnlinked && !allLinked
              ? pgMyNetworkRepository.getToFollowUnlinked(userId, linked, MY_NETWORK_UNLINKED_PREVIEW)
              : Promise.resolve([]),
          ])
        }
        rows = toFollowPage.rows
        newCount = toFollowPage.newCount
      } else {
        const after = cursor && cursor.t !== 'to_follow' && cursor.t !== 'recent' ? cursor : null
        let recentPage: MyNetworkResponse | null
        ;[rows, recentPage] = await Promise.all([
          filter?.sub
            ? pgMyNetworkRepository.getFollowersInSubCommunityPage(userId, filter.community, filter.sub, after?.s ?? null, after?.k ?? null, limit + 1)
            : filter
            ? pgMyNetworkRepository.getFollowersInCommunityPage(userId, filter.community, after?.s ?? null, after?.k ?? null, limit + 1)
            : pgMyNetworkRepository.getPage(userId, tab, after?.s ?? null, after?.k ?? null, limit + 1),
          withRecent ? myNetworkService.getRecentPage(userId, { cursor: null, limit: MY_NETWORK_RECENT_PREVIEW }, accounts) : Promise.resolve(null),
        ])
        if (recentPage) {
          const count = recentPage.items.length === 0
            ? 0
            : recentPage.nextCursor
              ? await pgMyNetworkRepository.getRecentFollowsCount(userId)
              : recentPage.items.length
          recent = { count, items: recentPage.items, nextCursor: recentPage.nextCursor }
        }
      }
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_INVALID_PARAMETER_VALUE) throw invalidCursor()
      if (filter && code === PG_QUERY_CANCELED) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Filtered followers page took too long')
      }
      if (filter?.sub && code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Service', 'myNetworkService.getPage',
          'network.my_network_followers_sub_page missing (122 not applied)', userId)
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Sub-community filter unavailable')
      }
      throw error
    }

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const last = page[page.length - 1]
    const extras = await extrasOf(userId, [...page, ...unlinkedRows.map(unlinked => unlinked.row)])

    return {
      tab,
      items: page.map(row => toItem(row, extras)),
      nextCursor: hasMore && last ? cursorAfter(tab, last, filter) : null,
      linked,
      ...(withUnlinked ? { unlinked: toUnlinkedBlocks(unlinkedRows, extras), newCount } : {}),
      ...(recent ? { recent } : {}),
    }
  },

  /**
   * Les premières lignes de la modale « Vos relations dans <nom> » de la carte de Relations (128, 129,
   * 10/11) : les personnes de l'onglet ouvert dans la communauté (ou la sous-communauté) qui ont
   * consenti ou qui sont mutuelles, les plus influentes d'abord, MAP_RELATION_MODAL_ROWS au plus — le
   * filtre est en base (network.map_relation_bubble_rows), jamais ici. Mêmes contrôles que le filtre de Vous suit
   * (communityFilter : 400 hors catalogue ou hors version, 503 illisibles). null : aucune version en
   * cours. Plafond dépassé, 128 absente (avertissement), version sans sous-communautés → 503.
   */
  async getMapModalRows(userId: string, tab: GraphMapRelationTab, community: number, sub: string | null): Promise<GraphMapRelationRowsResponse | null> {
    await communityFilter(community, sub)
    const version = await graphMapService.currentVersion()
    if (!version) return null
    let rows: MyNetworkRow[]
    try {
      rows = await pgMyNetworkRepository.getMapModalRows(userId, tab, community, sub, MAP_RELATION_MODAL_ROWS)
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_INVALID_PARAMETER_VALUE) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
      if (code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Service', 'myNetworkService.getMapModalRows',
          'network.map_relation_bubble_rows missing (129 not applied)', userId)
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Relations modal rows unavailable')
      }
      if (code === PG_QUERY_CANCELED || code === PG_UNDEFINED_COLUMN) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Relations modal rows unavailable')
      }
      throw error
    }
    const extras = await extrasOf(userId, rows)
    return { version, tab, community, sub, items: rows.map(row => toItem(row, extras)) }
  },

  /**
   * Une page du bloc « Suivis ces 7 derniers jours » (052) : GET /api/my_network?tab=following&
   * section=recent&cursor=…. Même forme de réponse qu'un onglet (`tab: 'following'`). La première
   * page du bloc (20 lignes) part avec la première page de Suivi (`recent`).
   */
  async getRecentPage(userId: string, query: MyNetworkRecentQuery, accounts: readonly LinkedAccount[] | undefined): Promise<MyNetworkResponse> {
    const { limit } = query
    const cursor = query.cursor == null ? null : decodeMyNetworkCursor(query.cursor, 'recent')
    if (query.cursor != null && (cursor == null || cursor.t !== 'recent')) throw invalidCursor()
    const after = cursor?.t === 'recent' ? cursor : null

    let rows: MyNetworkRow[]
    try {
      rows = await pgMyNetworkRepository.getRecentFollows(userId, after?.at ?? null, after?.k ?? null, limit + 1)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_INVALID_PARAMETER_VALUE) throw invalidCursor()
      throw error
    }
    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const last = page[page.length - 1]
    const extras = await extrasOf(userId, page)
    return {
      tab: 'following',
      items: page.map(row => toItem(row, extras)),
      nextCursor: hasMore && last ? recentCursorAfter(last) : null,
      linked: {
        bluesky: (accounts ?? []).some(a => a.provider === 'bluesky'),
        mastodon: (accounts ?? []).some(a => a.provider === 'mastodon'),
      },
    }
  },
}
