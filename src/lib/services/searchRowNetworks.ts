import type { MyNetworkNetwork } from '../types/myNetwork'
import type { SearchAccount } from '../types/search'
import { toSearchAccount, withRowNetworks, type SearchAccountRow } from '../v3/search'
import { legalProfileTwitterIds } from '../v3/youtubeChannel'
import { linkedinAccountsOf } from './memberLinkedinService'
import { memberYoutubeAccountsOf } from './memberYoutubeService'
import { memberIdentitiesByIdentityOf } from './memberIdentityService'
import { withMemberIdentity } from '../v3/memberIdentity'
import { youtubeChannelsOf } from './publicAccountChannelsService'

/** Les id X de personne morale d'une ligne (sa clé `x:` ou ses comptes X). */
function legalTwitterIds(row: SearchAccountRow): string[] {
  return legalProfileTwitterIds({ id: row.person_key, level: row.level, accounts: row.accounts })
}

/** Les lignes dont une personne morale a une chaîne YouTube (094). Jamais bloquant. */
async function rowsWithChannel(userId: string, rows: readonly SearchAccountRow[], caller: string): Promise<ReadonlySet<string>> {
  const channels = await youtubeChannelsOf(userId, rows.flatMap(legalTwitterIds), caller)
  return new Set(rows.filter(row => legalTwitterIds(row).some(id => channels.has(id))).map(row => row.person_key))
}

/**
 * Des lignes de liste (recherche, comptes influents), avec les icônes que la base ne rend pas : le
 * LinkedIn d'un membre (101), la chaîne YouTube d'une personne morale (094) ou d'un membre (si
 * elle a des vidéos, 03/11) — comme sur leur
 * carte (28/10). Le réseau seul : le nom LinkedIn, la chaîne et leur lien restent dans la
 * carte, sous son quota. Et, pour un membre qui n'a pas demandé « séparément », son identité : son
 * nom et sa photo à la place du pseudo qui a matché (29/10 ; 102). Jamais bloquant.
 */
export async function toSearchAccountsWithNetworks(userId: string, rows: readonly SearchAccountRow[], caller: string): Promise<SearchAccount[]> {
  if (rows.length === 0) return []
  const [linkedin, youtube, memberYoutube, identities] = await Promise.all([
    linkedinAccountsOf(userId, rows.map(row => row.identity_id), caller),
    rowsWithChannel(userId, rows, caller),
    memberYoutubeAccountsOf(userId, rows.map(row => row.identity_id), caller),
    memberIdentitiesByIdentityOf(userId, rows.map(row => row.identity_id), caller),
  ])
  return rows.map(row => {
    const extra: MyNetworkNetwork[] = []
    if (youtube.has(row.person_key) || (row.identity_id && memberYoutube.has(row.identity_id))) extra.push('youtube')
    if (row.identity_id && linkedin.has(row.identity_id)) extra.push('linkedin')
    const account = withRowNetworks(toSearchAccount(row), extra)
    return row.identity_id ? withMemberIdentity(account, identities.get(row.identity_id)) : account
  })
}
