import { ApiError } from '../api-errors'
import { pgSearchRepository } from '../repositories/network/pg-search-repository'
import { COMMON_RELATIONS_PAGE_SIZE, type CommonRelationsResponse } from '../types/commonRelations'
import type { SearchProfile } from '../types/search'
import { encodeCommonRelationsCursor } from '../v3/commonRelationsCursor'
import { withLinkedinAccount } from '../v3/memberLinkedin'
import { withMemberIdentity } from '../v3/memberIdentity'
import { withMemberYoutubeAccount } from '../v3/memberYoutube'
import { toSearchProfile } from '../v3/search'
import { linkedinAccountsOf } from './memberLinkedinService'
import { memberIdentitiesByIdentityOf } from './memberIdentityService'
import { memberYoutubeAccountsOf } from './memberYoutubeService'

const PG_INVALID_PARAMETER_VALUE = '22023'
const PG_QUERY_CANCELED = '57014'
const CALLER = 'commonRelationsService.list'

/**
 * Les lignes d'une page en cartes complètes (la forme de GET /api/search/profile) : un tap ouvre
 * la carte sans autre lecture. Comme la carte de la recherche : la chaîne YouTube (si elle a des
 * vidéos) et le LinkedIn d'un membre ; son nom et sa photo (102, pas « séparément »). En un appel
 * par page, jamais bloquant.
 */
async function toProfiles(userId: string, rows: Parameters<typeof toSearchProfile>[0][]): Promise<SearchProfile[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.identity_id)
  const [linkedin, youtube, identities] = await Promise.all([
    linkedinAccountsOf(userId, ids, CALLER),
    memberYoutubeAccountsOf(userId, ids, CALLER),
    memberIdentitiesByIdentityOf(userId, ids, CALLER),
  ])
  return rows.map((row) => {
    const card = toSearchProfile(row)
    if (!card.identityId) return card
    const id = card.identityId
    return withMemberIdentity(withLinkedinAccount(withMemberYoutubeAccount(card, youtube.get(id)), linkedin.get(id)), identities.get(id))
  })
}

export const commonRelationsService = {
  /**
   * Une page de la liste des relations en commun entre moi et la personne d'une carte. null : pas
   * de liste (la route rend 404, la même réponse pour « inconnu » et « pas pour toi »). Une ligne
   * de plus que la page dit s'il y a une suite ; le curseur est la clé de tri de la dernière ligne
   * RENDUE.
   */
  async list(userId: string, identityId: string, after: string | null, served: boolean): Promise<CommonRelationsResponse | null> {
    try {
      const page = await pgSearchRepository.commonRelationsList(userId, identityId, after, COMMON_RELATIONS_PAGE_SIZE + 1, served)
      if (!page) return null
      const rows = page.rows.slice(0, COMMON_RELATIONS_PAGE_SIZE)
      const last = rows[rows.length - 1]
      const nextCursor = page.rows.length > COMMON_RELATIONS_PAGE_SIZE && last?.sort_key ? encodeCommonRelationsCursor(last.sort_key) : null
      return { items: await toProfiles(userId, rows), nextCursor, shownTotal: page.shownTotal, hiddenTotal: page.hiddenTotal }
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_INVALID_PARAMETER_VALUE) {
        throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid common relations request')
      }
      if (code === PG_QUERY_CANCELED) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Common relations took too long')
      }
      throw error
    }
  },
}
