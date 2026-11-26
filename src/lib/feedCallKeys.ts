/**
 * Les appels de l'app au service feed : les genres, les issues, les clés de Redis (26/11). Pur (aucun
 * import serveur) : lu par l'admin dans le navigateur ; l'écriture est dans `feedCallStats.ts`.
 *
 * Clés : `feedcalls:<genre>:<issue>:<minute>` (2 h) ; les échecs aussi par jour,
 * `feedcalls:day:<issue>:<AAAA-MM-JJ>` (95 jours).
 */
export const FEED_CALL_KINDS = ['feed', 'replies', 'author'] as const
export type FeedCallKind = (typeof FEED_CALL_KINDS)[number]
export const FEED_CALL_OUTCOMES = ['ok', 'timeout', 'unreachable', 'http_error'] as const
export type FeedCallOutcome = (typeof FEED_CALL_OUTCOMES)[number]
export const FEED_CALL_FAILURES: readonly FeedCallOutcome[] = ['timeout', 'unreachable', 'http_error']

export const FEED_CALL_MINUTE_TTL = 2 * 3600
export const FEED_CALL_DAY_TTL = 95 * 86_400

export const minuteOf = (ms: number) => Math.floor(ms / 60_000) * 60
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const feedCallKey = (kind: FeedCallKind, outcome: FeedCallOutcome, minute: number) => `feedcalls:${kind}:${outcome}:${minute}`
export const feedCallDayKey = (outcome: FeedCallOutcome, day: string) => `feedcalls:day:${outcome}:${day}`

/** L'issue d'un appel qui a levé : le délai dépassé à part, le reste (refus, DNS, coupure) injoignable. */
export function outcomeOfError(error: unknown): FeedCallOutcome {
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
}

