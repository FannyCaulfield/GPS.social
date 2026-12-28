import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La synchro d'activité (28/12) : le réglage, le verrou d'un quart d'heure, l'échec silencieux, et ce
 * que les requêtes demandent à la base. Les conditions elles-mêmes, sur vraie base :
 * integration/pg-network-sync-jobs-repository.test.ts. Redis, base et logger mockés.
 */
const setNxEx = vi.fn()
const queryJobs = vi.fn()
const queryNextAuth = vi.fn()
const logError = vi.fn()

vi.mock('@/lib/redis', () => ({ redis: { setNxEx, get: vi.fn(), set: vi.fn(), lpush: vi.fn() } }))
vi.mock('@/lib/database', () => ({ queryJobs, queryNextAuth, queryNetwork: vi.fn() }))
vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({ pgUserRepository: { touchLastSeen: vi.fn(async () => true) } }))
vi.mock('@/lib/log_utils', () => ({ default: { logError, logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() } }))

const { activitySyncHours, queueActivitySyncs } = await import('@/lib/services/networkSyncActivityService')
const { pgNetworkSyncJobsRepository } = await import('@/lib/repositories/jobs/pg-network-sync-jobs-repository')
const { pgOnboardingResultsRepository } = await import('@/lib/repositories/network/pg-onboarding-results-repository')
const { touchUserPresence } = await import('@/lib/services/providerAccountSyncService')

const USER = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NETWORK_SYNC_ACTIVITY_HOURS = '6'
  setNxEx.mockResolvedValue(true)
  queryJobs.mockResolvedValue({ rows: [] })
  queryNextAuth.mockResolvedValue({ rows: [] })
})
afterEach(() => {
  delete process.env.NETWORK_SYNC_ACTIVITY_HOURS
})

describe('le réglage NETWORK_SYNC_ACTIVITY_HOURS', () => {
  it.each([['', null], ['  ', null], ['six', null], ['6h', null], ['0', null], ['-1', null], ['Infinity', null], ['6', 6], [' 1 ', 1], ['0.5', 0.5]])(
    '%s → %s', (raw, hours) => expect(activitySyncHours(raw as string)).toBe(hours))

  it('absente, éteint : ni Redis ni base', async () => {
    delete process.env.NETWORK_SYNC_ACTIVITY_HOURS
    expect(activitySyncHours()).toBeNull()
    expect(await queueActivitySyncs(USER)).toEqual([])
    expect(setNxEx).not.toHaveBeenCalled()
    expect(queryJobs).not.toHaveBeenCalled()
  })
})

describe('le déclencheur', () => {
  it('son propre verrou, 15 min, puis la base avec le nombre d’heures', async () => {
    queryJobs.mockResolvedValue({ rows: [{ provider: 'bluesky' }] })
    expect(await queueActivitySyncs(USER)).toEqual(['bluesky'])
    expect(setNxEx).toHaveBeenCalledWith(`presence:network_sync:${USER}`, '1', 900)
    expect(queryJobs.mock.calls[0][1]).toEqual([USER, 6])
  })

  it('verrou pris : aucune requête ; Redis injoignable : la base décide', async () => {
    setNxEx.mockResolvedValue(false)
    await queueActivitySyncs(USER)
    expect(queryJobs).not.toHaveBeenCalled()
    setNxEx.mockResolvedValue(null)
    await queueActivitySyncs(USER)
    expect(queryJobs).toHaveBeenCalledTimes(1)
  })

  it('un échec se journalise et ne remonte pas', async () => {
    queryJobs.mockRejectedValue(new Error('base en panne'))
    await expect(queueActivitySyncs(USER)).resolves.toEqual([])
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('touchUserPresence le lance sans l’attendre, et rend la même chose qu’avant s’il échoue', async () => {
    queryJobs.mockRejectedValue(new Error('base en panne'))
    await expect(touchUserPresence(USER)).resolves.toEqual({ touched: true, queuedJobs: [] })
    await vi.waitFor(() => expect(logError).toHaveBeenCalledTimes(1))
    expect(queryJobs).toHaveBeenCalledTimes(1)
  })
})

describe('les requêtes', () => {
  const lastSql = () => (queryJobs.mock.calls.at(-1)![0] as string).replace(/\s+/g, ' ')

  it('l’INSERT porte chaque condition, une clé à lui et un seul essai', async () => {
    await pgNetworkSyncJobsRepository.enqueueDueActivitySyncs(USER, 6)
    const sql = lastSql()
    expect(sql).toContain("'user_activity:' || $1::text || ':' || p.provider || ':full_sync', 'pending', 'user_activity', 1")
    expect(sql).toContain("(VALUES ('bluesky'), ('mastodon'))")
    expect(sql).toContain("latest.created_at <= now() - $2::float8 * interval '1 hour'")
    expect(sql).toContain("latest.status <> 'needs_reauth'")
    expect(sql).toMatch(/AND EXISTS \( SELECT 1 FROM jobs\.network_sync_jobs j WHERE [^)]*j\.status IN \('success', 'partial'\)/)
    expect(sql).toMatch(/AND NOT EXISTS \( SELECT 1 FROM jobs\.network_sync_jobs j WHERE [^)]*j\.status IN \('pending', 'running', 'retrying'\)/)
    expect(sql).toContain('"next-auth".accounts a')
    expect(sql).toContain('ON CONFLICT (dedupe_key)')
  })

  it('le statut ignore une synchro d’activité en cours ou en échec, pas une reconnexion à demander', async () => {
    await pgNetworkSyncJobsRepository.getLatestJobsForUser(USER)
    expect(lastSql()).toContain("(triggered_by <> 'user_activity' OR status IN ('success', 'partial', 'needs_reauth'))")
  })

  it('l’empreinte ne bouge que si elle a changé le réseau (même règle que la migration 211)', async () => {
    await pgOnboardingResultsRepository.getJobsFingerprint(USER)
    expect(lastSql()).toContain(
      "(nsj.triggered_by <> 'user_activity' OR (nsj.status IN ('success', 'partial') AND nsj.payload ->> 'network_changed' IS DISTINCT FROM 'false'))")
  })
})
