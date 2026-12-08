import logger from '@/lib/log_utils'
import { pgHistoryRepository, type HistoryGroupRow, type HistoryRow } from '@/lib/repositories/network/pg-history-repository'
import {
  HISTORY_CONSENT_TYPES,
  HISTORY_GROUP_PAGE_SIZE,
  HISTORY_PAGE_SIZE,
  encodeHistoryCursor,
  encodeHistoryGroupCursor,
  followedByApp,
  historyCategories,
  historyHandle,
  type HistoryConsentType,
  type HistoryEntry,
  type HistoryFilter,
  type HistoryFollowCounts,
  type HistoryGroupAccount,
  type HistoryGroupId,
  type HistoryGroupPage,
  type HistoryNetwork,
  type HistoryPage,
  type HistoryPageCursor,
} from '@/lib/v3/history'
import { userAgentDevice } from '@/lib/v3/userAgentDevice'

/**
 * « Votre historique » (H1) : la page et le dépli d'un groupe, à partir de pgHistoryRepository.
 * Les lignes deviennent des entrées typées ; ce qui ne se lit pas (type inconnu, valeur manquante)
 * est écarté plutôt que montré de travers.
 */

const SOURCE = 'History'
const NETWORKS: readonly HistoryNetwork[] = ['bluesky', 'mastodon', 'twitter', 'youtube', 'linkedin', 'fediverse']
const SINCE_TTL_MS = 60 * 60 * 1000

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const num = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : null
}
const network = (value: unknown): HistoryNetwork | null => (NETWORKS as readonly unknown[]).includes(value) ? (value as HistoryNetwork) : null
const followNetwork = (value: unknown): 'bluesky' | 'mastodon' | null => (value === 'bluesky' || value === 'mastodon' ? value : null)

/** Une ligne de la requête → une entrée de la page ; null : illisible, pas montrée. */
export function toHistoryEntry(row: HistoryRow): HistoryEntry | null {
  const base = { key: row.key, at: row.at }
  const d = row.data ?? {}
  switch (row.type) {
    case 'consent': {
      if (!(HISTORY_CONSENT_TYPES as readonly unknown[]).includes(d.consent) || typeof d.value !== 'boolean') return null
      return { ...base, type: 'consent', consent: d.consent as HistoryConsentType, value: d.value, device: userAgentDevice(str(d.ua)) }
    }
    case 'graph_visibility': {
      if (typeof d.value !== 'string') return null
      return { ...base, type: 'graph_visibility', visible: d.value === 'all_consent', device: userAgentDevice(str(d.ua)) }
    }
    case 'follow_job': {
      const id = str(d.id)
      const trigger = str(d.trigger)
      if (!id || !trigger) return null
      const counts: HistoryFollowCounts[] = Array.isArray(d.counts)
        ? d.counts.flatMap((count: Record<string, unknown>) => {
            const net = followNetwork(count?.network)
            return net ? [{ network: net, followed: num(count.followed) ?? 0, failed: num(count.failed) ?? 0, pending: num(count.pending) ?? 0 }] : []
          })
        : []
      return { ...base, type: 'follow_job', groupId: `job:${id}`, by: followedByApp(trigger) ? 'app' : 'you', trigger, status: str(d.status) ?? 'pending', counts }
    }
    case 'unfollow_job': {
      const accounts = Array.isArray(d.accounts)
        ? d.accounts.flatMap((account: Record<string, unknown>) => {
            const net = followNetwork(account?.network)
            const handle = str(account?.handle)
            if (!net || !handle) return []
            const status = account.status
            const state: 'done' | 'failed' | 'pending' =
              status === 'unfollowed' || status === 'not_following' ? 'done' : status === 'failed_retry' || status === 'skipped' ? 'failed' : 'pending'
            return [{ network: net, handle: historyHandle(handle, str(account.instance)), state }]
          })
        : []
      if (accounts.length === 0) return null
      return { ...base, type: 'unfollow_job', status: str(d.status) ?? 'pending', accounts }
    }
    case 'legacy_follow': {
      const net = followNetwork(d.network)
      const day = str(d.day)
      const count = num(d.count)
      if (!net || !day || !count) return null
      return { ...base, type: 'legacy_follow', groupId: `legacy:${net}:${day}`, network: net, count }
    }
    case 'journal': {
      const detail = (d.detail && typeof d.detail === 'object' ? d.detail : {}) as Record<string, unknown>
      const platform = network(d.platform)
      switch (d.kind) {
        case 'like':
        case 'unlike':
        case 'repost':
        case 'unrepost':
        case 'bookmark':
        case 'unbookmark':
          return { ...base, type: 'feed_action', action: d.kind, network: platform, url: str(d.url), author: str(d.author) }
        case 'account_link':
        case 'account_unlink':
          return { ...base, type: 'account', action: d.kind === 'account_link' ? 'link' : 'unlink', network: platform, account: str(detail.account) }
        case 'identity_change': {
          const change = detail.change
          if (change !== 'name' && change !== 'photo' && change !== 'separate') return null
          return {
            ...base,
            type: 'identity',
            change,
            network: platform,
            account: str(detail.account),
            separate: typeof detail.separate === 'boolean' ? detail.separate : null,
          }
        }
        case 'archive_delete':
          return d.platform === 'twitter' || d.platform === 'linkedin' ? { ...base, type: 'archive_delete', network: d.platform } : null
        case 'sign_in': {
          const browser = str(detail.browser)
          const device = str(detail.device)
          return { ...base, type: 'sign_in', network: platform, device: browser || device ? { browser, device } : null }
        }
        default:
          return null
      }
    }
    case 'network_sync': {
      const net = d.network === 'bluesky' || d.network === 'mastodon' || d.network === 'youtube' ? d.network : null
      const status = d.status === 'done' || d.status === 'running' || d.status === 'reauth' || d.status === 'failed' ? d.status : null
      if (!net || !status) return null
      return { ...base, type: 'network_sync', network: net, status }
    }
    case 'published': {
      const links = Array.isArray(d.links)
        ? d.links.flatMap((link: Record<string, unknown>) => {
            const net = network(link?.network)
            return net ? [{ network: net, url: str(link.url), uri: str(link.uri) }] : []
          })
        : []
      if (links.length === 0) return null
      return { ...base, type: 'published', images: num(d.images) ?? 0, root: str(d.root), links }
    }
    case 'import': {
      const jobType = d.jobType
      const net = jobType === 'linkedin_archive_import' ? 'linkedin' : jobType == null || jobType === 'large_file_import' || jobType === 'direct_import' ? 'twitter' : null
      if (!net) return null
      const status = d.status === 'completed' ? 'done' : d.status === 'failed' ? 'failed' : 'running'
      return { ...base, type: 'import', network: net, status, followers: num(d.followers), following: num(d.following) }
    }
    case 'report': {
      const reason = str(d.reason)
      const platform = str(d.platform)
      if (!reason || !platform) return null
      return { ...base, type: 'report', network: platform, url: str(d.url), author: str(d.author), reason, handled: d.handled === true }
    }
    default:
      return null
  }
}

function toGroupAccount(row: HistoryGroupRow): HistoryGroupAccount | null {
  const net = followNetwork(row.network)
  const handle = str(row.handle)
  if (!net || !handle) return null
  const state: HistoryGroupAccount['state'] =
    row.status === 'followed' ? 'followed' : row.status === 'unavailable' || row.status === 'failed_retry' ? 'failed' : row.status === 'skipped' ? 'skipped' : 'pending'
  return { key: row.key, network: net, handle: historyHandle(handle, row.instance), state, error: state === 'failed' ? str(row.error_code) : null }
}

let sinceCache: { at: number; value: HistoryPage['since'] } | null = null

/** Où commencent le journal et la reconnexion automatique — gardé 1 h par processus ; jamais bloquant. */
async function since(): Promise<HistoryPage['since']> {
  if (sinceCache && Date.now() - sinceCache.at < SINCE_TTL_MS) return sinceCache.value
  try {
    const value = await pgHistoryRepository.since()
    sinceCache = { at: Date.now(), value }
    return value
  } catch (error) {
    logger.logWarning(SOURCE, 'since', 'History start dates unavailable', undefined, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return { journal: null, automaticReconnect: null, signIns: null }
  }
}

/** Pour les tests. */
export function resetHistorySinceCache() {
  sinceCache = null
}

export const historyService = {
  async page(userId: string, filter: HistoryFilter, cursor: HistoryPageCursor | null): Promise<HistoryPage> {
    const [rows, starts] = await Promise.all([
      pgHistoryRepository.page(userId, historyCategories(filter), HISTORY_PAGE_SIZE + 1, cursor ? { at: cursor.at, key: cursor.k } : null),
      since(),
    ])
    const more = rows.length > HISTORY_PAGE_SIZE
    const kept = rows.slice(0, HISTORY_PAGE_SIZE)
    const last = kept[kept.length - 1]
    return {
      entries: kept.map(toHistoryEntry).filter((entry): entry is HistoryEntry => entry !== null),
      // Le curseur suit la dernière LIGNE lue (même écartée) : la suite ne la relit pas.
      nextCursor: more && last ? encodeHistoryCursor(last.at, last.key) : null,
      since: starts,
    }
  },

  /** null : job inconnu ou d'une autre personne. */
  async group(userId: string, group: HistoryGroupId, groupId: string, afterKey: string | null): Promise<HistoryGroupPage | null> {
    const limit = HISTORY_GROUP_PAGE_SIZE + 1
    let rows: HistoryGroupRow[] | null
    if (group.kind === 'job') {
      const afterId = afterKey && /^\d{1,19}$/.test(afterKey) ? Number(afterKey) : null
      rows = await pgHistoryRepository.jobAccounts(userId, group.jobId, limit, afterId)
    } else {
      rows = await pgHistoryRepository.legacyAccounts(userId, group.network, group.day, limit, afterKey)
    }
    if (rows === null) return null
    const more = rows.length > HISTORY_GROUP_PAGE_SIZE
    const kept = rows.slice(0, HISTORY_GROUP_PAGE_SIZE)
    const last = kept[kept.length - 1]
    return {
      accounts: kept.map(toGroupAccount).filter((account): account is HistoryGroupAccount => account !== null),
      nextCursor: more && last ? encodeHistoryGroupCursor(groupId, last.key) : null,
    }
  },
}
