import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NewsletterRequestSchema } from '@/lib/validation/schemas'

/**
 * La reconnexion automatique dans l'historique des consentements — sans
 * base (`TEST_SKIP_DB=1`) : la transaction de `pgConsentRepository.setAutomaticReconnect` sur un
 * client simulé, puis ce que POST /api/users/automatic-reconnect lui passe (IP, user agent). Le
 * comportement sur vraie base : pg-automatic-reconnect-history.test.ts.
 */

type Query = { text: string; params: unknown[] }
const queries: Query[] = []
let storedValue: boolean | null = false

const fakeClient = {
  query: vi.fn(async (text: string, params: unknown[] = []) => {
    queries.push({ text: text.replace(/\s+/g, ' ').trim(), params })
    if (/^SELECT automatic_reconnect/.test(text.trim())) {
      return { rows: storedValue === null ? [] : [{ automatic_reconnect: storedValue }] }
    }
    return { rows: [], rowCount: 1 }
  }),
}
const mockTransaction = vi.fn(async (callback: (client: typeof fakeClient) => Promise<unknown>) => callback(fakeClient))

vi.mock('@/lib/database', () => ({
  queryConsent: vi.fn(),
  transactionConsent: (callback: (client: typeof fakeClient) => Promise<unknown>) => mockTransaction(callback),
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

beforeEach(() => {
  queries.length = 0
  storedValue = false
  vi.clearAllMocks()
})

describe('pgConsentRepository.setAutomaticReconnect', () => {
  it('un changement : verrou sur la personne, valeur de users, ancienne ligne désactivée, nouvelle ligne — une seule transaction', async () => {
    const { pgConsentRepository } = await import('@/lib/repositories/consent/pg-consent-repository')
    const result = await pgConsentRepository.setAutomaticReconnect('user-1', true, { ip_address: '203.0.113.7', user_agent: 'UA' })

    expect(result).toEqual({ changed: true })
    expect(mockTransaction).toHaveBeenCalledTimes(1)
    expect(queries.map(q => q.text.split(' ').slice(0, 2).join(' '))).toEqual(['SELECT automatic_reconnect', 'UPDATE "next-auth".users', 'UPDATE consent.newsletter_consents', 'INSERT INTO'])
    expect(queries[0].text).toContain('FOR UPDATE')
    expect(queries[1].params).toEqual(['user-1', true])
    expect(queries[2].text).toContain("consent_type = 'automatic_reconnect' AND is_active = true")
    expect(queries[3].text).toContain("'automatic_reconnect'")
    expect(queries[3].text).toContain('CURRENT_TIMESTAMP')
    // L'origine : `settings` par défaut ; `transfer` pour l'écran « reprendre vos choix » (178).
    expect(queries[3].params).toEqual(['user-1', true, '203.0.113.7', 'UA', '203.0.113.7', 'settings'])
    // Jamais un même paramètre pour `ip_address` (inet) et `ip_address_full` (text) : Postgres refuse (42P08).
    const placeholders = queries[3].text.match(/\$\d+/g) ?? []
    expect(new Set(placeholders).size).toBe(placeholders.length)
  })

  it('la valeur déjà en place : rien d’écrit', async () => {
    storedValue = true
    const { pgConsentRepository } = await import('@/lib/repositories/consent/pg-consent-repository')
    expect(await pgConsentRepository.setAutomaticReconnect('user-1', true, { ip_address: null, user_agent: null })).toEqual({ changed: false })
    expect(queries).toHaveLength(1)
  })

  it('personne inconnue : erreur (la transaction est annulée), aucune écriture', async () => {
    storedValue = null
    const { pgConsentRepository } = await import('@/lib/repositories/consent/pg-consent-repository')
    await expect(pgConsentRepository.setAutomaticReconnect('ghost', true, { ip_address: null, user_agent: null })).rejects.toThrow('User not found')
    expect(queries).toHaveLength(1)
  })

  it('une écriture qui échoue remonte : la transaction ne garde ni la valeur ni la ligne', async () => {
    fakeClient.query.mockImplementationOnce(async () => ({ rows: [{ automatic_reconnect: false }] }))
    fakeClient.query.mockImplementationOnce(async () => ({ rows: [] }))
    fakeClient.query.mockImplementationOnce(async () => ({ rows: [] }))
    fakeClient.query.mockImplementationOnce(async () => { throw new Error('insert failed') })
    const { pgConsentRepository } = await import('@/lib/repositories/consent/pg-consent-repository')
    await expect(pgConsentRepository.setAutomaticReconnect('user-1', true, { ip_address: null, user_agent: null })).rejects.toThrow('insert failed')
  })
})

describe('POST /api/users/automatic-reconnect : ce qui part avec la ligne', () => {
  const mockSet = vi.fn()

  async function call(headers: Record<string, string>, value = true) {
    vi.resetModules()
    vi.doMock('@/lib/validation/middleware', () => ({
      withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) =>
        async (request: any, data: any, session: any) => handler(request, data, session),
    }))
    vi.doMock('@/lib/repositories/consent/pg-consent-repository', () => ({ pgConsentRepository: { setAutomaticReconnect: mockSet } }))
    vi.doMock('@/lib/repositories/auth/pg-user-repository', () => ({ pgUserRepository: { updateUser: vi.fn(), getUser: vi.fn() } }))
    vi.doMock('@/lib/services/followJobService', () => ({
      followJobsEnabled: () => false,
      followJobService: { start: vi.fn(), cancelAutomaticReconnect: vi.fn().mockResolvedValue(null) },
    }))
    const { POST } = await import('@/app/api/users/automatic-reconnect/route')
    return (POST as any)({ headers: new Headers(headers) }, { automatic_reconnect: value }, { user: { id: 'user-1' } })
  }

  beforeEach(() => mockSet.mockResolvedValue({ changed: true }))

  it('l’adresse vue par nginx (x-real-ip) et le user agent ; jamais le début de x-forwarded-for', async () => {
    await call({ 'x-real-ip': '198.51.100.4', 'x-forwarded-for': '6.6.6.6, 198.51.100.4', 'user-agent': 'Firefox' })
    expect(mockSet).toHaveBeenCalledWith('user-1', true, { ip_address: '198.51.100.4', user_agent: 'Firefox' }, 'settings')
  })

  it('sans x-real-ip ou avec une valeur qui n’est pas une adresse : pas d’adresse (colonne inet)', async () => {
    await call({ 'x-forwarded-for': '6.6.6.6' }, false)
    expect(mockSet).toHaveBeenLastCalledWith('user-1', false, { ip_address: null, user_agent: null }, 'settings')
    await call({ 'x-real-ip': "1.2.3.4'; DROP" })
    expect(mockSet).toHaveBeenLastCalledWith('user-1', true, { ip_address: null, user_agent: null }, 'settings')
  })

  it('l’écriture échoue : 500, pas de « succès »', async () => {
    mockSet.mockRejectedValueOnce(new Error('boom'))
    const res = await call({})
    expect(res.status).toBe(500)
  })
})

describe('POST /api/newsletter/request n’écrit plus de ligne automatic_reconnect', () => {
  it('refusé par le schéma, seul ou dans un lot ; les autres types passent', () => {
    expect(NewsletterRequestSchema.safeParse({ type: 'automatic_reconnect', value: true }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'automatic_reconnect', value: true }] }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed', value: true }).success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'bluesky_dm', value: false }] }).success).toBe(true)
  })
})
