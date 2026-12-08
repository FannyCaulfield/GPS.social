import { z } from 'zod'
import type { UserAgentDevice } from '@/lib/v3/userAgentDevice'

/**
 * « Votre historique » (Réglages › Mes données, H1 ; 12/11 et 13/11/2026) — le contrat de
 * GET /api/users/history et GET /api/users/history/group, partagé par la route et l'écran.
 * État : docs/etat/ETAT_historique.md.
 *
 * Jamais renvoyé : une adresse IP (`ip_address`, `ip_address_full`), le user agent brut (seulement
 * navigateur et appareil), `handled_action` d'un signalement, `error_message` d'un job (le code
 * seul), le texte d'un post.
 */

export const HISTORY_FILTERS = ['all', 'consents', 'follows', 'posts', 'accounts', 'reports'] as const
export type HistoryFilter = (typeof HISTORY_FILTERS)[number]
export type HistoryCategory = Exclude<HistoryFilter, 'all'>

export const HISTORY_PAGE_SIZE = 30
export const HISTORY_GROUP_PAGE_SIZE = 50

/** Ce que montrent les consentements (les autres types ne sont pas montrés). */
export const HISTORY_CONSENT_TYPES = [
  'email_newsletter',
  'oep_newsletter',
  'research_participation',
  'personalized_support',
  'bluesky_dm',
  'mastodon_dm',
  'feed',
  'automatic_reconnect',
] as const
export type HistoryConsentType = (typeof HISTORY_CONSENT_TYPES)[number]

/** Ce que l'app a fait AU NOM de la personne (13/11) ; tout le reste, c'est elle. */
export const FOLLOW_TRIGGERS_BY_APP = ['automatic_reconnect', 'prospective'] as const

export type HistoryNetwork = 'bluesky' | 'mastodon' | 'twitter' | 'youtube' | 'linkedin' | 'fediverse'

export type HistoryFollowCounts = { network: 'bluesky' | 'mastodon'; followed: number; failed: number; pending: number }

export type HistoryEntry = { key: string; at: string } & (
  | { type: 'consent'; consent: HistoryConsentType; value: boolean; device: UserAgentDevice | null }
  | { type: 'graph_visibility'; visible: boolean; device: UserAgentDevice | null }
  | {
      type: 'follow_job'
      groupId: string
      /** `app` : reconnexion automatique, ou un contact arrivé plus tard (prospective). */
      by: 'you' | 'app'
      trigger: string
      status: string
      counts: HistoryFollowCounts[]
    }
  | {
      type: 'legacy_follow'
      groupId: string
      network: 'bluesky' | 'mastodon'
      count: number
    }
  | {
      type: 'unfollow_job'
      status: string
      accounts: Array<{ network: 'bluesky' | 'mastodon'; handle: string; state: 'done' | 'failed' | 'pending' }>
    }
  | { type: 'feed_action'; action: 'like' | 'unlike' | 'repost' | 'unrepost' | 'bookmark' | 'unbookmark'; network: HistoryNetwork | null; url: string | null; author: string | null }
  /** `root` (170, 27/11) : une réponse — le post de son fil ; null = un post publié (bouton +). */
  | { type: 'published'; images: number; root: string | null; links: Array<{ network: HistoryNetwork; url: string | null; uri: string | null }> }
  | { type: 'account'; action: 'link' | 'unlink'; network: HistoryNetwork | null; account: string | null }
  | { type: 'identity'; change: 'name' | 'photo' | 'separate'; network: HistoryNetwork | null; account: string | null; separate: boolean | null }
  | { type: 'report'; network: string; url: string | null; author: string | null; reason: string; handled: boolean }
  | { type: 'import'; network: 'twitter' | 'linkedin'; status: 'running' | 'done' | 'failed'; followers: number | null; following: number | null }
  /** Une archive X ou LinkedIn supprimée par la personne (journal, 184). */
  | { type: 'archive_delete'; network: 'twitter' | 'linkedin' }
  /** Une connexion à GPS.social (139, gardée un an) : le réseau, le navigateur et l'appareil. */
  | { type: 'sign_in'; network: HistoryNetwork | null; device: UserAgentDevice | null }
  /** La récupération du réseau Bluesky, Mastodon ou YouTube un jour donné (jobs.network_sync_jobs). */
  | { type: 'network_sync'; network: 'bluesky' | 'mastodon' | 'youtube'; status: 'done' | 'running' | 'reauth' | 'failed' }
)

export type HistoryEntryType = HistoryEntry['type']

export type HistoryPage = {
  entries: HistoryEntry[]
  nextCursor: string | null
  /**
   * Où commencent les historiques qui ne remontent pas loin (pas d'amorçage, 13/11) : le journal
   * (likes, partages, comptes liés et déliés, Mon nom et ma photo ; 136) et la reconnexion
   * automatique (12/11). null : rien encore.
   */
  since: { journal: string | null; automaticReconnect: string | null; signIns: string | null }
}

export type HistoryGroupAccount = {
  key: string
  network: 'bluesky' | 'mastodon'
  handle: string
  state: 'followed' | 'failed' | 'pending' | 'skipped'
  /** Le code d'un échec (`jobs.follow_job_items.error_code`), jamais le message. */
  error: string | null
}

export type HistoryGroupPage = { accounts: HistoryGroupAccount[]; nextCursor: string | null }

// ---------------------------------------------------------------------------------------------
// Curseurs : base64url sans padding (les filtres d'URL refusent `=` et `--`), validés par schéma.
// ---------------------------------------------------------------------------------------------

export const HISTORY_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,400}$/
const ISO_MICROS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

const PageCursorSchema = z.object({ v: z.literal(1), at: z.string().regex(ISO_MICROS), k: z.string().min(1).max(200) }).strict()
const GroupCursorSchema = z.object({ v: z.literal(1), g: z.string().min(1).max(200), k: z.string().min(1).max(200) }).strict()

export type HistoryPageCursor = z.infer<typeof PageCursorSchema>
export type HistoryGroupCursor = z.infer<typeof GroupCursorSchema>

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function decode<T>(schema: z.ZodType<T>, cursor: string): T | null {
  if (!HISTORY_CURSOR_PATTERN.test(cursor)) return null
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export const encodeHistoryCursor = (at: string, key: string) => encode({ v: 1, at, k: key })
export const decodeHistoryCursor = (cursor: string) => decode(PageCursorSchema, cursor)
/** Le curseur d'un groupe ne sert que pour CE groupe (`g`). */
export const encodeHistoryGroupCursor = (groupId: string, key: string) => encode({ v: 1, g: groupId, k: key })
export function decodeHistoryGroupCursor(cursor: string, groupId: string): HistoryGroupCursor | null {
  const parsed = decode(GroupCursorSchema, cursor)
  return parsed && parsed.g === groupId ? parsed : null
}

// ---------------------------------------------------------------------------------------------
// Groupes : un job de suivi (`job:<uuid>`) ou les suivis d'avant le v3 d'un jour et d'un réseau
// (`legacy:<réseau>:<AAAA-MM-JJ>`, jour de Paris).
// ---------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const HISTORY_GROUP_ID_PATTERN = /^(job:[0-9a-fA-F-]{36}|legacy:(bluesky|mastodon):\d{4}-\d{2}-\d{2})$/

export type HistoryGroupId =
  | { kind: 'job'; jobId: string }
  | { kind: 'legacy'; network: 'bluesky' | 'mastodon'; day: string }

export function parseHistoryGroupId(value: string): HistoryGroupId | null {
  if (!HISTORY_GROUP_ID_PATTERN.test(value)) return null
  const [kind, a, b] = value.split(':')
  if (kind === 'job') return UUID.test(a) ? { kind: 'job', jobId: a.toLowerCase() } : null
  const day = new Date(`${b}T00:00:00Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== b) return null
  return { kind: 'legacy', network: a as 'bluesky' | 'mastodon', day: b }
}

/** Les catégories d'un filtre. */
export function historyCategories(filter: HistoryFilter): HistoryCategory[] {
  return filter === 'all' ? ['consents', 'follows', 'posts', 'accounts', 'reports'] : [filter]
}

/** Un suivi lancé par l'app au nom de la personne ? */
export function followedByApp(trigger: string): boolean {
  return (FOLLOW_TRIGGERS_BY_APP as readonly string[]).includes(trigger)
}

/** `pseudo@instance` pour Mastodon (l'instance sans `https://`), le handle seul sinon. */
export function historyHandle(handle: string, instance: string | null | undefined): string {
  const clean = handle.trim().replace(/^@/, '')
  const host = (instance ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!host || clean.includes('@')) return clean
  return `${clean}@${host}`
}

// ---------------------------------------------------------------------------------------------
// L'écran : les entrées par jour (jour local du navigateur).
// ---------------------------------------------------------------------------------------------

/** AAAA-MM-JJ du jour local d'une date. */
export function localDayKey(at: string | Date): string {
  const date = typeof at === 'string' ? new Date(at) : at
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Les entrées, déjà triées du plus récent au plus ancien, regroupées par jour local (ordre gardé). */
export function groupHistoryByDay<T extends { at: string }>(entries: readonly T[]): Array<{ day: string; entries: T[] }> {
  const days: Array<{ day: string; entries: T[] }> = []
  for (const entry of entries) {
    const day = localDayKey(entry.at)
    const last = days[days.length - 1]
    if (last && last.day === day) last.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  return days
}

/** « today » / « yesterday » / null (une date ordinaire). */
export function relativeDay(day: string, now: Date = new Date()): 'today' | 'yesterday' | null {
  if (day === localDayKey(now)) return 'today'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  return day === localDayKey(yesterday) ? 'yesterday' : null
}

/** Une page de plus, sans une entrée déjà là (même clé). */
export function appendHistoryPage<T extends { key: string }>(current: readonly T[], next: readonly T[]): T[] {
  const seen = new Set(current.map((entry) => entry.key))
  return [...current, ...next.filter((entry) => !seen.has(entry.key))]
}

/** Le nom Umami d'un filtre (un nom par filtre, 13/11). */
export const HISTORY_FILTER_EVENTS = {
  all: 'history_filter_all_click',
  consents: 'history_filter_consents_click',
  follows: 'history_filter_follows_click',
  posts: 'history_filter_posts_click',
  accounts: 'history_filter_accounts_click',
  reports: 'history_filter_reports_click',
} as const satisfies Record<HistoryFilter, string>
