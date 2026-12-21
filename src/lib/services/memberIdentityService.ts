import logger from '../log_utils'
import { redis } from '../redis'
import { pgConsentRepository } from '../repositories/consent/pg-consent-repository'
import { pgMemberIdentityRepository } from '../repositories/network/pg-member-identity-repository'
import { certifierFilterOf, collectedMemberProofs } from './certifierService'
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

import {
  blueskyCertifications,
  blueskyHandleDomain,
  mastodonVerifiedDomains,
  memberBadgesByUser,
  proofsToStore,
  type IssuerProfile,
} from '../v3/memberBadge'

const NONE: ReadonlyMap<string, MemberIdentity> = new Map()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `badges: false` : le nom et la photo seuls (noms de la carte, points de Relations : pas de badge à montrer). */
export type MemberIdentityOptions = { badges?: boolean }

/**
 * Le badge de chaque membre posé sur son identité (07/12). Jamais bloquant : sur une erreur, les
 * identités sans badge. Vu par la lectrice (200, 21/12) : ses certificateurs (`certifierFilterOf`),
 * les certifications collectées des émetteurs que Bluesky ne reconnaît pas en plus des preuves gardées.
 */
async function withBadges(
  viewerId: string,
  identities: Map<string, MemberIdentity>,
  caller: string,
): Promise<Map<string, MemberIdentity>> {
  if (identities.size === 0) return identities
  try {
    const userIds = [...identities.keys()]
    const [proofs, collected, filter] = await Promise.all([
      pgMemberIdentityRepository.findProofs(userIds),
      collectedMemberProofs(viewerId, userIds, caller),
      certifierFilterOf(viewerId, caller),
    ])
    const badges = memberBadgesByUser([...proofs, ...collected], filter)
    if (badges.size === 0) return identities
    for (const [userId, identity] of identities) {
      const badge = badges.get(userId)
      if (badge) identities.set(userId, { ...identity, badge })
    }
  } catch (error) {
    logger.logWarning('Service', caller, 'Member badges unavailable, served without', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
  return identities
}

/**
 * L'identité de ces membres (`"next-auth".users.id`), en UN appel (102) — pour des personnes déjà
 * servies : auteurs des posts d'un feed, moi. Jamais bloquant : sans 102 ou sur une erreur, la
 * carte vide ; l'écran garde alors sa règle d'aujourd'hui (le compte qui a publié).
 */
export async function memberIdentitiesOf(
  viewerId: string,
  userIds: readonly (string | null | undefined)[],
  caller: string,
  options: MemberIdentityOptions = {},
): Promise<ReadonlyMap<string, MemberIdentity>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
  if (ids.length === 0) return NONE
  let identities: Map<string, MemberIdentity>
  try {
    identities = memberIdentitiesByUser(await pgMemberIdentityRepository.findByUsers(ids))
  } catch (error) {
    logger.logWarning('Service', caller, 'Member identities unavailable, served per account', viewerId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
  return options.badges === false ? identities : withBadges(viewerId, identities, caller)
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
  options: MemberIdentityOptions = {},
): Promise<ReadonlyMap<string, MemberIdentity>> {
  const ids = [...new Set(identityIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
  if (ids.length === 0) return NONE
  try {
    let byUser = memberIdentitiesByUser(await pgMemberIdentityRepository.findByIdentities(ids))
    if (options.badges !== false) byUser = await withBadges(viewerId, byUser, caller)
    const byIdentity = new Map<string, MemberIdentity>()
    for (const identity of byUser.values()) {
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

const ISSUER_TTL_MS = 24 * 60 * 60 * 1000
const issuerCache = new Map<string, { profile: IssuerProfile; at: number }>()

/**
 * Le nom et le pseudo des certificateurs Bluesky (leurs profils publics, un appel pour 25 au plus),
 * gardés un jour en mémoire : il y en a peu (Bluesky, quelques médias). Jamais bloquant : un
 * certificateur illisible reste sans nom.
 */
async function issuerProfilesOf(dids: readonly string[]): Promise<Map<string, IssuerProfile>> {
  const now = Date.now()
  const out = new Map<string, IssuerProfile>()
  const missing: string[] = []
  for (const did of dids) {
    const cached = issuerCache.get(did)
    if (cached && now - cached.at < ISSUER_TTL_MS) out.set(did, cached.profile)
    else missing.push(did)
  }
  if (missing.length === 0) return out
  try {
    const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles')
    for (const did of missing.slice(0, 25)) url.searchParams.append('actors', did)
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'error' })
    if (!response.ok) throw new Error(`getProfiles ${response.status}`)
    const data = (await response.json()) as { profiles?: { did?: unknown; displayName?: unknown; handle?: unknown }[] }
    for (const item of data.profiles ?? []) {
      if (typeof item?.did !== 'string' || !missing.includes(item.did)) continue
      const issuer: IssuerProfile = {
        name: typeof item.displayName === 'string' ? item.displayName : null,
        handle: typeof item.handle === 'string' ? item.handle : null,
      }
      issuerCache.set(item.did, { profile: issuer, at: now })
      out.set(item.did, issuer)
    }
  } catch (error) {
    logger.logWarning('Auth', 'issuerProfilesOf', 'Bluesky verifiers not named', undefined, {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
  return out
}

/** Les preuves d'un compte à sa connexion (badge, 07/12) ; null : aucune. */
async function accountProofs(
  network: 'bluesky' | 'mastodon',
  profile: { username?: unknown; verification?: unknown; fields?: unknown },
) {
  if (network === 'mastodon') return proofsToStore({ linkDomains: mastodonVerifiedDomains(profile.fields) })
  const certifications = blueskyCertifications(profile.verification)
  // Le certificateur est d'ordinaire nommé dans la réponse ; sinon, par son profil public.
  const unnamed = certifications.filter(c => !c.issuer).map(c => c.issuerDid)
  const issuers = unnamed.length ? await issuerProfilesOf(unnamed) : new Map<string, IssuerProfile>()
  return proofsToStore({
    certifications: certifications.map(c => ({ ...c, issuer: c.issuer ?? issuers.get(c.issuerDid) ?? null })),
    handleDomain: blueskyHandleDomain(profile.username),
  })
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
  profile: {
    displayName?: unknown
    avatar?: unknown
    username?: unknown
    /** Bluesky : `verification` du profil ; undefined = pas lu (les preuves gardées restent), null = aucune. */
    verification?: unknown
    /** Mastodon : `fields` du compte ; undefined = pas lu (les preuves gardées restent). */
    fields?: unknown
  },
): Promise<void> {
  if (!account.id) return
  const proofsKnown = network === 'bluesky' ? profile.verification !== undefined : profile.fields !== undefined
  const proofs = proofsKnown ? await accountProofs(network, profile) : null
  const stored = accountProfileToStore(network, profile, proofs)
  if (!stored) return
  try {
    if (!(await pgMemberIdentityRepository.recordProfile(userId, network, account.id, account.instance ?? '', stored, !proofsKnown))) {
      logger.logWarning('Auth', 'recordAccountProfile', 'Account row not found, profile not kept', userId, { network })
    }
    // Un nom de compte qui arrive peut rendre la sheet « Un seul nom » due (103).
    await forgetIdentityNotice(userId)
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
  await forgetIdentityNotice(userId)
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
 * La sheet « Un seul nom » gardée dans Redis (charge, 15/12 puis 16/12/2026) : sans cette mémoire, 3 à 4
 * lectures en base repartaient à chaque page rendue — pour qui ne la verra jamais (un seul compte, déjà
 * vue), et pour qui l'a due tant qu'il n'y a pas répondu. La valeur vaut pour une liste de comptes liés
 * (`accountsFingerprint`) : lier, délier ou rattacher un compte change la liste, et la question se repose
 * aussitôt. Effacée quand le nom d'un compte arrive (`recordAccountProfile`), à un choix des Réglages, et
 * quand la sheet est vue (`markIdentityNoticeSeen`). « Rien à montrer » : 6 h ; une sheet due : 1 h.
 * Ce qui est gardé ne dit pas si la sheet du partage des posts a été vue : c'est relu à chaque fois
 * (le layout le lit déjà pour cette sheet-là, `feedConsentSeen`).
 */
const NOTICE_NONE_TTL_SECONDS = 6 * 3600
const NOTICE_DUE_TTL_SECONDS = 3600
const noticeKey = (userId: string) => `identity:notice:v2:${userId}`
/** La marque d'avant le 16/12 (une empreinte seule, « rien à montrer ») : effacée avec l'autre, elle expire d'elle-même. */
const legacyNoticeNoneKey = (userId: string) => `identity:notice:none:${userId}`

type LinkedAccountRef = { provider: string; username?: string | null; instance?: string | null }
type KeptNotice = { f: string; n: { name: string; avatarUrl: string | null } | null }

/** L'empreinte des comptes liés de la session : la même liste, dans n'importe quel ordre, donne la même. */
export function accountsFingerprint(accounts: readonly LinkedAccountRef[]): string {
  return accounts
    .map(account => `${account.provider}:${account.username ?? ''}:${account.instance ?? ''}`)
    .sort()
    .join('|')
}

async function forgetIdentityNotice(userId: string): Promise<void> {
  await redis.del(noticeKey(userId)).catch(() => false)
  await redis.del(legacyNoticeNoneKey(userId)).catch(() => false)
}

/** La valeur gardée pour ces comptes, ou undefined (rien de gardé, illisible, autre liste de comptes). */
async function keptNotice(userId: string, fingerprint: string): Promise<KeptNotice['n'] | undefined> {
  const raw = await redis.get(noticeKey(userId)).catch(() => null)
  if (raw) {
    try {
      const kept = JSON.parse(raw) as KeptNotice
      if (kept && kept.f === fingerprint) {
        if (kept.n === null) return null
        if (typeof kept.n?.name === 'string') return { name: kept.n.name, avatarUrl: typeof kept.n.avatarUrl === 'string' ? kept.n.avatarUrl : null }
      }
    } catch {
      // Illisible : on relit.
    }
    return undefined
  }
  return (await redis.get(legacyNoticeNoneKey(userId)).catch(() => null)) === fingerprint ? null : undefined
}

async function keepNotice(userId: string, fingerprint: string, notice: KeptNotice['n']): Promise<void> {
  const value: KeptNotice = { f: fingerprint, n: notice }
  await redis.set(noticeKey(userId), JSON.stringify(value), notice ? NOTICE_DUE_TTL_SECONDS : NOTICE_NONE_TTL_SECONDS).catch(() => false)
}

/**
 * La sheet « Un seul nom pour vos comptes » à ouvrir pour cette personne (103), ou null. Jamais
 * bloquant : sans 103 ou sur une erreur, null (on ne prévient pas plutôt que de prévenir à chaque
 * visite). `accounts` : les comptes liés de la session ; avec eux, la réponse est gardée (ci-dessus), une
 * erreur ne l'est pas. `feedConsentSeen` : la sheet du partage des posts a-t-elle été vue (131), si
 * l'appelant le sait déjà (ou le lit en même temps : une promesse, attendue seulement si la sheet est
 * due ; `undefined` = il n'a pas pu) ; sinon relu.
 */
export async function identityNoticeFor(
  userId: string,
  accounts?: readonly LinkedAccountRef[],
  feedConsentSeen?: boolean | Promise<boolean | undefined>,
): Promise<IdentityNotice | null> {
  const fingerprint = accounts ? accountsFingerprint(accounts) : null
  try {
    let shown = fingerprint !== null ? await keptNotice(userId, fingerprint) : undefined
    if (shown === undefined) {
      const seen = await pgMemberIdentityRepository.noticeSeen(userId)
      const notice = seen ? null : identityNoticeFrom(await memberIdentitySettings(userId), false, false)
      shown = notice ? { name: notice.name, avatarUrl: notice.avatarUrl } : null
      if (fingerprint !== null) await keepNotice(userId, fingerprint, shown)
    }
    if (!shown) return null
    const given = await feedConsentSeen
    const feedSeen = given ?? (await pgConsentRepository.getFeedConsentState(userId)).seenAt !== null
    return { ...shown, feedConsentSeen: feedSeen }
  } catch (error) {
    logger.logWarning('Service', 'identityNoticeFor', 'Identity notice unavailable, not shown', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/** Note la sheet vue (103). false si rien n'a été écrit (déjà vue, pas d'identité). */
export async function markIdentityNoticeSeen(userId: string): Promise<boolean> {
  const written = await pgMemberIdentityRepository.markNoticeSeen(userId)
  // Gardée « due » : elle reviendrait à la page suivante (charge, 16/12).
  await forgetIdentityNotice(userId)
  return written
}
