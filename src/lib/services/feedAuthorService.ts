import { feedApiRepository } from '../repositories/content/feed-api-repository'
import logger from '../log_utils'
import { pgFeedAuthorRepository } from '../repositories/network/pg-feed-author-repository'
import { pgMyNetworkRepository } from '../repositories/network/pg-my-network-repository'
import { isNetworkPost, type FeedPost } from '../types/feed'
import type { FeedAuthorProfile } from '../types/feedAuthor'
import { toFeedPost } from '../v3/feed'
import type { FeedAuthorLookup } from '../v3/feedAuthor'
import { withLinkedinAccount } from '../v3/memberLinkedin'
import { withMemberYoutubeAccount } from '../v3/memberYoutube'
import { linkedinAccountsOf } from './memberLinkedinService'
import { memberYoutubeAccountsOf } from './memberYoutubeService'
import { memberIdentitiesByIdentityOf, memberIdentitiesOf } from './memberIdentityService'
import { withMemberIdentity } from '../v3/memberIdentity'
import { withPostIdentities, postAuthorKey } from '../v3/feedIdentity'
import { signCommonRelationsProof } from './commonRelationsProof'

/**
 * « Communs » de la carte (062). Jamais bloquant, comme dans GET /api/my_network : sans la
 * migration, sur un délai dépassé ou une erreur, la carte part sans chiffre.
 */
async function commonRelationsWith(userId: string, identityId: string): Promise<number | null> {
  try {
    return (await pgMyNetworkRepository.getCommonRelations(userId, [identityId])).get(identityId) ?? null
  } catch (error) {
    logger.logWarning('Service', 'feedAuthorService.commonRelationsWith',
      'Common relations unavailable, profile served without them', userId,
      { reason: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/**
 * Le dernier post d'une personne morale qui n'est pas inscrite (28/12) : la fiche derrière la carte,
 * seulement s'il n'y a ni membre, ni compte lié, ni compte modéré (un « non » reste un « non ») → ses posts
 * au service. Ses vidéos YouTube n'y sont pas : le service les range ailleurs.
 */
async function lastPublicAccountPost(key: string): Promise<FeedPost | null> {
  const publicAccountId = await pgFeedAuthorRepository.getUnregisteredPublicAccount(key)
  if (!publicAccountId) return null
  const [raw] = await feedApiRepository.fetchPublicAccountPosts(publicAccountId, 1)
  const post = raw === undefined ? null : toFeedPost(raw)
  return post && isNetworkPost(post) ? post : null
}

export const feedAuthorService = {
  /**
   * La carte de profil d'un auteur du feed, dans la forme d'une ligne de Relations ; son LinkedIn
   * et sa chaîne YouTube (si elle a des vidéos) s'il est membre et les a connectés (101 ; 03/11).
   */
  async getProfile(userId: string, lookup: FeedAuthorLookup): Promise<FeedAuthorProfile | null> {
    const row = await pgFeedAuthorRepository.getProfile(userId, lookup)
    if (!row) return null
    const [commonRelations, linkedin, youtube, identities] = await Promise.all([
      row.is_self ? null : commonRelationsWith(userId, row.identity_id),
      linkedinAccountsOf(userId, [row.identity_id], 'feedAuthorService.getProfile'),
      memberYoutubeAccountsOf(userId, [row.identity_id], 'feedAuthorService.getProfile'),
      memberIdentitiesByIdentityOf(userId, [row.identity_id], 'feedAuthorService.getProfile'),
    ])
    return withLinkedinAccount(withMemberYoutubeAccount(withMemberIdentity({
      id: row.person_key,
      name: row.name,
      avatarUrl: row.avatar_url,
      community: row.community,
      relation: row.relation,
      accounts: row.accounts,
      follow: row.follow,
      becameFollowableAt: null,
      commonRelations,
      // La case « Communs » ouvre la liste (16/11) : la carte servie ici porte sa preuve.
      ...(commonRelations !== null && commonRelations > 0 ? { commonProof: signCommonRelationsProof(userId, row.identity_id) } : {}),
      self: row.is_self,
    }, identities.get(row.identity_id)), youtube.get(row.identity_id)), linkedin.get(row.identity_id))
  },

  /**
   * Le dernier post d'une personne, pour sa carte de profil. `key` : la clé de la carte (`i:<identité>`
   * ou `x:<id X>`). Un membre : son identité → la personne, si elle partage ses posts → `GET /feed/author`
   * du service. Sinon, une personne morale non inscrite (`lastPublicAccountPost`). null à chaque étape
   * qui ne donne rien. Ce peut être une vidéo YouTube du membre, quand c'est son contenu le plus
   * récent, montrée par sa capture (service 022, 28/10) ; une vidéo sans compte auteur
   * (celle d'une personne morale, que le service ne sert pas ici) reste écartée. Lève
   * `FeedApiError` : c'est la route qui la traduit.
   */
  async getLastPost(key: string): Promise<FeedPost | null> {
    const owner = key.startsWith('i:') ? await pgFeedAuthorRepository.getConsentingOwner(key.slice(2)) : null
    if (!owner) return lastPublicAccountPost(key)
    const post = toFeedPost(await feedApiRepository.fetchAuthorPost(owner))
    if (!post || !(isNetworkPost(post) || post.author)) return null
    // Sous l'identité de la personne (102) : la personne est connue, c'est `owner`.
    const accountKey = postAuthorKey(post)
    const identity = (await memberIdentitiesOf(owner, [owner], 'feedAuthorService.getLastPost')).get(owner)
    return accountKey && identity ? withPostIdentities([post], new Map([[accountKey, identity]]))[0] : post
  },

  /**
   * Le même, pour une lecture dont il n'est qu'un complément (la carte de la recherche) : jamais
   * bloquant, null si le service feed ne répond pas ou si la lecture échoue.
   */
  async getLastPostOrNull(userId: string, key: string): Promise<FeedPost | null> {
    try {
      return await this.getLastPost(key)
    } catch (error) {
      logger.logWarning('Service', 'feedAuthorService.getLastPostOrNull',
        'Last post unavailable, profile served without it', userId,
        { reason: error instanceof Error ? error.message : String(error) })
      return null
    }
  },
}
