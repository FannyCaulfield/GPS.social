import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  OAuthResolverError,
  OAuthResponseError,
  HandleResolverError,
  FetchRequestError,
  FetchResponseError,
  OAuthCallbackError,
} from '@atproto/oauth-client-node'
import { BLUESKY_LEGACY_SCOPE, BLUESKY_REQUESTED_SCOPE } from '@/lib/auth/bluesky-scopes'

/**
 * GET /api/auth/bluesky/oauth — l'écran de saisie du handle.
 *
 * Avant : un handle inexistant et une panne de notre base sortaient tous deux en 500, avec
 * `err.message` brut. Ici on fige la correspondance décidée en BACK 06 (zone d'ombre B) :
 * les erreurs typées de `@atproto/oauth-client-node` sont classées sans lire une chaîne.
 *
 * Entièrement mocké : aucun PDS n'est contacté. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockAuthorize = vi.fn()
// Sonde de `/.well-known/atproto-did` (handle hébergé déclaré introuvable) : aucun appel réel.
const mockFetch = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    constructor(public data: any, public init: any = {}) {}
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

vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: (request: any) => Promise<any>) => {
    return async (request: any) => handler(request)
  },
}))

vi.mock('@/lib/consent/seedFeedConsent', () => ({ seedFeedConsentForNewMember: vi.fn() }))

vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: vi.fn(async () => ({ authorize: mockAuthorize })),
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

// Par défaut, une navigation depuis une page de l'app (ce que font startConnection et BlueSkyLogin).
const DEPUIS_L_APP = { 'sec-fetch-site': 'same-origin' }

function requete(handle: string, state?: string, headers: Record<string, string> = DEPUIS_L_APP) {
  const url = new URL(`https://app.test/api/auth/bluesky/oauth?handle=${encodeURIComponent(handle)}`)
  if (state) url.searchParams.set('state', state)
  return { nextUrl: url, headers: new Headers(headers) }
}

async function appeler(handle: string, state?: string, headers?: Record<string, string>) {
  const { GET } = await import('@/app/api/auth/bluesky/oauth/route')
  return (GET as any)(requete(handle, state, headers))
}

const stateVers = (redirect: string) => btoa(JSON.stringify({ redirect }))

describe('GET /api/auth/bluesky/oauth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockAuthorize.mockResolvedValue(new URL('https://bsky.social/oauth/authorize?request_uri=abc'))
    mockFetch.mockResolvedValue(new Response('Not Found', { status: 404 }))
    vi.stubGlobal('fetch', mockFetch)
    delete process.env.NEXTAUTH_URL
  })

  describe("le départ n'est accepté que depuis les pages de l'app", () => {
    it('cross-site → 403, rien n’est lancé', async () => {
      const res = await appeler('alice.bsky.social', undefined, { 'sec-fetch-site': 'cross-site' })
      expect(res.init.status).toBe(403)
      expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
      expect(mockAuthorize).not.toHaveBeenCalled()
    })

    it('same-site → 403', async () => {
      const res = await appeler('alice.bsky.social', undefined, { 'sec-fetch-site': 'same-site' })
      expect(res.init.status).toBe(403)
      expect(mockAuthorize).not.toHaveBeenCalled()
    })

    it('none (adresse tapée) → 403', async () => {
      const res = await appeler('alice.bsky.social', undefined, { 'sec-fetch-site': 'none' })
      expect(res.init.status).toBe(403)
    })

    it('same-origin → redirection vers le serveur d’autorisation', async () => {
      const res = await appeler('alice.bsky.social', undefined, { 'sec-fetch-site': 'same-origin' })
      expect(res.redirectedTo).toContain('https://bsky.social/oauth/authorize')
    })

    it('sans Sec-Fetch-Site, Referer de l’app → redirection', async () => {
      const res = await appeler('alice.bsky.social', undefined, { referer: 'https://app.test/fr/onboarding/network' })
      expect(res.redirectedTo).toContain('https://bsky.social/oauth/authorize')
    })

    it('sans Sec-Fetch-Site, Referer comparé à NEXTAUTH_URL quand elle est posée', async () => {
      process.env.NEXTAUTH_URL = 'https://beta.example'
      const ok = await appeler('alice.bsky.social', undefined, { referer: 'https://beta.example/fr/settings' })
      expect(ok.redirectedTo).toContain('https://bsky.social/oauth/authorize')
      const ko = await appeler('alice.bsky.social', undefined, { referer: 'https://app.test/fr/settings' })
      expect(ko.init.status).toBe(403)
    })

    it('sans Sec-Fetch-Site, Referer d’un autre site → 403', async () => {
      const res = await appeler('alice.bsky.social', undefined, { referer: 'https://app.test.evil.example/x' })
      expect(res.init.status).toBe(403)
    })

    it('Referer illisible → 403', async () => {
      const res = await appeler('alice.bsky.social', undefined, { referer: 'pas une url' })
      expect(res.init.status).toBe(403)
    })

    it('sans les deux → 403', async () => {
      const res = await appeler('alice.bsky.social', undefined, {})
      expect(res.init.status).toBe(403)
      expect(mockAuthorize).not.toHaveBeenCalled()
    })
  })

  describe('cas nominal', () => {
    it("redirige vers l'URL d'autorisation du PDS", async () => {
      const res = await appeler('alice.bsky.social')
      expect(res.init.status).toBe(307)
      expect(res.redirectedTo).toContain('https://bsky.social/oauth/authorize')
      expect(mockAuthorize).toHaveBeenCalledWith('alice.bsky.social', { state: undefined, scope: BLUESKY_REQUESTED_SCOPE })
    })

    it('demande les droits précis, jamais transition:generic', async () => {
      await appeler('alice.bsky.social')
      const { scope } = mockAuthorize.mock.calls[0][1]
      expect(scope.split(' ')).toContain('atproto')
      expect(scope).not.toContain('transition:generic')
      expect(scope).not.toContain('identity:')
      expect(scope).not.toContain('account:')
    })

    it('retire le @ et complète en .bsky.social avant de résoudre', async () => {
      await appeler('@alice')
      expect(mockAuthorize).toHaveBeenCalledWith('alice.bsky.social', { state: undefined, scope: BLUESKY_REQUESTED_SCOPE })
    })
  })

  describe('un PDS qui ne connaît pas les droits précis', () => {
    it('invalid_scope → redemande transition:generic, la connexion passe', async () => {
      const reponse = new Response(JSON.stringify({ error: 'invalid_scope' }), { status: 400 })
      mockAuthorize
        .mockRejectedValueOnce(new OAuthResponseError(reponse, { error: 'invalid_scope' }))
        .mockResolvedValueOnce(new URL('https://pds.example/oauth/authorize?request_uri=def'))
      const res = await appeler('alice.pds.example', 'etat')
      expect(res.redirectedTo).toContain('https://pds.example/oauth/authorize')
      expect(mockAuthorize).toHaveBeenCalledTimes(2)
      expect(mockAuthorize).toHaveBeenLastCalledWith('alice.pds.example', { state: 'etat', scope: BLUESKY_LEGACY_SCOPE })
    })

    it('un autre refus ne redemande rien', async () => {
      const reponse = new Response(JSON.stringify({ error: 'invalid_client_metadata' }), { status: 400 })
      mockAuthorize.mockRejectedValue(new OAuthResponseError(reponse, { error: 'invalid_client_metadata' }))
      await appeler('alice.bsky.social')
      expect(mockAuthorize).toHaveBeenCalledTimes(1)
    })
  })

  describe("le handle n'existe pas", () => {
    it('404 ERR_BSKY_HANDLE_NOT_FOUND quand la résolution échoue', async () => {
      mockAuthorize.mockRejectedValue(
        new OAuthResolverError('Failed to resolve identity: nexistepas.bsky.social', {
          cause: new HandleResolverError('Handle resolution failed'),
        }),
      )
      const res = await appeler('nexistepas.bsky.social')
      expect(res.init.status).toBe(404)
      expect(res.data.code).toBe('ERR_BSKY_HANDLE_NOT_FOUND')
    })

    it('404 aussi quand la cause est inconnue : une résolution qui a eu lieu et n’a rien trouvé', async () => {
      mockAuthorize.mockRejectedValue(new OAuthResolverError('Unable to resolve identity'))
      const res = await appeler('bizarre.example')
      expect(res.init.status).toBe(404)
      expect(res.data.code).toBe('ERR_BSKY_HANDLE_NOT_FOUND')
    })

    it('ne renvoie jamais le message de la bibliothèque', async () => {
      mockAuthorize.mockRejectedValue(new OAuthResolverError('Failed to resolve identity: secret.internal'))
      const res = await appeler('secret.internal')
      expect(JSON.stringify(res.data)).not.toContain('secret.internal')
    })
  })

  describe('le PDS ne répond pas', () => {
    it('502 ERR_BSKY_PDS_UNREACHABLE sur un échec réseau, même enfoui dans la chaîne des causes', async () => {
      const reseau = new FetchRequestError(new Request('https://pds.example/xrpc'), undefined, 'fetch failed', {
        cause: new TypeError('fetch failed'),
      })
      mockAuthorize.mockRejectedValue(
        new OAuthResolverError('Failed to resolve OAuth server metadata for resource: https://pds.example', {
          cause: new Error('wrapper', { cause: reseau }),
        }),
      )
      const res = await appeler('alice.pds.example')
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
    })
  })

  describe("le serveur d'autorisation nous refuse", () => {
    it('503 ERR_BSKY_CLIENT_REJECTED avec le code OAuth brut en contexte', async () => {
      const reponse = new Response(JSON.stringify({ error: 'invalid_client_metadata' }), { status: 400 })
      mockAuthorize.mockRejectedValue(new OAuthResponseError(reponse, { error: 'invalid_client_metadata' }))
      const res = await appeler('alice.bsky.social')
      expect(res.init.status).toBe(503)
      expect(res.data.code).toBe('ERR_BSKY_CLIENT_REJECTED')
      expect(res.data.reason).toBe('invalid_client_metadata')
    })
  })

  describe('panne de notre côté', () => {
    it('500 ERR_SRV_INTERNAL, et surtout pas 404 : ce n’est pas la faute du handle', async () => {
      mockAuthorize.mockRejectedValue(new Error('BLUESKY_PRIVATE_JWK is not set'))
      const res = await appeler('alice.bsky.social')
      expect(res.init.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to initiate Bluesky OAuth')
    })

    it('503 ERR_SRV_UNAVAILABLE quand c’est Redis ou la base qui manque', async () => {
      mockAuthorize.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
      const res = await appeler('alice.bsky.social')
      expect(res.init.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })
  })

  describe('Bluesky est en panne (réponses 5xx)', () => {
    it('502 ERR_BSKY_PDS_UNREACHABLE quand le serveur d’autorisation répond 502', async () => {
      const reponse = new Response('{}', { status: 502 })
      mockAuthorize.mockRejectedValue(new OAuthResponseError(reponse, {}))
      const res = await appeler('alice.bsky.social')
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
    })

    it('502 quand une réponse 5xx est enfouie dans la chaîne des causes', async () => {
      const reponse = new FetchResponseError(new Response('Bad Gateway', { status: 502 }))
      mockAuthorize.mockRejectedValue(
        new OAuthResolverError('Failed to resolve OAuth server metadata', { cause: reponse }),
      )
      const res = await appeler('alice.custom.example')
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('un handle hébergé « introuvable » pendant que son hébergeur répond 502 : panne, pas faute de frappe', async () => {
      mockAuthorize.mockRejectedValue(new OAuthResolverError('Handle "alice.bsky.social" does not resolve to a DID'))
      mockFetch.mockResolvedValue(new Response('Bad Gateway', { status: 502 }))
      const res = await appeler('alice.bsky.social')
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
      expect(String(mockFetch.mock.calls[0][0])).toBe('https://alice.bsky.social/.well-known/atproto-did')
    })

    it('même verdict quand l’hébergeur ne répond pas du tout', async () => {
      mockAuthorize.mockRejectedValue(new OAuthResolverError('does not resolve to a DID'))
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await appeler('alice.eurosky.social')
      expect(res.data.code).toBe('ERR_BSKY_PDS_UNREACHABLE')
    })

    it('ne sonde jamais un domaine choisi par la personne', async () => {
      mockAuthorize.mockRejectedValue(new OAuthResolverError('does not resolve to a DID'))
      const res = await appeler('alice.interne.example')
      expect(res.data.code).toBe('ERR_BSKY_HANDLE_NOT_FOUND')
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })

  describe('depuis l’onboarding v3 : l’échec revient sur l’écran d’erreur', () => {
    it('renvoie sur la page de retour avec le code, au lieu du JSON', async () => {
      const reseau = new FetchRequestError(new Request('https://bsky.social/xrpc'), undefined, 'fetch failed')
      mockAuthorize.mockRejectedValue(new OAuthResolverError('metadata', { cause: reseau }))
      const res = await appeler('alice.bsky.social', stateVers('/fr/onboarding/upload?network=bluesky'))
      expect(res.init.status).toBe(307)
      expect(res.redirectedTo).toBe('https://app.test/fr/onboarding/upload?network=bluesky&error=ERR_BSKY_PDS_UNREACHABLE')
    })

    it('part de NEXTAUTH_URL quand elle est posée (hôte interne derrière le proxy)', async () => {
      process.env.NEXTAUTH_URL = 'https://beta.example'
      mockAuthorize.mockRejectedValue(new Error('boom'))
      const res = await appeler('alice.bsky.social', stateVers('/en/onboarding/upload'))
      expect(res.redirectedTo).toBe('https://beta.example/en/onboarding/upload?error=ERR_SRV_INTERNAL')
    })

    it.each(['/fr/reconnect', 'https://evil.example/fr/onboarding/upload', '/fr/onboarding/upload?network=bluesky&next=x'])(
      'garde le JSON pour %s (ancien front, pas de redirection ouverte)',
      async (redirect) => {
        mockAuthorize.mockRejectedValue(new Error('boom'))
        const res = await appeler('alice.bsky.social', stateVers(redirect))
        expect(res.init.status).toBe(500)
        expect(res.redirectedTo).toBeUndefined()
      },
    )
  })
})

describe('classifyBlueskyCallbackError', () => {
  const params = (query: string) => new URLSearchParams(query)

  it('502 quand Bluesky répond 5xx pendant l’échange du code', async () => {
    const { classifyBlueskyCallbackError } = await import('@/lib/auth/bluesky-oauth-errors')
    const cause = new OAuthResponseError(new Response('{}', { status: 502 }), {})
    const err = OAuthCallbackError.from(cause, params('code=abc&state=xyz'), 'etat')
    expect(classifyBlueskyCallbackError(err).code).toBe('ERR_BSKY_PDS_UNREACHABLE')
  })

  it('refus de la personne → ERR_AUTH_DENIED', async () => {
    const { classifyBlueskyCallbackError } = await import('@/lib/auth/bluesky-oauth-errors')
    const err = new OAuthCallbackError(params('error=access_denied&state=xyz'))
    expect(classifyBlueskyCallbackError(err).code).toBe('ERR_AUTH_DENIED')
  })

  it('retour incohérent → 400 ERR_BSKY_CALLBACK_INVALID, et un refus 400 du serveur n’est pas une panne', async () => {
    const { classifyBlueskyCallbackError } = await import('@/lib/auth/bluesky-oauth-errors')
    expect(classifyBlueskyCallbackError(new OAuthCallbackError(params('state=inconnu'), 'Unknown authorization session')).code)
      .toBe('ERR_BSKY_CALLBACK_INVALID')
    const refus = new OAuthResponseError(new Response('{}', { status: 400 }), { error: 'invalid_grant' })
    expect(classifyBlueskyCallbackError(OAuthCallbackError.from(refus, params('code=abc'), undefined)).code)
      .toBe('ERR_BSKY_CALLBACK_INVALID')
  })

  it('panne de notre côté → 500 / 503', async () => {
    const { classifyBlueskyCallbackError } = await import('@/lib/auth/bluesky-oauth-errors')
    expect(classifyBlueskyCallbackError(new Error('boom')).code).toBe('ERR_SRV_INTERNAL')
    expect(classifyBlueskyCallbackError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })).code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('redirectPathFromState lit le JSON en base64, sinon rend le chemin seul', async () => {
    const { redirectPathFromState } = await import('@/lib/auth/bluesky-oauth-errors')
    expect(redirectPathFromState(btoa(JSON.stringify({ redirect: '/fr/onboarding/upload', userId: 'x' })))).toBe('/fr/onboarding/upload')
    expect(redirectPathFromState('/fr/reconnect')).toBe('/fr/reconnect')
    expect(redirectPathFromState(null)).toBeUndefined()
  })
})
