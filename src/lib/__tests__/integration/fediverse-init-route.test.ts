import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/auth/fediverse/init
 *
 * Test entièrement mocké : aucune instance Mastodon réelle n'est contactée
 * (règle du dossier). `fetch` est remplacé, le repository aussi.
 */

const mockGetInstance = vi.fn()
const mockUpsertInstance = vi.fn()
const mockCookieSet = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    public cookies = { set: mockCookieSet }
    constructor(public data: any, public init: any = {}) {}
    static json(data: any, init: any = {}) {
      return new NextResponse(data, init)
    }
    static redirect(url: string) {
      const r = new NextResponse(null, { status: 307 })
      ;(r as any).redirectedTo = String(url)
      return r
    }
  }
  class NextRequest {}
  return { NextRequest, NextResponse }
})

vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: (request: any, data: any) => Promise<any>) => {
    return async (request: any, data: any) => handler(request, data)
  },
}))

vi.mock('@/lib/repositories/auth/pg-fediverse-instance-repository', () => ({
  pgFediverseInstanceRepository: {
    getInstance: mockGetInstance,
    registerInstance: mockUpsertInstance,
  },
}))

// Garde SSRF sans DNS : la vraie validation du nom, et deux hôtes réservés au test.
vi.mock('@/lib/validation/mastodon-host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/validation/mastodon-host')>()
  return {
    ...actual,
    assertSafeMastodonHost: vi.fn(async (instance: string) => {
      const host = String(instance).toLowerCase().trim()
      if (!actual.isValidMastodonHostname(host)) throw new actual.MastodonHostError('Invalid Mastodon instance hostname')
      if (host === 'interne.test') throw new actual.MastodonHostError('Mastodon instance resolves to a disallowed address')
      if (host === 'inexistante.test') throw new actual.MastodonHostError('Mastodon instance hostname could not be resolved')
      return host
    }),
  }
})

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const INSTANCE_CONNUE = {
  host: 'piaille.fr',
  instance_type: 'mastodon',
  client_id: 'client-abc',
  client_secret: 'secret-abc',
  authorization_endpoint: 'https://piaille.fr/oauth/authorize',
  token_endpoint: 'https://piaille.fr/oauth/token',
  userinfo_endpoint: 'https://piaille.fr/api/v1/accounts/verify_credentials',
  scopes: ['read'],
}

const requete = () => ({ nextUrl: { origin: 'https://app.test' } })

async function appeler(data: any) {
  const { POST } = await import('@/app/api/auth/fediverse/init/route')
  return (POST as any)(requete(), data)
}

describe('POST /api/auth/fediverse/init', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    process.env.NEXTAUTH_URL = 'https://app.test'
    mockGetInstance.mockResolvedValue(INSTANCE_CONNUE)
    // nodeinfo : répond, mais sans lien exploitable -> le code retombe sur 'mastodon'
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
  })

  describe('cas nominal', () => {
    it("renvoie une URL d'autorisation pour une instance déjà connue", async () => {
      const res = await appeler({ handle: 'piaille.fr' })

      expect(res.data.host).toBe('piaille.fr')
      expect(res.data.authorizationUrl).toContain('https://piaille.fr/oauth/authorize')
      expect(res.data.authorizationUrl).toContain('client_id=client-abc')
      expect(res.data.authorizationUrl).toContain('code_challenge_method=S256')
      // l'instance étant connue, on ne crée pas d'application OAuth
      expect(mockUpsertInstance).not.toHaveBeenCalled()
    })

    it('pose le cookie fediverse_oauth, httpOnly et de courte durée', async () => {
      await appeler({ handle: 'piaille.fr' })

      expect(mockCookieSet).toHaveBeenCalledTimes(1)
      const [nom, valeur, options] = mockCookieSet.mock.calls[0]
      expect(nom).toBe('fediverse_oauth')
      expect(options.httpOnly).toBe(true)
      expect(options.maxAge).toBe(900)
      const charge = JSON.parse(valeur)
      expect(charge.host).toBe('piaille.fr')
      expect(charge.state).toBeTruthy()
      expect(charge.codeVerifier).toBeTruthy()
    })

    it('ne range aucun userId dans le cookie, même envoyé par le client (faille corrigée le 21/09/2026)', async () => {
      await appeler({ handle: 'piaille.fr', userId: '11111111-1111-4111-8111-111111111111' })

      const charge = JSON.parse(mockCookieSet.mock.calls[0][1])
      expect(charge).not.toHaveProperty('userId')
    })

    it("accepte un handle complet et n'en garde que l'instance", async () => {
      const res = await appeler({ handle: '@alice@piaille.fr' })
      expect(res.data.host).toBe('piaille.fr')
      expect(mockGetInstance).toHaveBeenCalledWith('piaille.fr')
    })

    it('accepte une URL et la ramène au domaine', async () => {
      const res = await appeler({ handle: 'https://Piaille.fr/@alice' })
      expect(res.data.host).toBe('piaille.fr')
    })
  })

  describe('saisie invalide', () => {
    it('refuse un handle sans domaine', async () => {
      const res = await appeler({ handle: 'alice' })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Invalid handle or instance')
      expect(res.data.code).toBe('ERR_FEDI_HANDLE_INVALID')
    })

    it('refuse un handle qui ne laisse aucun hôte', async () => {
      const res = await appeler({ handle: '@@@' })
      expect(res.init.status).toBe(400)
    })

    it("n'interroge pas la base quand la saisie est invalide", async () => {
      await appeler({ handle: 'alice' })
      expect(mockGetInstance).not.toHaveBeenCalled()
    })
  })

  describe('garde SSRF', () => {
    it("refuse un hôte qui résout vers une adresse interne, sans l'appeler", async () => {
      mockGetInstance.mockResolvedValue(null)
      const res = await appeler({ handle: 'interne.test' })
      expect(res.init.status).toBe(400)
      expect(res.data.code).toBe('ERR_FEDI_HANDLE_INVALID')
      expect(fetch).not.toHaveBeenCalled()
    })

    it('refuse un port dans la saisie', async () => {
      const res = await appeler({ handle: 'piaille.fr:8443' })
      expect(res.init.status).toBe(400)
      expect(fetch).not.toHaveBeenCalled()
    })

    it('un nom qui ne résout pas est une instance injoignable (502), pas une saisie invalide', async () => {
      mockGetInstance.mockResolvedValue(null)
      const res = await appeler({ handle: 'inexistante.test' })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
      expect(fetch).not.toHaveBeenCalled()
    })

    it("ne suit pas un lien nodeinfo vers un autre hôte, et ne suit aucune redirection", async () => {
      const appels: Array<[string, any]> = []
      vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
        appels.push([String(url), init])
        if (String(url).endsWith('/.well-known/nodeinfo')) {
          return { ok: true, status: 200, json: async () => ({ links: [{ href: 'http://127.0.0.1:3007/nodeinfo' }] }) }
        }
        return { ok: true, status: 200, json: async () => ({}) }
      }))
      await appeler({ handle: 'piaille.fr' })
      expect(appels.map(([url]) => url)).toEqual(['https://piaille.fr/.well-known/nodeinfo'])
      expect(appels.every(([, init]) => init.redirect === 'manual')).toBe(true)
    })
  })

  describe('instance inconnue', () => {
    it("enregistre l'application sur l'instance puis la mémorise", async () => {
      mockGetInstance.mockResolvedValue(null)
      mockUpsertInstance.mockResolvedValue({ ...INSTANCE_CONNUE, host: 'chaos.social' })
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).includes('.well-known')) return { ok: true, json: async () => ({}) }
        return { ok: true, json: async () => ({ client_id: 'neuf', client_secret: 'neuf-secret' }) }
      }))

      const res = await appeler({ handle: 'chaos.social' })

      expect(mockUpsertInstance).toHaveBeenCalledTimes(1)
      expect(mockUpsertInstance.mock.calls[0][0].host).toBe('chaos.social')
      expect(res.data.authorizationUrl).toBeTruthy()
    })
  })

  describe("l'instance est en cause", () => {
    it('répond 502 et un code exploitable quand elle ne répond pas', async () => {
      mockGetInstance.mockResolvedValue(null)
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).includes('.well-known')) return { ok: true, json: async () => ({}) }
        throw new TypeError('fetch failed')
      }))

      const res = await appeler({ handle: 'instance-morte.example' })

      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
      expect(res.data.host).toBe('instance-morte.example')
      expect(res.data.known).toBe(false)
    })

    it('répond 502 pour une instance DÉJÀ connue qui ne répond plus, au lieu d’envoyer sur sa page morte', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
      const res = await appeler({ handle: 'piaille.fr' })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
      expect(res.data.known).toBe(true)
      expect(res.data.authorizationUrl).toBeUndefined()
    })

    it('répond 502 pour une instance connue qui répond 5xx', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })))
      const res = await appeler({ handle: 'piaille.fr' })
      expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
    })

    it('une instance connue sans nodeinfo (404) reste joignable', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })))
      const res = await appeler({ handle: 'piaille.fr' })
      expect(res.data.authorizationUrl).toContain('https://piaille.fr/oauth/authorize')
    })

    it("répond 502 quand elle refuse l'enregistrement", async () => {
      mockGetInstance.mockResolvedValue(null)
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).includes('.well-known')) return { ok: true, json: async () => ({}) }
        return { ok: false, status: 403, text: async () => 'forbidden' }
      }))

      const res = await appeler({ handle: 'fermee.example' })

      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
    })
  })

  describe('panne de notre côté', () => {
    it('répond 500 ERR_SRV_INTERNAL, et surtout pas 502 : ce n\'est pas la faute de l\'instance', async () => {
      mockGetInstance.mockRejectedValue(new Error('relation "auth.fediverse_instances" does not exist'))

      const res = await appeler({ handle: 'piaille.fr' })

      expect(res.init.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to initiate Fediverse OAuth')
    })

    it('répond 503 ERR_SRV_UNAVAILABLE quand c\'est notre base qui ne répond pas', async () => {
      mockGetInstance.mockRejectedValue(new Error('connection terminated unexpectedly'))

      const res = await appeler({ handle: 'piaille.fr' })

      expect(res.init.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })
  })
})
