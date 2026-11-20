import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockPiailleFr } from '../fixtures/mastodon-instance-fixtures'

/**
 * `/api/auth/[...nextauth]` : une instance Mastodon qui tombe pendant l'échange du jeton
 * (src/lib/auth/mastodon-callback-outage.ts). Handlers NextAuth, fetch et garde SSRF simulés ; ni
 * instance réelle, ni base. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockHandlerGET = vi.fn()
const mockHandlerPOST = vi.fn()
const mockFetch = vi.fn()
const mockAssertSafe = vi.fn()

vi.mock('@/app/auth', () => ({
  handlers: { GET: mockHandlerGET, POST: mockHandlerPOST },
}))

vi.mock('@/lib/validation/mastodon-host', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/validation/mastodon-host')>()
  return { ...original, assertSafeMastodonHost: mockAssertSafe }
})

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const ORIGIN = 'https://app.example'
const INSTANCE = mockPiailleFr.instance
const GENERIC_ERROR = `${ORIGIN}/auth/error?error=Configuration`
const ONBOARDING_RETURN = `${ORIGIN}/fr/onboarding/upload?network=mastodon`

function redirect(location: string, setCookies: string[] = []): Response {
  const headers = new Headers({ Location: location })
  for (const cookie of setCookies) headers.append('Set-Cookie', cookie)
  return new Response(null, { status: 302, headers })
}

async function requestFor(path: string, cookies: Record<string, string>) {
  return {
    nextUrl: new URL(`${ORIGIN}${path}`),
    cookies: { get: (name: string) => (name in cookies ? { name, value: cookies[name] } : undefined) },
  }
}

async function callback(cookies: Record<string, string>, path = '/api/auth/callback/mastodon?code=abc&state=xyz') {
  const { GET } = await import('@/app/api/auth/[...nextauth]/route')
  return GET((await requestFor(path, cookies)) as any)
}

async function instanceCookie(host = INSTANCE) {
  const { MASTODON_INSTANCE_COOKIE, signMastodonInstance } = await import('@/lib/auth/mastodon-instance-cookie')
  return { [MASTODON_INSTANCE_COOKIE]: signMastodonInstance(host) }
}

describe('/api/auth/callback/mastodon : instance qui tombe pendant l’échange du jeton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubEnv('NEXTAUTH_SECRET', 'secret-de-test')
    vi.stubEnv('NEXTAUTH_URL', ORIGIN)
    vi.stubGlobal('fetch', mockFetch)
    mockAssertSafe.mockImplementation(async (host: string) => host.toLowerCase())
    mockHandlerGET.mockResolvedValue(redirect(GENERIC_ERROR))
  })

  describe('redirection générique, instance muette', () => {
    it('pas de réponse : page de retour de l’onboarding gardée, ERR_MASTO_INSTANCE_UNREACHABLE', async () => {
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await callback({ ...(await instanceCookie()), 'next-auth.callback-url': ONBOARDING_RETURN })
      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toBe(`${ORIGIN}/fr/onboarding/upload?network=mastodon&error=ERR_MASTO_INSTANCE_UNREACHABLE`)
      expect(mockFetch).toHaveBeenCalledWith(`https://${INSTANCE}/api/v1/instance`, expect.objectContaining({ redirect: 'manual' }))
    })

    it('5xx : même réécriture', async () => {
      mockFetch.mockResolvedValue(new Response('Bad gateway', { status: 502 }))
      const res = await callback({ ...(await instanceCookie()), 'next-auth.callback-url': ONBOARDING_RETURN })
      expect(res.headers.get('Location')).toBe(`${ORIGIN}/fr/onboarding/upload?network=mastodon&error=ERR_MASTO_INSTANCE_UNREACHABLE`)
    })

    it('sans page de retour valable : /auth/error?error=MastodonInstanceUnreachable', async () => {
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await callback({ ...(await instanceCookie()), 'next-auth.callback-url': `${ORIGIN}/fr/app` })
      expect(res.headers.get('Location')).toBe(`${ORIGIN}/auth/error?error=MastodonInstanceUnreachable`)
    })

    it('les cookies posés par NextAuth sont gardés', async () => {
      mockHandlerGET.mockResolvedValue(redirect(GENERIC_ERROR, ['a=1; Path=/', 'b=2; Path=/']))
      mockFetch.mockRejectedValue(new TypeError('fetch failed'))
      const res = await callback(await instanceCookie())
      expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
    })
  })

  describe('inchangé', () => {
    it('redirection générique, instance qui répond (la panne est ailleurs)', async () => {
      mockFetch.mockResolvedValue(new Response('{}', { status: 200 }))
      const res = await callback({ ...(await instanceCookie()), 'next-auth.callback-url': ONBOARDING_RETURN })
      expect(res.headers.get('Location')).toBe(GENERIC_ERROR)
    })

    it('instance qui répond 429 : pas une panne', async () => {
      mockFetch.mockResolvedValue(new Response('', { status: 429 }))
      const res = await callback(await instanceCookie())
      expect(res.headers.get('Location')).toBe(GENERIC_ERROR)
    })

    it('succès de la connexion : pas de sonde', async () => {
      mockHandlerGET.mockResolvedValue(redirect(ONBOARDING_RETURN))
      const res = await callback(await instanceCookie())
      expect(res.headers.get('Location')).toBe(ONBOARDING_RETURN)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('autre erreur que générique (refus chez l’instance) : pas de sonde', async () => {
      mockHandlerGET.mockResolvedValue(redirect(`${ORIGIN}/auth/signin?error=OAuthCallbackError`))
      const res = await callback(await instanceCookie())
      expect(res.headers.get('Location')).toBe(`${ORIGIN}/auth/signin?error=OAuthCallbackError`)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('autre chemin que /callback/mastodon : pas de sonde', async () => {
      const res = await callback(await instanceCookie(), '/api/auth/callback/twitter?code=abc')
      expect(res.headers.get('Location')).toBe(GENERIC_ERROR)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('cookie d’instance absent ou altéré : pas de sonde', async () => {
      expect((await callback({})).headers.get('Location')).toBe(GENERIC_ERROR)
      expect((await callback({ op_mastodon_instance: `${INSTANCE}~9999999999999~00` })).headers.get('Location')).toBe(GENERIC_ERROR)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('hôte refusé par la garde SSRF : pas de sonde', async () => {
      const { MastodonHostError } = await import('@/lib/validation/mastodon-host')
      mockAssertSafe.mockRejectedValue(new MastodonHostError('Mastodon instance resolves to a disallowed address'))
      const res = await callback(await instanceCookie())
      expect(res.headers.get('Location')).toBe(GENERIC_ERROR)
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })
})
