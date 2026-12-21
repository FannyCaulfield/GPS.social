/**
 * Le badge « Certifié » / « Vérifié » à côté du nom d'un membre (Fanny, 07/12 ;
 * `docs/etat/ETAT_identite.md`, cadrage `CADRAGE_badge_certification_2026-12-07.md`).
 *
 * - **Certifié** : le badge bleu de Bluesky (`verification` du profil : Bluesky, ou un vérificateur
 *   que Bluesky reconnaît, a certifié que ce compte est bien celui qu'il dit).
 * - **Vérifié** : le compte prouve qu'il contrôle un nom de domaine — son pseudo Bluesky est ce
 *   domaine, ou un lien de son profil Mastodon porte `verified_at` (l'instance a vu le site
 *   renvoyer vers le compte). Ça ne dit pas qui il est.
 *
 * Lu à la connexion, gardé avec le nom et la photo du compte (`identity.platform_accounts.metadata
 * .profile.proofs`) ; servi avec l'identité du membre, à la lecture. Les personnes morales (08/12) :
 * les mêmes preuves, relues chaque nuit, dans `network.public_account_proofs` (179). Règles pures :
 * rien ici ne fait d'appel réseau.
 */

/** Ce qui est gardé d'une connexion (`metadata.profile.proofs`), en snake_case comme la base. */
export type StoredProofs = {
  /**
   * `trusted` (200, 21/12) : posé à `false` sur une certification collectée d'un émetteur que Bluesky ne
   * reconnaît pas (`network.bluesky_certifications`) ; absent = reconnu (les preuves gardées à la
   * connexion ne portent que des émetteurs reconnus : Bluesky ne renvoie qu'eux dans le profil).
   */
  certifications?: { issuer_did: string; issuer_name: string | null; issuer_handle: string | null; at: string | null; trusted?: boolean }[]
  /** `path` : le chemin d'un lien vérifié (`/mastodon` de github.com/mastodon) ; absent pour un domaine entier. */
  domains?: { domain: string; path?: string; kind: 'handle' | 'link'; at: string | null }[]
}

/**
 * Une certification Bluesky lue dans le profil. `issuer` : le nom et le pseudo du certificateur quand
 * la réponse les porte (`issuerDisplayName`, `issuerHandle` : vu le 07/12 sur une vraie réponse),
 * sinon null — à nommer par son profil.
 */
export type BlueskyCertification = { issuerDid: string; at: string | null; issuer?: IssuerProfile | null }

/** Le nom et le pseudo d'un certificateur (son profil public). */
export type IssuerProfile = { name: string | null; handle: string | null }

export type MemberBadgeLevel = 'certified' | 'verified'

/** Le badge servi au front. Aucun identifiant de compte (DID compris) n'en sort. */
export type MemberBadge = {
  /**
   * `certified` dès qu'un compte lié est certifié ; sinon `verified` (au moins un domaine). Les deux
   * preuves à la fois (une certification ET une adresse) : les deux icônes (Fanny, 08/12).
   */
  level: MemberBadgeLevel
  /** Des preuves d'une personne morale (relues chaque nuit, pas à la connexion) : le texte de la sheet le dit. */
  organisation?: boolean
  certifications: { name: string | null; handle: string | null; at: string | null }[]
  domains: {
    domain: string
    /**
     * Le chemin d'un lien vérifié Mastodon, '' pour un site entier. Un lien vérifié prouve une PAGE :
     * github.com/mastodon ne dit pas que le compte possède github.com — on montre `domain + path`.
     */
    path: string
    /** `bluesky_handle` : son pseudo Bluesky ; `mastodon_link` : un lien vérifié de son profil Mastodon. */
    via: 'bluesky_handle' | 'mastodon_link'
    /** Qui l'a vérifié : l'instance Mastodon du compte (son domaine) ; null pour Bluesky (le texte dit « Bluesky »). */
    verifier: string | null
    at: string | null
  }[]
}

/**
 * Le choix des certificateurs d'une lectrice (Fanny, 17/12 et 21/12 ; migration 200,
 * `network.certifier_choices`) : ce qu'elle a changé au défaut. Défaut : les émetteurs reconnus par
 * Bluesky cochés, les autres non. `hidden` : des reconnus décochés ; `shown` : des autres cochés.
 */
export type CertifierFilter = { hidden: ReadonlySet<string>; shown: ReadonlySet<string> }

export const DEFAULT_CERTIFIER_FILTER: CertifierFilter = { hidden: new Set(), shown: new Set() }

/** Le choix depuis ses lignes en base ; une ligne qui ne se lit pas est écartée. */
export function certifierFilterFrom(rows: readonly { issuer_did: unknown; shown: unknown }[]): CertifierFilter {
  const hidden = new Set<string>()
  const shown = new Set<string>()
  for (const row of rows) {
    if (typeof row.issuer_did !== 'string' || !DID.test(row.issuer_did) || typeof row.shown !== 'boolean') continue
    if (row.shown) shown.add(row.issuer_did)
    else hidden.add(row.issuer_did)
  }
  return hidden.size === 0 && shown.size === 0 ? DEFAULT_CERTIFIER_FILTER : { hidden, shown }
}

/** Rien de changé au défaut. */
export function isDefaultCertifierFilter(filter: CertifierFilter): boolean {
  return filter.hidden.size === 0 && filter.shown.size === 0
}

/**
 * Le feed « Vérifiés » à demander (21/12) : « tous » (`all`) dès qu'un émetteur non reconnu est coché,
 * sinon les « reconnus » (`trusted`).
 */
export function verifiedTierFor(filter: CertifierFilter): 'trusted' | 'all' {
  return filter.shown.size > 0 ? 'all' : 'trusted'
}

/** Ce certificateur compte-t-il pour cette lectrice ? */
export function certifierShown(issuerDid: string, trusted: boolean, filter: CertifierFilter): boolean {
  return trusted ? !filter.hidden.has(issuerDid) : filter.shown.has(issuerDid)
}

/**
 * Ce qu'une lectrice garde quand elle coche ou décoche un émetteur : `null` = revenir au défaut (la
 * ligne s'efface), sinon la valeur à garder.
 */
export function certifierChoiceToStore(trusted: boolean, checked: boolean): boolean | null {
  return checked === trusted ? null : checked
}

/** Une ligne lue en base : les preuves gardées d'un compte lié Bluesky ou Mastodon. */
export type MemberProofsRow = {
  user_id: string
  network: string
  /** Mastodon : l'instance du compte (`https://…`) ; Bluesky : ''. */
  instance: string | null
  proofs: unknown
}

const MAX_ITEMS = 10
const MAX_TEXT = 200
/** Un nom de domaine : des étiquettes séparées par des points, un TLD alphabétique. */
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const DID = /^did:(?:plc|web):[a-zA-Z0-9._:%-]{1,200}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/

/**
 * Les pseudos donnés par un hébergeur (`alice.bsky.social`) : le domaine est celui de l'hébergeur,
 * pas de la personne — pas une preuve. Liste tenue ici ; un pseudo sous un autre hébergeur passerait
 * pour un domaine vérifié jusqu'à ce qu'on l'ajoute.
 */
export const HOSTED_HANDLE_DOMAINS = ['bsky.social', 'eurosky.social', 'bsky.team', 'blacksky.app'] as const

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  return trimmed && trimmed.length <= MAX_TEXT ? trimmed : null
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null
  return Number.isNaN(Date.parse(value)) ? null : value
}

/** Un domaine propre (minuscules, sans point final, sans `www.`), ou null. */
export function cleanDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const domain = value.trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
  return DOMAIN.test(domain) ? domain : null
}

/**
 * Le domaine que prouve un pseudo Bluesky : le pseudo lui-même s'il n'est pas donné par un hébergeur
 * (ni un DID). `lemonde.fr` → `lemonde.fr` ; `alice.bsky.social` → null.
 */
export function blueskyHandleDomain(handle: unknown): string | null {
  const domain = typeof handle === 'string' ? cleanDomain(handle.replace(/^@/, '')) : null
  // `handle.invalid` : le pseudo que Bluesky montre quand le domaine ne se vérifie plus.
  if (!domain || domain.endsWith('.invalid')) return null
  if (HOSTED_HANDLE_DOMAINS.some(host => domain === host || domain.endsWith(`.${host}`))) return null
  return domain
}

/**
 * Les certifications valides d'un profil Bluesky (`app.bsky.actor.getProfile` → `verification`) :
 * seulement si le profil est certifié (`verifiedStatus: 'valid'`), et parmi elles celles que Bluesky
 * tient pour valides.
 */
export function blueskyCertifications(verification: unknown): BlueskyCertification[] {
  if (!verification || typeof verification !== 'object') return []
  const state = verification as { verifiedStatus?: unknown; verifications?: unknown }
  if (state.verifiedStatus !== 'valid' || !Array.isArray(state.verifications)) return []
  const seen = new Set<string>()
  const out: BlueskyCertification[] = []
  for (const item of state.verifications) {
    if (!item || typeof item !== 'object') continue
    const v = item as { issuer?: unknown; isValid?: unknown; createdAt?: unknown; issuerDisplayName?: unknown; issuerHandle?: unknown }
    if (v.isValid !== true || typeof v.issuer !== 'string' || !DID.test(v.issuer) || seen.has(v.issuer)) continue
    seen.add(v.issuer)
    const name = text(v.issuerDisplayName)
    const handle = cleanDomain(v.issuerHandle)
    out.push({ issuerDid: v.issuer, at: isoDate(v.createdAt), issuer: name || handle ? { name, handle } : null })
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

const PATH = /^(?:\/[A-Za-z0-9._~@%+-]{1,64}){1,4}$/

/** Un chemin d'adresse montrable (sans requête ni ancre, sans `/` final), '' pour la racine, null s'il ne se lit pas. */
export function cleanPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const path = value.replace(/\/+$/, '')
  if (path === '') return ''
  return PATH.test(path) ? path : null
}

/** Le premier lien `href="https://…"` d'un champ de profil Mastodon (du HTML) : son domaine et son chemin. */
function linkTarget(html: unknown): { domain: string; path: string } | null {
  if (typeof html !== 'string') return null
  const href = /href\s*=\s*"(https?:\/\/[^"\s]+)"/i.exec(html)?.[1]
  if (!href) return null
  try {
    const url = new URL(href.replace(/&amp;/g, '&'))
    const domain = cleanDomain(url.hostname)
    const path = cleanPath(url.pathname)
    return domain && path !== null ? { domain, path } : null
  } catch {
    return null
  }
}

/** Les liens vérifiés d'un profil Mastodon (`fields[].verified_at`) : domaine et chemin. */
export function mastodonVerifiedDomains(fields: unknown): { domain: string; path: string; at: string | null }[] {
  if (!Array.isArray(fields)) return []
  const out: { domain: string; path: string; at: string | null }[] = []
  for (const field of fields) {
    if (!field || typeof field !== 'object') continue
    const f = field as { value?: unknown; verified_at?: unknown }
    const at = isoDate(f.verified_at)
    if (!at) continue
    const target = linkTarget(f.value)
    if (target && !out.some(item => item.domain === target.domain && item.path === target.path)) out.push({ ...target, at })
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

/**
 * Les preuves à garder d'une connexion ; null s'il n'y en a aucune (la clé est alors retirée : un
 * badge retiré sur le réseau part à la connexion suivante).
 */
export function proofsToStore(input: {
  certifications?: readonly BlueskyCertification[]
  handleDomain?: string | null
  linkDomains?: readonly { domain: string; path?: string; at: string | null }[]
}): StoredProofs | null {
  const certifications = (input.certifications ?? []).slice(0, MAX_ITEMS).map(c => ({
    issuer_did: c.issuerDid,
    issuer_name: text(c.issuer?.name),
    issuer_handle: cleanDomain(c.issuer?.handle) ?? null,
    at: c.at,
  }))
  const domains: NonNullable<StoredProofs['domains']> = []
  if (input.handleDomain) domains.push({ domain: input.handleDomain, kind: 'handle', at: null })
  for (const link of input.linkDomains ?? []) {
    if (domains.length >= MAX_ITEMS) break
    domains.push({ domain: link.domain, ...(link.path ? { path: link.path } : {}), kind: 'link', at: link.at })
  }
  if (certifications.length === 0 && domains.length === 0) return null
  return {
    ...(certifications.length ? { certifications } : {}),
    ...(domains.length ? { domains } : {}),
  }
}

/** L'hôte d'une instance Mastodon gardée en `https://hôte`, ou null. */
function instanceHost(instance: string | null): string | null {
  if (!instance) return null
  return cleanDomain(instance.replace(/^https?:\/\//i, '').replace(/\/.*$/, ''))
}

/**
 * Le badge d'un membre, depuis les preuves gardées de ses comptes liés ; null s'il n'en a aucune.
 * Relu ici comme une donnée venue d'ailleurs : tout ce qui ne se lit pas est écarté.
 * `filter` (200, 21/12) : le choix des certificateurs de la lectrice ; une certification d'un
 * certificateur qu'elle ne garde pas n'existe pas pour elle (son badge disparaît s'il n'y a qu'elle).
 */
export function toMemberBadge(rows: readonly MemberProofsRow[], filter: CertifierFilter = DEFAULT_CERTIFIER_FILTER): MemberBadge | null {
  const certifications: MemberBadge['certifications'] = []
  const domains: MemberBadge['domains'] = []
  const seenIssuers = new Set<string>()
  for (const row of rows) {
    if (row.network !== 'bluesky' && row.network !== 'mastodon') continue
    if (!row.proofs || typeof row.proofs !== 'object') continue
    const proofs = row.proofs as { certifications?: unknown; domains?: unknown }
    if (row.network === 'bluesky' && Array.isArray(proofs.certifications)) {
      for (const item of proofs.certifications) {
        if (!item || typeof item !== 'object') continue
        const c = item as Record<string, unknown>
        if (typeof c.issuer_did !== 'string' || !DID.test(c.issuer_did) || seenIssuers.has(c.issuer_did)) continue
        if (!certifierShown(c.issuer_did, c.trusted !== false, filter)) continue
        seenIssuers.add(c.issuer_did)
        certifications.push({ name: text(c.issuer_name), handle: cleanDomain(c.issuer_handle), at: isoDate(c.at) })
      }
    }
    if (Array.isArray(proofs.domains)) {
      for (const item of proofs.domains) {
        if (!item || typeof item !== 'object') continue
        const d = item as Record<string, unknown>
        const domain = cleanDomain(d.domain)
        const path = d.path === undefined ? '' : cleanPath(d.path)
        if (!domain || path === null) continue
        const via = row.network === 'bluesky' && d.kind === 'handle' ? 'bluesky_handle'
          : row.network === 'mastodon' && d.kind === 'link' ? 'mastodon_link' : null
        if (!via || domains.some(x => x.domain === domain && x.path === path && x.via === via)) continue
        domains.push({ domain, path: via === 'mastodon_link' ? path : '', via, verifier: via === 'mastodon_link' ? instanceHost(row.instance) : null, at: isoDate(d.at) })
      }
    }
  }
  if (certifications.length === 0 && domains.length === 0) return null
  return {
    level: certifications.length > 0 ? 'certified' : 'verified',
    certifications: certifications.slice(0, MAX_ITEMS),
    domains: domains.slice(0, MAX_ITEMS),
  }
}

/** Les badges par membre (`user_id`), vus par une lectrice (`filter`, 200). */
export function memberBadgesByUser(rows: readonly MemberProofsRow[], filter: CertifierFilter = DEFAULT_CERTIFIER_FILTER): Map<string, MemberBadge> {
  const byUser = new Map<string, MemberProofsRow[]>()
  for (const row of rows) {
    if (!row.user_id) continue
    const list = byUser.get(row.user_id) ?? []
    list.push(row)
    byUser.set(row.user_id, list)
  }
  const out = new Map<string, MemberBadge>()
  for (const [userId, list] of byUser) {
    const badge = toMemberBadge(list, filter)
    if (badge) out.set(userId, badge)
  }
  return out
}

/** Une ligne lue en base : les preuves d'une personne morale sur un réseau (179). */
export type PublicAccountProofsRow = {
  public_account_id: string
  /** Son id X (texte) ; null sans compte X. */
  twitter_id: string | null
  /** Son pseudo X normalisé (minuscules, sans `@`) ; null sans. */
  twitter_username: string | null
  network: string
  /** Mastodon : son instance (`mastodon_instance`, hôte nu) ; Bluesky : ''. */
  instance: string | null
  proofs: unknown
}

/** Les badges de personnes morales, par id (`consent.public_accounts.id`), par id X et par pseudo X. */
export type PublicAccountBadges = {
  byId: ReadonlyMap<string, MemberBadge>
  byTwitterId: ReadonlyMap<string, MemberBadge>
  byUsername: ReadonlyMap<string, MemberBadge>
}

export const NO_PUBLIC_ACCOUNT_BADGES: PublicAccountBadges = { byId: new Map(), byTwitterId: new Map(), byUsername: new Map() }

/** Les badges des personnes morales (08/12) : mêmes règles que pour un membre, marqués `organisation`. */
export function publicAccountBadges(rows: readonly PublicAccountProofsRow[], filter: CertifierFilter = DEFAULT_CERTIFIER_FILTER): PublicAccountBadges {
  const byAccount = new Map<string, PublicAccountProofsRow[]>()
  for (const row of rows) {
    if (!row.public_account_id) continue
    const list = byAccount.get(row.public_account_id) ?? []
    list.push(row)
    byAccount.set(row.public_account_id, list)
  }
  const byId = new Map<string, MemberBadge>()
  const byTwitterId = new Map<string, MemberBadge>()
  const byUsername = new Map<string, MemberBadge>()
  for (const [id, list] of byAccount) {
    const badge = toMemberBadge(list.map(row => ({ user_id: id, network: row.network, instance: row.instance, proofs: row.proofs })), filter)
    if (!badge) continue
    const organisation: MemberBadge = { ...badge, organisation: true }
    byId.set(id, organisation)
    const twitterId = list[0].twitter_id
    if (twitterId) byTwitterId.set(twitterId, mergeBadges(byTwitterId.get(twitterId), organisation) ?? organisation)
    const username = list[0].twitter_username
    if (username) byUsername.set(username, mergeBadges(byUsername.get(username), organisation) ?? organisation)
  }
  return { byId, byTwitterId, byUsername }
}

/**
 * Deux badges de la même personne réunis (une personne morale qui est aussi membre, Fanny, 08/12) :
 * toutes les preuves des deux, sans doublon ; certifié si l'un l'est.
 */
export function mergeBadges(a: MemberBadge | null | undefined, b: MemberBadge | null | undefined): MemberBadge | null {
  if (!a) return b ?? null
  if (!b) return a
  const certifications = [...a.certifications]
  for (const item of b.certifications) {
    if (!certifications.some(c => c.name === item.name && c.handle === item.handle)) certifications.push(item)
  }
  const domains = [...a.domains]
  for (const item of b.domains) {
    if (!domains.some(d => d.domain === item.domain && d.path === item.path && d.via === item.via)) domains.push(item)
  }
  return {
    level: certifications.length > 0 ? 'certified' : 'verified',
    ...(a.organisation || b.organisation ? { organisation: true } : {}),
    certifications: certifications.slice(0, MAX_ITEMS),
    domains: domains.slice(0, MAX_ITEMS),
  }
}

const ACTOR_DID = /^did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9.-]{1,253})$/
const ACTOR_HANDLE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/**
 * Ce qu'on demande à `getProfiles` pour une personne morale (rattrapage) : son DID, sinon son pseudo
 * Bluesky (sans `@`, en minuscules) ; null s'il ne se lit pas.
 */
export function blueskyActor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const actor = value.trim().replace(/^@/, '')
  if (ACTOR_DID.test(actor)) return actor
  const handle = actor.toLowerCase()
  return ACTOR_HANDLE.test(handle) ? handle : null
}

/**
 * Le compte rendu par `accounts/lookup` de son instance est-il bien celui qu'on cherche ? Même id quand
 * on le connaît (un compte de membre) ; sinon même pseudo, local à l'instance (une personne morale :
 * son `mastodon_id` peut venir d'une autre instance, un id ne vaut que là où il a été donné).
 */
export function mastodonAccountMatches(account: unknown, expected: { username: string; accountId?: string | null }): boolean {
  if (!account || typeof account !== 'object') return false
  const found = account as { id?: unknown; acct?: unknown }
  if (expected.accountId) return String(found.id) === String(expected.accountId)
  return typeof found.acct === 'string' && found.acct.toLowerCase() === expected.username.toLowerCase()
}
