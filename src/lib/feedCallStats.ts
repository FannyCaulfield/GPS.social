/**
 * Les appels de l'app au service feed, comptés par minute et par issue dans Redis (26/11) : ce que
 * voit l'app quand le service tarde ou ne répond pas (« Feed service unreachable (TimeoutError) »).
 * Lu par `/admin` (Feed › La lecture, « À regarder » de l'accueil). Écrit par
 * `feed-api-repository.ts` à chaque appel ; ne lève jamais, n'attend rien (une coupure de Redis perd
 * le compte, pas la page du membre). Aucune donnée de membre : le genre d'appel et l'issue.
 *
 * Clés : `feedcalls:<genre>:<issue>:<minute>` (2 h) ; les échecs aussi par jour,
 * `feedcalls:day:<issue>:<AAAA-MM-JJ>` (95 jours).
 */
import { redis } from '@/lib/redis'
import { FEED_CALL_DAY_TTL, FEED_CALL_MINUTE_TTL, dayOf, feedCallDayKey, feedCallKey, minuteOf, type FeedCallKind, type FeedCallOutcome } from '@/lib/feedCallKeys'

export { outcomeOfError } from '@/lib/feedCallKeys'

/** Compte un appel, sans l'attendre ; jamais une erreur. */
export function recordFeedCall(kind: FeedCallKind, outcome: FeedCallOutcome, now = Date.now()): void {
  if (process.env.VITEST) return
  void (async () => {
    const key = feedCallKey(kind, outcome, minuteOf(now))
    if ((await redis.incr(key)) === 1) await redis.expire(key, FEED_CALL_MINUTE_TTL)
    if (outcome !== 'ok') {
      const day = feedCallDayKey(outcome, dayOf(now))
      if ((await redis.incr(day)) === 1) await redis.expire(day, FEED_CALL_DAY_TTL)
    }
  })().catch(() => undefined)
}
