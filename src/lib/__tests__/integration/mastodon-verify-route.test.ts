import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/auth/mastodon/verify — vérification de l'instance avant de partir en OAuth.
 *
 * Entièrement mocké : ni instance réelle, ni base. Lancer avec `TEST_SKIP_DB=1`.
 * Fige surtout le cas d'une instance DÉJÀ enregistrée qui est en panne : avant le 07/10 elle
 * était déclarée valide sans être interrogée, et le navigateur partait sur sa page morte.
 */

const mockGetInstance = vi.fn()
const mockFetch = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    constructor(public data: any, public init: any = {}) {}
    static json(data: any, init: any = {}) {
      return new NextResponse(data, init)
    }
  }
  class NextRequest {}
  return { NextRequest, NextResponse }
})

vi.mock('@/lib/repositories/auth/pg-mastodon-instance-repository', () => ({
  pgMastodonInstanceRepository: { getInstance: mockGetInstance },
}))

vi.mock('@/lib/validation/mastodon-host', () => {
  class MastodonHostError extends Error {}
  return { MastodonHostError, assertSafeMastodonHost: vi.fn(async (instance: string) => instance.toLowerCase()) }
})

vi.mock('@/lib/validation/rate-limit', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true })),
  rateLimitResponse: vi.fn(),
  RATE_LIMIT_CONFIGS: {},
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

async function appeler(instance: string) {
  const { POST } = await import('@/app/api/auth/mastodon/verify/route')
  return (POST as any)({ headers: { get: () => null }, json: async () => ({ instance }) })
}

describe('POST /api/auth/mastodon/verify', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetInstance.mockResolvedValue(null)
    mockFetch.mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', mockFetch)
  })

  describe('instance déjà enregistrée', () => {
    beforeEach(() => mockGetInstance.mockResolvedValue({ instance: 'piaille.fr' }))

    it('valide quand elle répond', async () => {
      const res = await appeler('piaille.fr')
      expect(res.data).toEqual({ valid: true, cached: true })
      expect(String(mockFetch.mock.calls[0][0])).toBe('https://piaille.fr/api/v1/instance')
    })

    it('injoignable quand elle ne répond pas', async () => {
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await appeler('piaille.fr')
      expect(res.data.valid).toBe(false)
      expect(res.data.code).toBe('ERR_MASTO_INSTANCE_UNREACHABLE')
      expect(res.data.known).toBe(true)
    })

    it('en erreur quand elle répond 502', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 502 })
      const res = await appeler('piaille.fr')
      expect(res.data.valid).toBe(false)
      expect(res.data.code).toBe('ERR_MASTO_INSTANCE_ERROR')
      expect(res.data.known).toBe(true)
    })

    it('reste valide sur un 4xx : elle a déjà prouvé qu’elle est un serveur Mastodon', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 })
      const res = await appeler('piaille.fr')
      expect(res.data.valid).toBe(true)
    })
  })

  describe('instance inconnue (inchangé)', () => {
    it('valide quand elle répond', async () => {
      const res = await appeler('chaos.social')
      expect(res.data).toEqual({ valid: true, cached: false })
    })

    it('404 → pas un serveur Mastodon', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 })
      const res = await appeler('exemple.org')
      expect(res.data.code).toBe('ERR_MASTO_INSTANCE_INVALID')
    })

    it('pas de réponse → injoignable', async () => {
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await appeler('morte.example')
      expect(res.data.code).toBe('ERR_MASTO_INSTANCE_UNREACHABLE')
      expect(res.data.known).toBe(false)
    })
  })
})
