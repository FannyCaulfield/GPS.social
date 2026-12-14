import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La présence d'un membre (touchUserPresence) : une écriture par jour au plus, la recherche de
 * comptes Bluesky à rafraîchir une fois par fenêtre de 2 h, derrière deux verrous Redis (SET NX EX).
 * Les appels parallèles d'un écran s'arrêtent au verrou, sans requête ; Redis injoignable = la
 * base décide seule. Redis, base, dépôt et logger mockés.
 */
const mockSetNxEx = vi.fn()
const mockQueryNextAuth = vi.fn()
const mockTouchLastSeen = vi.fn()

vi.mock('@/lib/redis', () => ({ redis: { setNxEx: mockSetNxEx, get: vi.fn(), set: vi.fn(), lpush: vi.fn() } }))
vi.mock('@/lib/database', () => ({ queryNextAuth: mockQueryNextAuth }))
vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({ pgUserRepository: { touchLastSeen: mockTouchLastSeen } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const { touchUserPresence } = await import('@/lib/services/providerAccountSyncService')

const USER = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
  mockQueryNextAuth.mockResolvedValue({ rows: [] })
  mockTouchLastSeen.mockResolvedValue(true)
})

describe('présence d’un membre', () => {
  it('le premier appel cherche les comptes à rafraîchir et écrit la présence, limite d’un jour', async () => {
    mockSetNxEx.mockResolvedValue(true)
    const result = await touchUserPresence(USER)
    expect(mockSetNxEx).toHaveBeenCalledWith(`presence:sync_check:${USER}`, '1', 7200)
    expect(mockSetNxEx).toHaveBeenCalledWith(`presence:touch:${USER}`, '1', 86400)
    expect(mockQueryNextAuth).toHaveBeenCalledTimes(1)
    expect(mockTouchLastSeen).toHaveBeenCalledWith(USER, 1440)
    expect(result).toEqual({ touched: true, queuedJobs: [] })
  })

  it('verrous déjà pris (appels parallèles, même jour) : aucune requête en base', async () => {
    mockSetNxEx.mockResolvedValue(false)
    const result = await touchUserPresence(USER)
    expect(mockQueryNextAuth).not.toHaveBeenCalled()
    expect(mockTouchLastSeen).not.toHaveBeenCalled()
    expect(result).toEqual({ touched: false, queuedJobs: [] })
  })

  it('présence déjà écrite aujourd’hui mais fenêtre de 2 h passée : seule la recherche de comptes part', async () => {
    mockSetNxEx.mockImplementation(async (key: string) => key.startsWith('presence:sync_check:'))
    await touchUserPresence(USER)
    expect(mockQueryNextAuth).toHaveBeenCalledTimes(1)
    expect(mockTouchLastSeen).not.toHaveBeenCalled()
  })

  it('Redis injoignable : la base décide seule (la condition de l’UPDATE garde la limite d’un jour)', async () => {
    mockSetNxEx.mockResolvedValue(null)
    mockTouchLastSeen.mockResolvedValue(false)
    const result = await touchUserPresence(USER)
    expect(mockQueryNextAuth).toHaveBeenCalledTimes(1)
    expect(mockTouchLastSeen).toHaveBeenCalledWith(USER, 1440)
    expect(result.touched).toBe(false)
  })
})
