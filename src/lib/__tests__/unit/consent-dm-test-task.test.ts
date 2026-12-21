import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Accompagnement : un oui à `bluesky_dm` / `mastodon_dm` crée UN `test-dm` (le message d'accueil du
 * bot). Le 21/12, douze accueils partaient par personne : douze processus de l'app écoutaient la
 * même notification et créaient chacun sa tâche. L'insertion ignore maintenant le doublon
 * (ON CONFLICT DO NOTHING, index unique de la migration 202) ; null = déjà en file.
 */

const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }
vi.mock('@/lib/log_utils', () => ({ default: log }))
vi.mock('@/lib/consent/feed-consent-notifier', () => ({ notifyFeedConsentChange: vi.fn() }))
vi.mock('@/lib/repositories/consent/pg-newsletter-listing-repository', () => ({
  pgNewsletterListingRepository: { insertNewsletterListing: vi.fn(), deleteNewsletterListing: vi.fn() },
}))
const tasksMock = { deleteDmTasks: vi.fn(), pendingTaskExists: vi.fn(), createPendingTask: vi.fn() }
vi.mock('@/lib/repositories/jobs/pg-python-tasks-repository', () => ({ pgPythonTasksRepository: tasksMock }))

const { processConsentChange } = await import('@/lib/consent/process-consent-change')

const USER = '7f1c2a4e-1111-4222-8333-444455556666'

function dmYes(handle: string | null = 'alice@piaille.fr') {
  return {
    user_id: USER,
    consent_type: 'mastodon_dm' as const,
    consent_value: true,
    handle,
    metadata: { trigger_operation: 'INSERT' as const, timestamp: '2026-12-21T17:29:00Z' },
  }
}

describe('processConsentChange — test-dm du bot', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tasksMock.pendingTaskExists.mockResolvedValue(false)
  })

  it('crée un test-dm quand aucun n’est en file', async () => {
    tasksMock.createPendingTask.mockResolvedValue('task-1')
    await processConsentChange(dmYes())
    expect(tasksMock.createPendingTask).toHaveBeenCalledTimes(1)
    expect(tasksMock.createPendingTask).toHaveBeenCalledWith(USER, 'mastodon', 'test-dm', { handle: 'alice@piaille.fr' })
    expect(log.logInfo).toHaveBeenCalledWith('ConsentProcessing', 'Created pending test-dm task', 'mastodon', USER)
  })

  it('n’échoue pas quand l’index unique a écarté l’insertion (autre écouteur plus rapide)', async () => {
    tasksMock.createPendingTask.mockResolvedValue(null)
    await expect(processConsentChange(dmYes())).resolves.toBeUndefined()
    expect(log.logInfo).toHaveBeenCalledWith('ConsentProcessing', 'test-dm task already queued (unique index)', 'mastodon', USER)
    expect(log.logInfo).not.toHaveBeenCalledWith('ConsentProcessing', 'Created pending test-dm task', 'mastodon', USER)
  })

  it('douze traitements simultanés de la même notification : une seule tâche créée', async () => {
    // Les douze passent la vérification « déjà en attente ? » ; seule la première insertion gagne.
    let created = 0
    tasksMock.createPendingTask.mockImplementation(async () => (created++ === 0 ? 'task-1' : null))
    await Promise.all(Array.from({ length: 12 }, () => processConsentChange(dmYes())))
    expect(tasksMock.createPendingTask).toHaveBeenCalledTimes(12)
    const createdLogs = log.logInfo.mock.calls.filter((c) => c[1] === 'Created pending test-dm task')
    expect(createdLogs).toHaveLength(1)
  })

  it('ne tente rien si un test-dm est déjà en attente', async () => {
    tasksMock.pendingTaskExists.mockResolvedValue(true)
    await processConsentChange(dmYes())
    expect(tasksMock.createPendingTask).not.toHaveBeenCalled()
  })
})
