import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * /api/newsletter/request — F13 : l'origine d'un consentement (`origin`, POST) et l'état du
 * consentement `feed` (`feedOrigin`, `feedSeenAt`, GET). Entièrement mocké (`TEST_SKIP_DB=1`) :
 * UserService et le middleware. Les autres types ne changent pas.
 */

const mockGetActive = vi.fn()
const mockFeedState = vi.fn()
const mockUpdateConsent = vi.fn()
const mockUpdateEmail = vi.fn()
const mockMarkFeedNoticeSeen = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/services/userServices', () => ({
  UserService: class {
    getUserActiveConsents = mockGetActive
    getFeedConsentState = mockFeedState
    updateConsent = mockUpdateConsent
    updateEmail = mockUpdateEmail
    markFeedNoticeSeen = mockMarkFeedNoticeSeen
  },
}))
const mockPendingChoices = vi.fn()
vi.mock('@/lib/services/accountTransferPending', () => ({ hasPendingTransferChoices: mockPendingChoices }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', email: 'a@b.c' } }
const request = { headers: new Headers({ 'user-agent': 'vitest', 'x-forwarded-for': '203.0.113.9' }) }

async function get() {
  const { GET } = await import('@/app/api/newsletter/request/route')
  return (GET as any)(request, {}, SESSION)
}
async function post(body: unknown) {
  const { POST } = await import('@/app/api/newsletter/request/route')
  return (POST as any)(request, body, SESSION)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  mockGetActive.mockResolvedValue({ feed: true, email_newsletter: false })
  mockFeedState.mockResolvedValue({ value: true, origin: 'sheet', seenAt: '2026-10-09T10:00:00.000Z' })
  mockUpdateConsent.mockResolvedValue(undefined)
  mockMarkFeedNoticeSeen.mockResolvedValue(undefined)
  mockPendingChoices.mockResolvedValue(false)
})

describe('GET /api/newsletter/request (F13)', () => {
  it('rend les consentements actifs, plus feedOrigin et feedSeenAt', async () => {
    const res = await get()
    expect(res.data).toEqual({ email: 'a@b.c', feed: true, email_newsletter: false, feedOrigin: 'sheet', feedSeenAt: '2026-10-09T10:00:00.000Z' })
  })

  it('ligne default, sheet jamais vue : feedOrigin default, pas de feedSeenAt', async () => {
    mockGetActive.mockResolvedValue({ feed: true })
    mockFeedState.mockResolvedValue({ value: true, origin: 'default', seenAt: null })
    const res = await get()
    expect(res.data).toEqual({ email: 'a@b.c', feed: true, feedOrigin: 'default' })
    expect('feedSeenAt' in res.data).toBe(false)
  })

  it('ancien membre sans ligne : ni feed, ni feedOrigin, ni feedSeenAt', async () => {
    mockGetActive.mockResolvedValue({ email_newsletter: true })
    mockFeedState.mockResolvedValue({ value: undefined, origin: undefined, seenAt: null })
    const res = await get()
    expect(res.data).toEqual({ email: 'a@b.c', email_newsletter: true })
  })
})

describe('POST /api/newsletter/request (F13)', () => {
  it('origin sheet passé au service, avec ip et user agent', async () => {
    const res = await post({ type: 'feed', value: false, origin: 'sheet' })
    expect(res.data).toEqual({ success: true })
    expect(mockUpdateConsent).toHaveBeenCalledWith('user-1', 'feed', false, { ip_address: '203.0.113.9', user_agent: 'vitest' }, { origin: 'sheet' })
  })

  it('origin transfer (178) : refusé sans écran « reprendre vos choix » en attente, rien d’écrit', async () => {
    const res = await post({ type: 'feed', value: true, origin: 'transfer' })
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    expect(mockUpdateConsent).not.toHaveBeenCalled()
  })

  it('origin transfer (178) : passé au service quand les choix attendent', async () => {
    mockPendingChoices.mockResolvedValue(true)
    const res = await post({ type: 'research_participation', value: true, origin: 'transfer' })
    expect(res.data).toEqual({ success: true })
    expect(mockPendingChoices).toHaveBeenCalledWith('user-1')
    expect(mockUpdateConsent).toHaveBeenCalledWith('user-1', 'research_participation', true, expect.anything(), { origin: 'transfer' })
  })

  it('sans origin : settings (comme avant F13), dans les deux formats', async () => {
    await post({ type: 'feed', value: true })
    expect(mockUpdateConsent).toHaveBeenLastCalledWith('user-1', 'feed', true, expect.anything(), { origin: 'settings' })
    await post({ consents: [{ type: 'research_participation', value: true }, { type: 'feed', value: false, origin: 'settings' }] })
    expect(mockUpdateConsent).toHaveBeenCalledWith('user-1', 'research_participation', true, expect.anything(), { origin: 'settings' })
    expect(mockUpdateConsent).toHaveBeenCalledWith('user-1', 'feed', false, expect.anything(), { origin: 'settings' })
  })

  it('plusieurs consentements : écrits en série, dans l’ordre de la requête (V3-17)', async () => {
    const events: string[] = []
    mockUpdateConsent.mockImplementation(async (_user: string, type: string, value: boolean) => {
      events.push(`start ${type} ${value}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      events.push(`end ${type} ${value}`)
    })
    await post({ consents: [{ type: 'email_newsletter', value: true }, { type: 'email_newsletter', value: false }] })
    expect(events).toEqual(['start email_newsletter true', 'end email_newsletter true', 'start email_newsletter false', 'end email_newsletter false'])
  })

  it('la sheet d’information vue (131) : la date de vue seule, aucun consentement écrit', async () => {
    const res = await post({ feedNoticeSeen: true })
    expect(res.data).toEqual({ success: true })
    expect(mockMarkFeedNoticeSeen).toHaveBeenCalledWith('user-1')
    expect(mockUpdateConsent).not.toHaveBeenCalled()
    expect(mockUpdateEmail).not.toHaveBeenCalled()
  })

  it('la date de vue en échec : 500, aucun consentement écrit', async () => {
    mockMarkFeedNoticeSeen.mockRejectedValue(new Error('column does not exist'))
    const res = await post({ feedNoticeSeen: true })
    expect(res.status).toBe(500)
    expect(mockUpdateConsent).not.toHaveBeenCalled()
  })
})

describe('POST /api/newsletter/request — Accompagnement personnalisé', () => {
  it('un oui aux messages privés sans compte du réseau : 400 ERR_AUTH_NOT_LINKED, rien d’écrit', async () => {
    const res = await post({ type: 'bluesky_dm', value: true })
    expect(res.status).toBe(400)
    expect(res.data).toMatchObject({ code: 'ERR_AUTH_NOT_LINKED' })
    expect(mockUpdateConsent).not.toHaveBeenCalled()
  })

  it('avec le compte du réseau, le oui passe ; un non passe toujours', async () => {
    const { POST } = await import('@/app/api/newsletter/request/route')
    const session = { user: { id: 'user-1', social_accounts: [{ provider: 'mastodon' }] } }
    const yes = await (POST as any)(request, { type: 'mastodon_dm', value: true }, session)
    expect(yes.data).toEqual({ success: true })
    const no = await post({ type: 'bluesky_dm', value: false })
    expect(no.data).toEqual({ success: true })
    expect(mockUpdateConsent).toHaveBeenCalledTimes(2)
  })
})
