import logger from '../log_utils'
import { redis } from '../redis'
import { MAP_SCREEN_DAILY_QUOTA } from '../types/graphMap'
import { SEARCH_DAILY_QUOTA, SEARCH_PROFILE_DAILY_QUOTA } from '../types/search'

/**
 * Les deux quotas à la journée de la recherche (13/10/2026) ; le jour change à minuit UTC.
 *
 * - `search` (S6) : 100 appels AVEC UNE SAISIE à GET /api/search par jour et par personne, toutes
 *   chips confondues. Un appel à champ vide ne compte pas (« Tous » y est déjà borné à 100 comptes
 *   par jour, en base).
 * - `profile` (S8) : 500 cartes ouvertes par jour et par personne — chaque appel à
 *   GET /api/search/profile, la seule lecture qui rend les comptes d'une personne.
 * - `mapScreen` (carte, C3, 15/10) : 30 appuis sur « @ » par jour et par personne — chaque
 *   appel à GET /api/graph/v3/map/screen (jusqu'à 100 personnes suivables, avec leurs pseudos).
 *
 * - Le compteur vit dans Redis, une clé par personne et par jour : un identifiant et un nombre,
 *   jamais la saisie ni les personnes consultées. La limite de débit des routes vit dans la
 *   mémoire du processus et repart de zéro à chaque déploiement : un quota à la journée ne peut
 *   pas y être.
 * - Redis en panne : la lecture continue, le compte se tient dans la mémoire du processus
 *   (approximatif : remis à zéro par un redémarrage), avec un avertissement au journal.
 * - Quota atteint : une alerte au journal, une seule fois par personne et par jour (au premier
 *   appel refusé).
 */
const KEY_TTL_SECONDS = 48 * 60 * 60

export type SearchQuotaKind = 'search' | 'profile' | 'mapScreen'
export type SearchQuotaResult = { allowed: true } | { allowed: false; retryAfter: number }

const QUOTAS: Record<SearchQuotaKind, { limit: number; prefix: string; alert: string }> = {
  search: { limit: SEARCH_DAILY_QUOTA, prefix: 'search:quota', alert: 'Daily search quota reached' },
  profile: { limit: SEARCH_PROFILE_DAILY_QUOTA, prefix: 'search:profile_quota', alert: 'Daily search profile quota reached' },
  mapScreen: { limit: MAP_SCREEN_DAILY_QUOTA, prefix: 'map:screen_quota', alert: 'Daily map screen selection quota reached' },
}

/** Le jour UTC, `AAAAMMJJ`. */
export function searchQuotaDay(now: Date): string {
  return now.toISOString().slice(0, 10).replace(/-/g, '')
}

/** Secondes jusqu'au prochain minuit UTC (au moins 1). */
export function secondsUntilUtcMidnight(now: Date): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Math.max(1, Math.ceil((midnight - now.getTime()) / 1000))
}

export const searchQuotaKey = (userId: string, day: string, kind: SearchQuotaKind = 'search') =>
  `${QUOTAS[kind].prefix}:${userId}:${day}`

/** Le repli quand Redis ne répond pas : les comptes du jour, par quota et par personne, dans ce processus. */
const fallback = { day: '', counts: new Map<string, number>(), warned: false }

function countInMemory(kind: SearchQuotaKind, userId: string, day: string): number {
  if (fallback.day !== day) {
    fallback.day = day
    fallback.counts.clear()
    fallback.warned = false
  }
  if (!fallback.warned) {
    fallback.warned = true
    logger.logWarning('Service', 'searchQuota.consume',
      'Redis unavailable: daily search quota counted in process memory', userId)
  }
  const key = `${kind}:${userId}`
  const count = (fallback.counts.get(key) ?? 0) + 1
  fallback.counts.set(key, count)
  return count
}

/** Pour les tests : oublie le repli en mémoire. */
export function resetSearchQuotaFallback(): void {
  fallback.day = ''
  fallback.counts.clear()
  fallback.warned = false
}

async function consume(kind: SearchQuotaKind, userId: string, now: Date): Promise<SearchQuotaResult> {
  const { limit, alert } = QUOTAS[kind]
  const day = searchQuotaDay(now)
  const key = searchQuotaKey(userId, day, kind)

  // `redis.incr` rend null sur une panne (et la journalise) : jamais d'exception ici.
  let count = await redis.incr(key)
  if (count === null) {
    count = countInMemory(kind, userId, day)
  } else if (count === 1) {
    await redis.expire(key, KEY_TTL_SECONDS)
  }

  if (count <= limit) return { allowed: true }
  if (count === limit + 1) {
    logger.logWarning('Service', 'searchQuota.consume', alert, userId, { quota: limit, day })
  }
  return { allowed: false, retryAfter: secondsUntilUtcMidnight(now) }
}

/**
 * Compte une recherche avec saisie et dit si elle est permise. À appeler une fois la requête
 * validée (un 400 ne compte pas), avant de lire la base.
 */
export function consumeSearchQuota(userId: string, now: Date = new Date()): Promise<SearchQuotaResult> {
  return consume('search', userId, now)
}

/** Compte une carte ouverte (GET /api/search/profile) et dit si elle est permise. Mêmes règles. */
export function consumeSearchProfileQuota(userId: string, now: Date = new Date()): Promise<SearchQuotaResult> {
  return consume('profile', userId, now)
}

/** Compte un appui sur « @ » de la carte (GET /api/graph/v3/map/screen) et dit s'il est permis. Mêmes règles. */
export function consumeMapScreenQuota(userId: string, now: Date = new Date()): Promise<SearchQuotaResult> {
  return consume('mapScreen', userId, now)
}
