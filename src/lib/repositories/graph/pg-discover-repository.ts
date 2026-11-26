/**
 * « Explorer incognito » (`/discover`, la carte v3 sans compte) : les lectures publiques de la
 * migration 142 — comptes influents d'une communauté ou d'une sous-communauté, recherche des
 * personnes morales — et la carte de profil (144). La position d'une personne : `graphMapService.account` (118). Aucune ne prend de membre.
 */
import { transactionGraph } from '@/lib/database'
import logger from '@/lib/log_utils'
import type { DiscoverHandleNetwork, DiscoverInfluencer, DiscoverProfile, DiscoverProfileNetwork, DiscoverSearchAccount } from '@/lib/types/discover'

/** Plafond d'une lecture publique (57014 au-delà : 503 pour la recherche et la position). */
export const DISCOVER_READ_TIMEOUT_MS = 5_000

/** Fonction absente (42883) : 142 pas appliquée. */
export const PG_UNDEFINED_FUNCTION = '42883'
/** Paramètre refusé (22023) : une saisie trop courte après normalisation. */
export const PG_INVALID_PARAMETER_VALUE = '22023'

/** Seules les clés déjà rendues aux membres sortent : `i:<identité>` / `x:<id X>`. */
const PERSON_KEY = /^(?:i:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|x:-?[0-9]{1,19})$/
const NETWORKS: readonly DiscoverHandleNetwork[] = ['bluesky', 'mastodon', 'twitter']

function toNumber(value: number | string | null | undefined): number {
  return value === null || value === undefined ? Number.NaN : Number(value)
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function network(value: string | null | undefined): DiscoverHandleNetwork | null {
  return NETWORKS.includes(value as DiscoverHandleNetwork) ? (value as DiscoverHandleNetwork) : null
}

export const pgDiscoverRepository = {
  /**
   * Les comptes influents publics d'une communauté (`sub` null) ou d'une sous-communauté
   * (network.public_top_accounts, 142). Les erreurs remontent (le service les rend non bloquantes).
   */
  async topAccounts(community: number, sub: string | null, limit: number): Promise<DiscoverInfluencer[]> {
    type Row = {
      person_key: string | null
      name: string | null
      handle: string | null
      handle_network: string | null
      avatar_url: string | null
      followers: number | string | null
    }
    return transactionGraph(async (client) => {
      await client.query(`SET LOCAL statement_timeout = ${DISCOVER_READ_TIMEOUT_MS}`)
      const res = await client.query<Row>(
        'SELECT person_key, name, handle, handle_network, avatar_url, followers FROM network.public_top_accounts($1::integer, $2::text, $3::integer)',
        [community, sub, limit],
      )
      const rows: DiscoverInfluencer[] = []
      for (const row of res.rows) {
        if (!row.person_key || !PERSON_KEY.test(row.person_key)) continue
        const followers = toNumber(row.followers)
        if (!Number.isInteger(followers) || followers < 1) continue
        rows.push({
          key: row.person_key,
          name: text(row.name),
          handle: text(row.handle),
          handleNetwork: network(row.handle_network),
          avatarUrl: text(row.avatar_url),
          followers,
        })
      }
      return rows
    })
  },

  /**
   * Les comptes trouvés par une saisie (network.public_accounts_search : personnes morales, 142 ; et
   * membres visibles sur le graphe, 166), avec une
   * place dans la version en cours. Les erreurs remontent (42883, 22023, 57014 : le service tranche).
   */
  async search(query: string, limit: number): Promise<DiscoverSearchAccount[]> {
    type Row = {
      person_key: string | null
      name: string | null
      handle: string | null
      handle_network: string | null
      avatar_url: string | null
      community: number | string | null
    }
    return transactionGraph(async (client) => {
      await client.query(`SET LOCAL statement_timeout = ${DISCOVER_READ_TIMEOUT_MS}`)
      const res = await client.query<Row>(
        'SELECT person_key, name, handle, handle_network, avatar_url, community FROM network.public_accounts_search($1::text, $2::integer)',
        [query, limit],
      )
      const rows: DiscoverSearchAccount[] = []
      for (const row of res.rows) {
        const name = text(row.name)
        const community = toNumber(row.community)
        if (!row.person_key || !PERSON_KEY.test(row.person_key) || !name || !Number.isInteger(community)) continue
        rows.push({
          key: row.person_key,
          name,
          handle: text(row.handle),
          handleNetwork: network(row.handle_network),
          avatarUrl: text(row.avatar_url),
          community,
        })
      }
      return rows
    })
  },

  /**
   * La carte de profil sans compte (network.public_profile, 144). null : tout ce que la carte ne nomme
   * pas — la même réponse ; sans 144 (42883) : null, un avertissement. Les erreurs remontent.
   */
  async profile(key: string): Promise<DiscoverProfile | null> {
    type Row = {
      person_key: string | null
      name: string | null
      avatar_url: string | null
      community: number | string | null
      sub_community: string | null
      networks: string[] | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${DISCOVER_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>('SELECT * FROM network.public_profile($1::text)', [key])
        const row = res.rows[0]
        const name = text(row?.name)
        const community = toNumber(row?.community)
        if (!row || row.person_key !== key || !PERSON_KEY.test(key) || !name || !Number.isInteger(community)) return null
        const sub = text(row.sub_community)
        const networks = (row.networks ?? []).filter((n): n is DiscoverProfileNetwork => n === 'twitter' || n === 'bluesky' || n === 'mastodon')
        return {
          key,
          name,
          avatarUrl: text(row.avatar_url),
          community,
          sub: sub && /^[0-9]{1,4}\.[0-9]{1,4}$/.test(sub) ? sub : null,
          networks: [...new Set(networks)],
        }
      })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgDiscoverRepository.profile', 'network.public_profile missing (144 not applied)', 'anonymous')
        return null
      }
      throw error
    }
  },
}
