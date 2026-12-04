import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Propagation du consentement `feed` vers le service (POST /ingest/consent) : le notifier et le
 * cas `feed` de processConsentChange. Entièrement mocké (`TEST_SKIP_DB=1`) : comptes sociaux,
 * Redis, repositories, logger et fetch.
 */

const mockAccounts = vi.fn()
const mockFeedState = vi.fn()
const mockConsentTimestamp = vi.fn()
const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }

vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({
  pgConsentRepository: { getFeedConsentState: mockFeedState, getActiveFeedConsentTimestamp: mockConsentTimestamp },
}))

vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { getSocialAccountsByUserId: mockAccounts },
}))
vi.mock('@/lib/log_utils', () => ({ default: log }))
const redisMock = { get: vi.fn(), lpush: vi.fn(), setex: vi.fn() }
vi.mock('@/lib/redis', () => ({ redis: redisMock }))
vi.mock('@/lib/repositories/consent/pg-newsletter-listing-repository', () => ({
  pgNewsletterListingRepository: { insertNewsletterListing: vi.fn(), deleteNewsletterListing: vi.fn() },
}))
const tasksMock = { deleteDmTasks: vi.fn(), pendingTaskExists: vi.fn(), createPendingTask: vi.fn() }
vi.mock('@/lib/repositories/jobs/pg-python-tasks-repository', () => ({ pgPythonTasksRepository: tasksMock }))

const { notifyFeedConsentChange, buildFeedConsentAccounts, normalizeInstance, toFeedConsentAccount, FEED_CONSENT_MAX_ATTEMPTS } = await import('@/lib/consent/feed-consent-notifier')
const { processConsentChange } = await import('@/lib/consent/process-consent-change')

const USER = '7f1c2a4e-1111-4222-8333-444455556666'
const SECRET = 'secret-de-test-a-ne-jamais-journaliser'
const noWait = vi.fn(async () => undefined)

const ACCOUNTS = [
  { provider: 'bluesky', provider_account_id: 'did:plc:alice', username: '@alice.bsky.social', instance: '' },
  { provider: 'mastodon', provider_account_id: '109', username: 'Alice', instance: 'https://Piaille.fr/' },
  { provider: 'twitter', provider_account_id: '42', username: 'alice', instance: '' },
]

function ok() {
  return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
}

function loggedText() {
  return JSON.stringify([log.logError.mock.calls, log.logWarning.mock.calls, log.logInfo.mock.calls])
}

const SEEN = '2026-10-09T10:00:00.000Z'

beforeEach(() => {
  vi.stubEnv('FEED_API_URL', 'https://feed.example.test/')
  vi.stubEnv('FEED_INGEST_SECRET', SECRET)
  mockAccounts.mockResolvedValue(ACCOUNTS)
  // Par défaut : sheet vue, ligne active à true — un `true` demandé part en `true`.
  mockFeedState.mockResolvedValue({ value: true, origin: 'sheet', seenAt: SEEN })
  // Par défaut : pas de ligne active, pas de date (le corps reste celui du contrat d'avant).
  mockConsentTimestamp.mockResolvedValue(null)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('comptes envoyés', () => {
  it('Bluesky par DID, Mastodon par pseudo + instance nue en minuscules, X écarté', async () => {
    expect(await buildFeedConsentAccounts(USER)).toEqual([
      { platform: 'bluesky', provider_account_id: 'did:plc:alice', username: 'alice.bsky.social', instance: null },
      { platform: 'mastodon', provider_account_id: '109', username: 'Alice', instance: 'piaille.fr' },
    ])
  })

  it('écarte un Bluesky sans DID et un Mastodon sans instance ou sans pseudo', async () => {
    mockAccounts.mockResolvedValue([
      { provider: 'bluesky', provider_account_id: ' ', username: 'x', instance: '' },
      { provider: 'mastodon', provider_account_id: '1', username: 'bob', instance: '' },
      { provider: 'mastodon', provider_account_id: '2', username: '', instance: 'mastodon.social' },
    ])
    expect(await buildFeedConsentAccounts(USER)).toEqual([])
  })

  it('toFeedConsentAccount : le compte délié seul, au même format', () => {
    expect(toFeedConsentAccount({ provider: 'mastodon', provider_account_id: ' ', username: '@bob', instance: 'https://Mastodon.Social/' }))
      .toEqual({ platform: 'mastodon', provider_account_id: null, username: 'bob', instance: 'mastodon.social' })
    expect(toFeedConsentAccount({ provider: 'bluesky', provider_account_id: 'did:plc:x', username: null, instance: null }))
      .toEqual({ platform: 'bluesky', provider_account_id: 'did:plc:x', username: null, instance: null })
    expect(toFeedConsentAccount({ provider: 'youtube', provider_account_id: '1', username: 'a@b.c', instance: null })).toBeNull()
  })

  it('normalizeInstance', () => {
    expect(normalizeInstance('HTTPS://Mastodon.Social//')).toBe('mastodon.social')
    expect(normalizeInstance('piaille.fr')).toBe('piaille.fr')
    expect(normalizeInstance('  ')).toBeNull()
    expect(normalizeInstance(null)).toBeNull()
  })
})

describe('notifyFeedConsentChange', () => {
  it('POST /ingest/consent avec le Bearer et le payload du contrat', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)

    await notifyFeedConsentChange(USER, false, noWait)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://feed.example.test/ingest/consent')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({
      schema_version: 1,
      source: 'consent',
      viewer_user_id: USER,
      consent_feed: false,
      accounts: [
        { platform: 'bluesky', provider_account_id: 'did:plc:alice', username: 'alice.bsky.social', instance: null },
        { platform: 'mastodon', provider_account_id: '109', username: 'Alice', instance: 'piaille.fr' },
      ],
    })
  })

  it('sans compte Bluesky ni Mastodon : l’envoi part quand même, liste vide', async () => {
    mockAccounts.mockResolvedValue([{ provider: 'twitter', provider_account_id: '42', username: 'alice', instance: '' }])
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: true, accounts: [] })
  })

  it('sans FEED_API_URL : rien, ni appel ni lecture des comptes', async () => {
    vi.stubEnv('FEED_API_URL', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockAccounts).not.toHaveBeenCalled()
  })

  it('URL sans secret : refus, aucun appel, un avertissement', async () => {
    vi.stubEnv('FEED_INGEST_SECRET', '  ')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(log.logWarning).toHaveBeenCalledTimes(1)
  })

  it('5xx : trois essais, puis une erreur au journal, sans lever', async () => {
    const fetchMock = vi.fn(async () => new Response('boom', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(notifyFeedConsentChange(USER, false, noWait)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(FEED_CONSENT_MAX_ATTEMPTS)
    expect(noWait).toHaveBeenCalledTimes(FEED_CONSENT_MAX_ATTEMPTS - 1)
    expect(log.logError).toHaveBeenCalledTimes(1)
  })

  it('coupure réseau puis succès : deux essais, pas d’erreur au journal', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(log.logError).not.toHaveBeenCalled()
  })

  it('4xx (secret ou payload refusé) : définitif, un seul essai', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(noWait).not.toHaveBeenCalled()
    expect(log.logError).toHaveBeenCalledTimes(1)
  })

  it('429 : réessayé', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockResolvedValueOnce(ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('la lecture des comptes échoue : avalé, aucun appel', async () => {
    mockAccounts.mockRejectedValue(new Error('db down'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(notifyFeedConsentChange(USER, false, noWait)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(log.logError).toHaveBeenCalledTimes(1)
  })

  it('le secret n’apparaît dans aucun journal, succès comme échec', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    await notifyFeedConsentChange(USER, false, noWait)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect ECONNREFUSED') }))
    await notifyFeedConsentChange(USER, false, noWait)
    vi.stubGlobal('fetch', vi.fn(async () => ok()))
    await notifyFeedConsentChange(USER, true, noWait)
    expect(loggedText()).not.toContain(SECRET)
  })
})

describe('valeur effective (F13) et comptes imposés', () => {
  it('true demandé, sheet vue, ligne active true → consent_feed true', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(mockFeedState).toHaveBeenCalledWith(USER)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: true })
  })

  it('true demandé, sheet jamais vue (ligne default) → consent_feed true : partage par défaut (10/11)', async () => {
    mockFeedState.mockResolvedValue({ value: true, origin: 'default', seenAt: null })
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: true })
  })

  it('true demandé, sheet vue, mais la ligne active est repassée à false → false', async () => {
    mockFeedState.mockResolvedValue({ value: false, origin: 'settings', seenAt: SEEN })
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, true, noWait)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: false })
  })

  it('false demandé : part tel quel, sans relire l’état', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    expect(mockFeedState).not.toHaveBeenCalled()
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: false })
  })

  it('la relecture de l’état échoue : avalé, aucun appel, une erreur au journal', async () => {
    mockFeedState.mockRejectedValue(new Error('connection refused'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(notifyFeedConsentChange(USER, true, noWait)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(log.logError).toHaveBeenCalled()
  })

  it('comptes imposés (déliaison) : envoyés à la place de ceux lus en base', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    const leaving = [{ platform: 'mastodon' as const, provider_account_id: '109', username: 'Alice', instance: 'piaille.fr' }]
    await notifyFeedConsentChange(USER, false, noWait, { accounts: leaving })
    expect(mockAccounts).not.toHaveBeenCalled()
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ consent_feed: false, accounts: leaving })
  })
})

describe('la date de la ligne active (le geste le plus récent gagne)', () => {
  it('part avec l’envoi, true comme false', async () => {
    mockConsentTimestamp.mockResolvedValue('2026-10-29T09:00:00.000Z')
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    await notifyFeedConsentChange(USER, true, noWait)
    for (const call of fetchMock.mock.calls) {
      expect(JSON.parse(String(call[1]?.body)).consent_timestamp).toBe('2026-10-29T09:00:00.000Z')
    }
  })

  it('la lecture de la date échoue : l’envoi part sans date (la valeur s’applique toujours)', async () => {
    mockConsentTimestamp.mockRejectedValue(new Error('boom'))
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await notifyFeedConsentChange(USER, false, noWait)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty('consent_timestamp')
  })
})

describe('processConsentChange, type feed', () => {
  const payload = (value: boolean) => ({
    user_id: USER,
    consent_type: 'feed' as const,
    consent_value: value,
    old_consent_value: null,
    handle: null,
    metadata: { userAgent: null, ip: null, trigger_operation: 'INSERT' as const, timestamp: new Date().toISOString() },
  })

  it('un changement feed appelle le service avec la valeur', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok())
    vi.stubGlobal('fetch', fetchMock)
    await processConsentChange(payload(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://feed.example.test/ingest/consent')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ viewer_user_id: USER, consent_feed: true })
  })

  it('un service qui refuse ne fait pas échouer le traitement', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 403 })))
    await expect(processConsentChange(payload(false))).resolves.toBeUndefined()
  })

  it('un autre type n’appelle pas le service', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await processConsentChange({ ...payload(true), consent_type: 'research_participation' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('processConsentChange — Accompagnement personnalisé', () => {
  const dm = (consent_type: 'bluesky_dm' | 'mastodon_dm', consent_value: boolean, handle: string | null) => ({
    user_id: USER,
    consent_type,
    consent_value,
    handle,
    metadata: { trigger_operation: 'INSERT' as const, timestamp: '2026-12-04T10:00:00Z' },
  })

  beforeEach(() => {
    tasksMock.deleteDmTasks.mockReset()
    tasksMock.pendingTaskExists.mockReset().mockResolvedValue(false)
    tasksMock.createPendingTask.mockReset().mockResolvedValue('task-1')
    redisMock.lpush.mockReset()
  })

  it('oui avec pseudo : un test-dm pending, plus rien dans Redis', async () => {
    await processConsentChange(dm('mastodon_dm', true, 'alice@instance.social'))
    expect(tasksMock.createPendingTask).toHaveBeenCalledWith(USER, 'mastodon', 'test-dm', { handle: 'alice@instance.social' })
    expect(redisMock.lpush).not.toHaveBeenCalled()
  })

  it('oui sans pseudo : aucune tâche (plus de test-dm waiting bloqué)', async () => {
    await processConsentChange(dm('bluesky_dm', true, null))
    expect(tasksMock.createPendingTask).not.toHaveBeenCalled()
  })

  it('non (interrupteur ou STOP) : les messages du bot en attente supprimés', async () => {
    await processConsentChange(dm('bluesky_dm', false, 'alice.bsky.social'))
    expect(tasksMock.deleteDmTasks).toHaveBeenCalledWith(USER, 'bluesky', ['pending', 'waiting'])
  })
})
