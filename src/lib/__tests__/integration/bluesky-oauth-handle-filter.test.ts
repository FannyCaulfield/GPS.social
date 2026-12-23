import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BLUESKY_REQUESTED_SCOPE } from '@/lib/auth/bluesky-scopes'

/**
 * GET /api/auth/bluesky/oauth avec le VRAI middleware de validation (l'autre fichier le mocke).
 *
 * 17/11 : un handle avec un double tiret (« a--b.bsky.social ») ne doit pas être pris pour un
 * commentaire SQL par le filtre anti-injection des paramètres d'URL (400 ERR_SRV_SECURITY_REJECTED
 * au lieu de partir chez Bluesky). Le handle échappe au filtre et reste tenu par le schéma de la route.
 *
 * Entièrement mocké : ni base, ni Redis, ni PDS. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockAuthorize = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    constructor(public data: any, public init: any = {}) {}
    get status() {
      return this.init.status
    }
    static json(data: any, init: any = {}) {
      return new NextResponse(data, init)
    }
    static redirect(url: string | URL) {
      const r = new NextResponse(null, { status: 307 })
      ;(r as any).redirectedTo = String(url)
      return r
    }
  }
  class NextRequest {}
  return { NextRequest, NextResponse }
})

vi.mock('@/app/auth', () => ({
  auth: vi.fn(async () => null),
  signIn: vi.fn(),
  signOut: vi.fn(),
  handlers: {},
}))

vi.mock('@/lib/services/providerAccountSyncService', () => ({
  touchUserPresence: vi.fn(async () => {}),
}))

vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: vi.fn(async () => ({ authorize: mockAuthorize })),
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

async function appeler(query: string) {
  const { GET } = await import('@/app/api/auth/bluesky/oauth/route')
  const url = `https://app.test/api/auth/bluesky/oauth?${query}`
  const req = Object.assign(new Request(url, { headers: { 'sec-fetch-site': 'same-origin' } }), {
    nextUrl: new URL(url),
  })
  return (GET as any)(req)
}

describe('GET /api/auth/bluesky/oauth — filtre de sécurité sur le handle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockAuthorize.mockResolvedValue(new URL('https://bsky.social/oauth/authorize?request_uri=abc'))
  })

  it.each(['a--b.bsky.social', 'alice.xn--caf-dma.fr'])(
    'un handle avec « -- » (%s) part chez Bluesky',
    async (handle) => {
      const res = await appeler(new URLSearchParams({ handle }).toString())
      expect(res.status).toBe(307)
      expect(mockAuthorize).toHaveBeenCalledWith(handle, { state: undefined, scope: BLUESKY_REQUESTED_SCOPE })
    },
  )

  it('un handle hors motif reste refusé par le schéma, sans rien lancer', async () => {
    const res = await appeler(new URLSearchParams({ handle: "x' OR 1=1 --" }).toString())
    expect(res.status).toBe(400)
    expect(mockAuthorize).not.toHaveBeenCalled()
  })

  it('les autres paramètres passent toujours par le filtre', async () => {
    const res = await appeler(new URLSearchParams({ handle: 'alice.bsky.social', autre: 'a--b' }).toString())
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
    expect(mockAuthorize).not.toHaveBeenCalled()
  })

  describe('départ sans pseudo (`server`)', () => {
    it.each([
      ['bluesky', 'https://bsky.social'],
      ['eurosky', 'https://eurosky.social'],
    ])('server=%s part chez %s', async (server, adresse) => {
      const res = await appeler(new URLSearchParams({ server, state: 'etat' }).toString())
      expect(res.status).toBe(307)
      expect(mockAuthorize).toHaveBeenCalledWith(adresse, { state: 'etat', scope: BLUESKY_REQUESTED_SCOPE })
    })

    it.each([
      ['une adresse', { server: 'https://evil.example' }],
      ['un nom hors liste', { server: 'evil' }],
      ['les deux à la fois', { server: 'bluesky', handle: 'alice.bsky.social' }],
      ['ni l’un ni l’autre', {}],
    ])('%s : refusé, rien n’est lancé', async (_cas, query) => {
      const res = await appeler(new URLSearchParams(query as Record<string, string>).toString())
      expect(res.status).toBe(400)
      expect(mockAuthorize).not.toHaveBeenCalled()
    })

    it('le serveur ne se laisse pas lire : panne, pas « pseudo introuvable »', async () => {
      const { OAuthResolverError } = await import('@atproto/oauth-client-node')
      mockAuthorize.mockRejectedValue(new OAuthResolverError('Failed to resolve'))
      const res = await appeler('server=bluesky')
      expect(res.status).toBe(502)
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
    })
  })
})
