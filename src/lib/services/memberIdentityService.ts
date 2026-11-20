import logger from '../log_utils'
import { pgConsentRepository } from '../repositories/consent/pg-consent-repository'
import { pgMemberIdentityRepository } from '../repositories/network/pg-member-identity-repository'
import { recordMemberHistory } from './memberHistoryService'
import type { FeedPost } from '../types/feed'
import { postAuthorKey } from '../v3/feedIdentity'
import {
  accountOwnerKey,
  accountProfileToStore,
  identityNoticeFrom,
  memberIdentitiesByUser,
  toIdentitySettings,
  type IdentityChoiceChange,
  type IdentityNotice,
  type IdentitySettings,
  type MemberIdentity,
} from '../v3/memberIdentity'

const NONE: ReadonlyMap<string, MemberIdentity> = new Map()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * L'identité de ces membres (`"next-auth".users.id`), en UN appel (102) — pour des personnes déjà
 * servies : auteurs des posts d'un feed, moi. Jamais bloquant : sans 102 ou sur une erreur, la
 * carte vide ; l'écran garde alors sa règle d'aujourd'hui (le compte qui a publié).
 */
export async function memberIdentitiesOf(
  viewerId: string,
  userIds: readonly (string | null | undefined)[],
  caller: string,
): Promise<ReadonlyMap<string, MemberIdentity>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
  if (ids.length === 0) return NONE
  try {
    return memberIdentitiesByUser(await pgMemberIdentityRepository.findByUsers(ids))
  } catch (error) {
    logger.logWarning('Service', caller, 'Member identities unavailable, served per account', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}

/**
 * L'identité des membres derrière ces identités, par identité (lignes de Relations, cartes,
 * recherche, noms de la carte). Jamais bloquant : sans 102 ou sur une erreur, la carte vide — les
 * écrans gardent leur règle d'aujourd'hui.
 */
export async function memberIdentitiesByIdentityOf(
  viewerId: string,
  identityIds: readonly (string | null | undefined)[],
  caller: string,
): Promise<ReadonlyMap<string, MemberIdentity>> {
  const ids = [...new Set(identityIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
  if (ids.length === 0) return NONE
  try {
    const byIdentity = new Map<string, MemberIdentity>()
    for (const identity of memberIdentitiesByUser(await pgMemberIdentityRepository.findByIdentities(ids)).values()) {
      byIdentity.set(identity.identityId, identity)
    }
    return byIdentity
  } catch (error) {
    logger.logWarning('Service', caller, 'Member identities unavailable, served per account', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}

/**
 * L'identité des auteurs de ces posts, par clé de compte auteur (`postAuthorKey`) : le compte →
 * le membre (`social_accounts`, comptes liés seulement) → son identité. Jamais bloquant.
 */
export async function postIdentitiesOf(
  viewerId: string,
  posts: readonly FeedPost[],
  caller: string,
): Promise<ReadonlyMap<string, MemberIdentity>> {
  const wanted = new Set(posts.map(postAuthorKey).filter((key): key is string => key !== null))
  const keys = [...wanted]
  if (keys.length === 0) return NONE
  const dids = keys.filter(key => key.startsWith('b:')).map(key => key.slice(2))
  const usernames = [...new Set(keys.filter(key => key.startsWith('m:')).map(key => key.slice(2, key.lastIndexOf('@'))))]
  try {
    const owners = new Map<string, string>()
    for (const row of await pgMemberIdentityRepository.findAccountOwners(dids, usernames)) {
      const key = accountOwnerKey(row)
      if (key && wanted.has(key)) owners.set(key, row.user_id)
    }
    if (owners.size === 0) return NONE
    const identities = await memberIdentitiesOf(viewerId, [...owners.values()], caller)
    const byKey = new Map<string, MemberIdentity>()
    for (const [key, owner] of owners) {
      const identity = identities.get(owner)
      if (identity) byKey.set(key, identity)
    }
    return byKey
  } catch (error) {
    logger.logWarning('Service', caller, 'Post authors unavailable, posts served per account', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}

/**
 * Garde le nom et la photo d'un compte Bluesky ou Mastodon à sa connexion (29/10 ; 102).
 * Après l'écriture de `social_accounts` (son déclencheur crée la ligne). Jamais bloquant : la
 * connexion réussit même si l'écriture échoue.
 */
export async function recordAccountProfile(
  userId: string,
  network: 'bluesky' | 'mastodon',
  account: { id: string | null | undefined; instance?: string | null },
  profile: { displayName?: unknown; avatar?: unknown; username?: unknown },
): Promise<void> {
  const stored = accountProfileToStore(network, profile)
  if (!stored || !account.id) return
  try {
    if (!(await pgMemberIdentityRepository.recordProfile(userId, network, account.id, account.instance ?? '', stored))) {
      logger.logWarning('Auth', 'recordAccountProfile', 'Account row not found, profile not kept', userId, { network })
    }
  } catch (error) {
    logger.logWarning('Auth', 'recordAccountProfile', 'Account profile not kept', userId, {
      network,
      reason: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Réglages › Mon nom et ma photo : l'identité de la personne et ses choix possibles (102). null :
 * aucune identité calculable (aucun compte lié qui ait un nom ou un identifiant). Lève sur une
 * erreur de base (sans 102 : 42883) : la page dit alors que l'écran est indisponible.
 */
export async function memberIdentitySettings(userId: string): Promise<IdentitySettings | null> {
  const [identities, accounts] = await Promise.all([
    pgMemberIdentityRepository.findByUsers([userId]),
    pgMemberIdentityRepository.findAccounts(userId),
  ])
  return toIdentitySettings(identities.find(row => row.user_id === userId), accounts)
}

/**
 * Enregistre un choix des Réglages, puis relit l'identité. null : le choix est refusé (le compte
 * n'est pas un compte lié de la personne, ou pas un choix possible) — rien n'est écrit.
 */
export async function saveMemberIdentityChoice(userId: string, change: IdentityChoiceChange): Promise<IdentitySettings | null> {
  const saved = await pgMemberIdentityRepository.saveChoice(userId, change)
  if (!saved) return null
  const settings = await memberIdentitySettings(userId)
  if (saved.before !== identityChoiceValue(change)) await recordIdentityChange(userId, change, settings)
  return settings
}

function identityChoiceValue(change: IdentityChoiceChange): string | boolean {
  if ('separate' in change) return change.separate
  return 'nameAccountId' in change ? change.nameAccountId : change.photoAccountId
}

/**
 * Le changement, au journal de « Votre historique » (136) : ce qui a changé, le réseau et le
 * compte choisis (relus dans l'identité qu'on rend). Renvoyer la valeur en place n'écrit rien.
 * Jamais bloquant.
 */
async function recordIdentityChange(userId: string, change: IdentityChoiceChange, settings: IdentitySettings | null): Promise<void> {
  if ('separate' in change) {
    await recordMemberHistory({ userId, kind: 'identity_change', detail: { change: 'separate', separate: change.separate } })
    return
  }
  const isName = 'nameAccountId' in change
  const accountId = isName ? change.nameAccountId : change.photoAccountId
  const choices = (isName ? settings?.nameChoices : settings?.photoChoices) ?? []
  const chosen = choices.find(choice => choice.id === accountId)
  await recordMemberHistory({
    userId,
    kind: 'identity_change',
    platform: chosen?.network ?? null,
    detail: { change: isName ? 'name' : 'photo', account: chosen?.identifier ?? chosen?.label ?? null },
  })
}

/**
 * La sheet « Un seul nom pour vos comptes » à ouvrir pour cette personne (103), ou null. Une
 * lecture si elle a déjà été vue ; trois sinon. Jamais bloquant : sans 103 ou sur une erreur,
 * null (on ne prévient pas plutôt que de prévenir à chaque visite).
 */
export async function identityNoticeFor(userId: string): Promise<IdentityNotice | null> {
  try {
    if (await pgMemberIdentityRepository.noticeSeen(userId)) return null
    const settings = await memberIdentitySettings(userId)
    if (!identityNoticeFrom(settings, false, false)) return null
    const feed = await pgConsentRepository.getFeedConsentState(userId)
    return identityNoticeFrom(settings, false, feed.seenAt !== null)
  } catch (error) {
    logger.logWarning('Service', 'identityNoticeFor', 'Identity notice unavailable, not shown', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/** Note la sheet vue (103). false si rien n'a été écrit (déjà vue, pas d'identité). */
export async function markIdentityNoticeSeen(userId: string): Promise<boolean> {
  return pgMemberIdentityRepository.markNoticeSeen(userId)
}
