/**
 * Une personne, une identité (29/10 ; migration 102) : le nom et la photo d'un membre sont
 * les mêmes partout sur la plateforme. La règle se calcule en base, en un seul endroit
 * (`network.member_identity`) ; ici, ce que l'app garde de chaque connexion et la lecture des
 * lignes. Règles pures.
 */

import type { MemberBadge, StoredProofs } from './memberBadge'

export type IdentityNetwork = 'twitter' | 'bluesky' | 'mastodon'

/** Ce que l'app garde d'une connexion Bluesky ou Mastodon (`identity.platform_accounts.metadata.profile`). */
export type StoredAccountProfile = {
  name: string | null
  avatar: string | null
  /** Les preuves de certification ou de domaine de ce compte (badge, 07/12) ; absente s'il n'en a pas. */
  proofs?: StoredProofs
}

/** Une ligne de `network.member_identity`. */
export type MemberIdentityRow = {
  user_id: string
  identity_id: string
  separate: boolean
  name: string | null
  name_is_handle: boolean
  name_network: string | null
  name_account_id: string | null
  avatar_url: string | null
  avatar_network: string | null
  avatar_account_id: string | null
}

/** L'identité d'un membre, telle que l'app la sert (jamais l'id du compte : il ne sort pas du serveur). */
export type MemberIdentity = {
  userId: string
  identityId: string
  /** « Montrer mes comptes séparément » : chaque post garde le nom et la photo du compte qui l'a publié. */
  separate: boolean
  name: string
  /** Vrai si `name` est un identifiant (`@pseudo X`, handle Bluesky, `pseudo@instance`) : aucun nom connu. */
  nameIsHandle: boolean
  nameNetwork: IdentityNetwork
  avatarUrl: string | null
  /**
   * Le badge « Certifié » / « Vérifié » de la personne (07/12), tous comptes liés confondus ; null
   * sans preuve. Il tient à la personne : il reste même pour « séparément ».
   */
  badge: MemberBadge | null
}

const MAX_NAME = 200
const MAX_URL = 2000
const NETWORKS: readonly IdentityNetwork[] = ['twitter', 'bluesky', 'mastodon']

function isNetwork(value: unknown): value is IdentityNetwork {
  return typeof value === 'string' && (NETWORKS as readonly string[]).includes(value)
}

/** Un nom gardable : espaces resserrés, ni vide, ni trop long, jamais un DID. */
function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/\s+/g, ' ').trim()
  if (!name || name.length > MAX_NAME || name.startsWith('did:')) return null
  return name
}

/** Une adresse de photo en https, sinon null. */
export function httpsImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const url = value.trim()
  if (!url || url.length > MAX_URL) return null
  try {
    return new URL(url).protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Le pseudo seul, pour comparer : sans `@` initial, sans instance, en minuscules. */
function bareUsername(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/^@/, '').split('@')[0].toLowerCase() : ''
}

/**
 * Le nom et la photo à garder d'une connexion. Le callback Fediverse remplace un nom absent par le
 * pseudo : un nom égal au pseudo (ou au handle Bluesky) n'est donc pas un nom. La photo par défaut
 * d'une instance Mastodon (`/missing.png`) n'est pas une photo. Rien des deux → null : on ne
 * remplace pas ce qui est gardé par du vide (un profil Bluesky qui n'a pas pu être lu).
 * `proofs` (badge, 07/12) : gardées avec eux ; un profil lu sans preuve les efface (badge retiré
 * sur le réseau).
 */
export function accountProfileToStore(
  network: 'bluesky' | 'mastodon',
  profile: { displayName?: unknown; avatar?: unknown; username?: unknown },
  proofs: StoredProofs | null = null,
): StoredAccountProfile | null {
  const rawName = cleanName(profile.displayName)
  const username = bareUsername(profile.username)
  const name = rawName && username && rawName.replace(/^@/, '').toLowerCase() === username ? null : rawName
  let avatar = httpsImageUrl(profile.avatar)
  if (avatar && network === 'mastodon' && /\/missing\.png(\?.*)?$/i.test(avatar)) avatar = null
  if (!name && !avatar && !proofs) return null
  return proofs ? { name, avatar, proofs } : { name, avatar }
}

/** Une ligne de `network.member_identity` → l'identité servie ; null si elle est incomplète. */
export function toMemberIdentity(row: MemberIdentityRow): MemberIdentity | null {
  const name = cleanName(row.name)
  if (!row.user_id || !row.identity_id || !name || !isNetwork(row.name_network)) return null
  const avatarNetwork = row.avatar_network
  return {
    userId: row.user_id,
    identityId: row.identity_id,
    separate: row.separate === true,
    name,
    nameIsHandle: row.name_is_handle === true,
    nameNetwork: row.name_network,
    // La photo vient d'un compte Bluesky ou Mastodon, jamais de X (29/10).
    avatarUrl: avatarNetwork === 'bluesky' || avatarNetwork === 'mastodon' ? httpsImageUrl(row.avatar_url) : null,
    // Le badge se lit à part (memberIdentityService), puis se pose sur l'identité.
    badge: null,
  }
}

/** Les identités par membre (`user_id`), depuis les lignes de `network.member_identity`. */
export function memberIdentitiesByUser(rows: readonly MemberIdentityRow[]): Map<string, MemberIdentity> {
  const byUser = new Map<string, MemberIdentity>()
  for (const row of rows) {
    const identity = toMemberIdentity(row)
    if (identity && !byUser.has(identity.userId)) byUser.set(identity.userId, identity)
  }
  return byUser
}

/** Une ligne de `network.member_identity_accounts` : un compte lié de la personne. */
export type MemberIdentityAccountRow = {
  user_id: string
  identity_id: string
  account_id: string
  network: string
  identifier: string | null
  name: string | null
  avatar_url: string | null
  linked_at: string | Date
}

/**
 * Un compte lié, tel que les Réglages le proposent à la personne elle-même (son id peut donc sortir :
 * c'est ce que le choix désigne). `label` = son nom, sinon son identifiant.
 */
export type IdentityChoiceAccount = {
  id: string
  network: IdentityNetwork
  label: string
  isHandle: boolean
  identifier: string | null
  avatarUrl: string | null
}

/** Réglages › Mon nom et ma photo : l'identité servie, les choix possibles, le choix en vigueur. */
export type IdentitySettings = {
  name: string
  avatarUrl: string | null
  separate: boolean
  nameAccountId: string | null
  photoAccountId: string | null
  /** Les comptes X, Bluesky, Mastodon liés, dans l'ordre de liaison. */
  nameChoices: IdentityChoiceAccount[]
  /** Les comptes Bluesky et Mastodon liés qui ont une photo (jamais X). */
  photoChoices: IdentityChoiceAccount[]
}

/** Un seul changement à la fois : le compte du nom, celui de la photo, ou « séparément ». */
export type IdentityChoiceChange =
  | { nameAccountId: string }
  | { photoAccountId: string }
  | { separate: boolean }

/** Un choix écrit, avec la valeur d'avant (compte du nom ou de la photo, ou « séparément »). */
export type IdentityChoiceSaved = { before: string | boolean | null }

function linkedTime(value: string | Date): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time
}

function toChoice(row: MemberIdentityAccountRow): IdentityChoiceAccount | null {
  if (!row.account_id || !isNetwork(row.network)) return null
  const name = cleanName(row.name)
  const identifier = cleanName(row.identifier)
  const label = name ?? identifier
  if (!label) return null
  return {
    id: row.account_id,
    network: row.network,
    label,
    isHandle: name === null,
    identifier,
    avatarUrl: row.network === 'twitter' ? null : httpsImageUrl(row.avatar_url),
  }
}

/**
 * L'écran des Réglages depuis `network.member_identity` (une ligne, la personne) et
 * `network.member_identity_accounts` (ses comptes). null : pas d'identité calculable (aucun compte
 * lié qui ait un nom ou un identifiant).
 */
export function toIdentitySettings(
  identityRow: MemberIdentityRow | undefined,
  accountRows: readonly MemberIdentityAccountRow[],
): IdentitySettings | null {
  const identity = identityRow ? toMemberIdentity(identityRow) : null
  if (!identity) return null
  const choices = [...accountRows]
    .sort((a, b) => linkedTime(a.linked_at) - linkedTime(b.linked_at) || a.account_id.localeCompare(b.account_id))
    .map(toChoice)
    .filter((choice): choice is IdentityChoiceAccount => choice !== null)
  const photoChoices = choices.filter(choice => choice.network !== 'twitter' && choice.avatarUrl !== null)
  const nameAccountId = choices.some(choice => choice.id === identityRow?.name_account_id) ? identityRow!.name_account_id : null
  const photoAccountId = photoChoices.some(choice => choice.id === identityRow?.avatar_account_id) ? identityRow!.avatar_account_id : null
  return {
    name: identity.name,
    avatarUrl: identity.avatarUrl,
    separate: identity.separate,
    nameAccountId,
    photoAccountId,
    nameChoices: choices,
    photoChoices,
  }
}

/**
 * « Afficher chaque post sous le nom de son compte » change-t-il quelque chose (17/12) ? Il ne touche
 * que le nom et la photo des posts Bluesky et Mastodon : sans un de ces comptes, aucun post dans les
 * feeds ; avec un seul compte lié qui porte un nom (ou un identifiant), l'identité est déjà celle de
 * ce compte. Il faut donc un compte Bluesky ou Mastodon et au moins deux comptes dans `nameChoices`
 * (un compte Bluesky sans photo compte : seul le nom change). LinkedIn n'y est jamais.
 */
export function separateHasEffect(settings: Pick<IdentitySettings, 'nameChoices'>): boolean {
  return settings.nameChoices.length >= 2 && settings.nameChoices.some(choice => choice.network !== 'twitter')
}

/* ── Les écrans : l'identité à la place du nom et de la photo d'un compte ───────────────────── */

/** Une ligne de `"next-auth".social_accounts` : le membre à qui est un compte auteur de posts. */
export type AccountOwnerRow = {
  user_id: string
  provider: string
  provider_account_id: string | null
  username: string | null
  instance: string | null
}

/**
 * L'identité à montrer : null pour un membre qui a demandé « Montrer mes comptes séparément » —
 * il garde partout l'affichage d'avant, compte par compte (29/10).
 */
export function shownIdentity(identity: MemberIdentity | null | undefined): MemberIdentity | null {
  return identity && !identity.separate ? identity : null
}

/**
 * Le nom et la photo d'une ligne ou d'une carte (Relations, recherche, carte de profil) remplacés
 * par l'identité du membre ; inchangés pour un contact non membre ou « séparément ». La photo suit
 * l'identité, même absente : jamais celle d'un autre compte que celui que la règle retient. Le badge
 * (07/12) suit la personne, « séparément » compris.
 */
export function withMemberIdentity<T extends { name: string | null; avatarUrl: string | null; badge?: MemberBadge | null }>(
  item: T,
  identity: MemberIdentity | null | undefined,
): T {
  const shown = shownIdentity(identity)
  const badge = identity?.badge ?? null
  if (shown) return { ...item, name: shown.name, avatarUrl: shown.avatarUrl, badge }
  return badge ? { ...item, badge } : item
}

/** Une instance comme la base les compare : sans schéma ni « / » final, en minuscules. */
export function normalizeInstance(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()
}

/** La clé d'un compte Bluesky auteur : son DID. */
export function blueskyAuthorKey(did: string): string {
  return `b:${did.trim()}`
}

/** La clé d'un compte Mastodon auteur : `pseudo@instance`, en minuscules. */
export function mastodonAuthorKey(username: string, instance: string): string {
  return `m:${username.trim().replace(/^@/, '').toLowerCase()}@${normalizeInstance(instance)}`
}

/** La clé du compte d'une ligne de `social_accounts` ; null pour un autre réseau ou un compte incomplet. */
export function accountOwnerKey(row: AccountOwnerRow): string | null {
  if (row.provider === 'bluesky' && row.provider_account_id) return blueskyAuthorKey(row.provider_account_id)
  if (row.provider === 'mastodon' && row.username && normalizeInstance(row.instance)) {
    return mastodonAuthorKey(row.username, row.instance ?? '')
  }
  return null
}

/* ── Prévenir une fois (29/10 ; migration 103) ───────────────────────────────────────── */

/** La sheet « Un seul nom pour vos comptes » : l'identité montrée, et si la sheet de consentement feed a été vue. */
export type IdentityNotice = {
  name: string
  avatarUrl: string | null
  feedConsentSeen: boolean
}

/**
 * La sheet est due à un membre qui ne l'a jamais vue, dont au moins deux comptes liés se
 * rejoignent sous une identité, et qui n'a pas déjà demandé « séparément ». null sinon.
 */
export function identityNoticeFrom(
  settings: IdentitySettings | null,
  seen: boolean,
  feedConsentSeen: boolean,
): IdentityNotice | null {
  if (seen || !settings || settings.separate || settings.nameChoices.length < 2) return null
  return { name: settings.name, avatarUrl: settings.avatarUrl, feedConsentSeen }
}

/**
 * Sur quel écran elle peut s'ouvrir : nulle part tant que la sheet d'information du partage des
 * posts n'a pas été vue — elle s'ouvre sur toutes les pages de l'app depuis le 10/11 (131), elle le
 * dit déjà, et deux sheets ne s'empilent pas ; elle vient alors à la visite suivante. Jamais sur
 * Mon nom et ma photo (on y est).
 */
export function identityNoticeOpensOn(
  pathname: string,
  identitySettingsPath: string,
  feedConsentSeen: boolean,
): boolean {
  const path = pathname.replace(/\/+$/, '')
  if (path === identitySettingsPath) return false
  return feedConsentSeen
}

/**
 * Les étiquettes de communauté que les autres voient sur ma carte de profil (10/11) : celles
 * du nœud X de mon identité (`ProfileCommunityTags`, null sans nœud X — la carte n'en montre pas,
 * l'aperçu non plus), liées à la visibilité sur le graphe (`consent_names` = `all_consent`) :
 * - visible → `shown`, la communauté et la sous-communauté ;
 * - pas visible → `hidden` : personne ne voit sa communauté, sauf ses relations mutuelles
 *   (Relations, carte de profil, recherche : migration 153), l'aperçu le dit ;
 * - visibilité pas encore lue → null (rien plutôt qu'un état faux).
 * Réglages › Mon nom et ma photo, et sous « Visibilité sur le graphe » (Mes données).
 */
export type ProfileCommunityTags = { community: number; sub: string | null }

export type ProfileCommunityPreview =
  | { state: 'shown'; community: number; sub: string | null }
  | { state: 'hidden' }

export function profileCommunityPreview(tags: ProfileCommunityTags | null, visible: boolean | null): ProfileCommunityPreview | null {
  if (!tags || visible === null) return null
  if (!visible) return { state: 'hidden' }
  const sub = tags.sub && tags.sub.split('.')[0] === String(tags.community) ? tags.sub : null
  return { state: 'shown', community: tags.community, sub }
}
