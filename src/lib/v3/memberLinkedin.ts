import type { MyNetworkAccount } from '@/lib/types/myNetwork'

/**
 * Le LinkedIn d'un membre sur ses cartes de profil (28/10) : le prénom et le nom de sa
 * connexion LinkedIn, un lien vers sa page quand ce nom ne désigne qu'une relation importée des
 * archives (`network.member_linkedin`, 101). Jamais l'e-mail : c'est le seul « pseudo » que la base
 * garde pour LinkedIn (`social_accounts.username`). Règles pures.
 */

/** Ce que l'app garde de la connexion LinkedIn (`identity.platform_accounts.metadata.linkedin`). */
export type StoredLinkedinName = {
  name: string | null
  given_name: string | null
  family_name: string | null
}

/** Une ligne de `network.member_linkedin`. */
export type MemberLinkedinRow = {
  identity_id: string
  name: string | null
  profile_slug: string | null
}

const MAX_NAME = 200
const MAX_SLUG = 200

/** Un morceau de nom gardable : bords retirés, ni vide, ni trop long, ni rien qui contienne « @ ». */
function namePart(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed || trimmed.length > MAX_NAME || trimmed.includes('@')) return null
  return trimmed
}

/** Le nom à garder depuis le profil OIDC de LinkedIn ; null s'il n'y a rien (jamais l'e-mail). */
export function linkedinNameToStore(profile: { name?: unknown; given_name?: unknown; family_name?: unknown }): StoredLinkedinName | null {
  const stored = { name: namePart(profile.name), given_name: namePart(profile.given_name), family_name: namePart(profile.family_name) }
  return stored.name || stored.given_name || stored.family_name ? stored : null
}

/** L'adresse publique d'une page LinkedIn depuis son `profile_url_normalized` ; null s'il n'en est pas un. */
export function linkedinProfileUrl(slug: string | null | undefined): string | null {
  if (!slug || slug.length > MAX_SLUG || /[\s/?#\\]/.test(slug)) return null
  return `https://www.linkedin.com/in/${encodeURIComponent(slug)}`
}

/** Le compte LinkedIn d'une carte : `handle` = le nom, `accountId` = le bout d'adresse (ou null). */
export function toLinkedinAccount(row: Pick<MemberLinkedinRow, 'name' | 'profile_slug'>): MyNetworkAccount | null {
  const name = namePart(row.name)
  if (!name) return null
  return {
    network: 'linkedin',
    accountId: linkedinProfileUrl(row.profile_slug) ? row.profile_slug : null,
    handle: name,
    instance: null,
    followedViaGps: false,
  }
}

/** Les comptes LinkedIn par identité, depuis les lignes de `network.member_linkedin`. */
export function linkedinAccountsByIdentity(rows: readonly MemberLinkedinRow[]): ReadonlyMap<string, MyNetworkAccount> {
  const accounts = new Map<string, MyNetworkAccount>()
  for (const row of rows) {
    const account = toLinkedinAccount(row)
    if (account && !accounts.has(row.identity_id)) accounts.set(row.identity_id, account)
  }
  return accounts
}

/** Le compte LinkedIn ajouté aux comptes d'une ligne, après les autres ; celui d'avant est remplacé. */
export function withLinkedinAccount<T extends { accounts: MyNetworkAccount[] }>(item: T, account: MyNetworkAccount | null | undefined): T {
  if (!account) return item
  return { ...item, accounts: [...item.accounts.filter((existing) => existing.network !== 'linkedin'), account] }
}
