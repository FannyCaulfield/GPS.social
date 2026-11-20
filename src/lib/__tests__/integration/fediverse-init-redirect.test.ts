import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/auth/fediverse/init — l'application de l'instance suit le domaine de l'app
 * (passage à gps.social, 20/11/2026, migration 158). Une application n'accepte que l'adresse de
 * retour de son enregistrement : quand `NEXTAUTH_URL` change, la première connexion sur l'instance
 * en enregistre une nouvelle et remplace la ligne. Entièrement mocké : aucune instance contactée.
 */

const mockGetInstance = vi.fn()
const mockRegisterInstance = vi.fn()
const mockReplaceApp = vi.fn()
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
    registerInstance: mockRegisterInstance,
    replaceApp: mockReplaceApp,
  },
}))

vi.mock('@/lib/validation/mastodon-host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/validation/mastodon-host')>()
  return {
    ...actual,
    assertSafeMastodonHost: vi.fn(async (instance: string) => String(instance).toLowerCase().trim()),
  }
})

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const APP_URL = 'https://gps.social'
const REDIRECT = `${APP_URL}/api/auth/fediverse/callback`
const OLD_REDIRECT = 'https://openportability.org/api/auth/fediverse/callback'

const INSTANCE = {
  host: 'piaille.fr',
  instance_type: 'mastodon',
  client_id: 'old-id',
  client_secret: 'old-secret',
  authorization_endpoint: 'https://piaille.fr/oauth/authorize',
  token_endpoint: 'https://piaille.fr/oauth/token',
  userinfo_endpoint: 'https://piaille.fr/api/v1/accounts/verify_credentials',
  scopes: ['read'],
}

const appCalls: Array<{ url: string; body: any }> = []

function stubInstance(appResult: () => any = () => ({ ok: true, json: async () => ({ client_id: 'new-id', client_secret: 'new-secret' }) })) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    if (String(url).includes('.well-known')) return { ok: true, status: 200, json: async () => ({}) }
    appCalls.push({ url: String(url), body: JSON.parse(init.body) })
    return appResult()
  }))
}

async function appeler(data: any) {
  const { POST } = await import('@/app/api/auth/fediverse/init/route')
  return (POST as any)({ nextUrl: { origin: 'https://interne:3000' } }, data)
}

describe('POST /api/auth/fediverse/init — adresse de retour (domaine de l’app)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    appCalls.length = 0
    process.env.NEXTAUTH_URL = APP_URL
    mockReplaceApp.mockImplementation(async (host: string, _prev: string, input: any) => ({ ...INSTANCE, ...input, host }))
    mockRegisterInstance.mockImplementation(async (input: any) => ({ ...INSTANCE, ...input }))
    stubInstance()
  })

  it('instance inconnue : application enregistrée pour NEXTAUTH_URL, adresse gardée avec elle', async () => {
    mockGetInstance.mockResolvedValue(null)

    await appeler({ handle: 'piaille.fr' })

    expect(appCalls).toHaveLength(1)
    expect(appCalls[0].body.redirect_uris).toBe(REDIRECT)
    expect(appCalls[0].body.website).toBe('https://gps.social/')
    expect(appCalls[0].body.client_name).toBe('GPS.social')
    expect(mockRegisterInstance.mock.calls[0][0].redirect_uri).toBe(REDIRECT)
  })

  it('même adresse de retour : aucune nouvelle application', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE, redirect_uri: REDIRECT })

    const res = await appeler({ handle: 'piaille.fr' })

    expect(appCalls).toHaveLength(0)
    expect(mockReplaceApp).not.toHaveBeenCalled()
    expect(res.data.authorizationUrl).toContain('client_id=old-id')
  })

  it('le domaine a changé : nouvelle application, ligne remplacée, l’autorisation part avec elle', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE, redirect_uri: OLD_REDIRECT })

    const res = await appeler({ handle: 'piaille.fr' })

    expect(appCalls).toHaveLength(1)
    expect(appCalls[0].body.redirect_uris).toBe(REDIRECT)
    expect(mockReplaceApp).toHaveBeenCalledTimes(1)
    const [host, previous, input] = mockReplaceApp.mock.calls[0]
    expect(host).toBe('piaille.fr')
    expect(previous).toBe('old-id')
    expect(input).toMatchObject({ client_id: 'new-id', client_secret: 'new-secret', redirect_uri: REDIRECT })
    expect(mockRegisterInstance).not.toHaveBeenCalled()
    const url = new URL(res.data.authorizationUrl)
    expect(url.searchParams.get('client_id')).toBe('new-id')
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
  })

  it('application d’avant 158 (adresse inconnue, null) : réenregistrée une fois', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE, redirect_uri: null })

    await appeler({ handle: 'piaille.fr' })

    expect(appCalls).toHaveLength(1)
    expect(mockReplaceApp).toHaveBeenCalledTimes(1)
  })

  it('158 absente (pas de colonne) : rien n’est comparé, l’application connue sert comme avant', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE })

    await appeler({ handle: 'piaille.fr' })

    expect(appCalls).toHaveLength(0)
    expect(mockReplaceApp).not.toHaveBeenCalled()
  })

  it('connexion simultanée qui a déjà remplacé la ligne : l’autorisation part avec la ligne gardée en base', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE, redirect_uri: OLD_REDIRECT })
    mockReplaceApp.mockResolvedValue({ ...INSTANCE, client_id: 'other-id', redirect_uri: REDIRECT })

    const res = await appeler({ handle: 'piaille.fr' })

    expect(new URL(res.data.authorizationUrl).searchParams.get('client_id')).toBe('other-id')
  })

  it('domaine changé et l’instance refuse la nouvelle application : 502, ancienne ligne intacte', async () => {
    mockGetInstance.mockResolvedValue({ ...INSTANCE, redirect_uri: OLD_REDIRECT })
    stubInstance(() => ({ ok: false, status: 403, text: async () => 'forbidden' }))

    const res = await appeler({ handle: 'piaille.fr' })

    expect(res.init.status).toBe(502)
    expect(res.data.code).toBe('ERR_FEDI_UNREACHABLE')
    expect(res.data.known).toBe(true)
    expect(mockReplaceApp).not.toHaveBeenCalled()
  })

  it('sans NEXTAUTH_URL, l’origine de la requête sert d’adresse et de site', async () => {
    delete process.env.NEXTAUTH_URL
    mockGetInstance.mockResolvedValue(null)

    await appeler({ handle: 'piaille.fr' })

    expect(appCalls[0].body.redirect_uris).toBe('https://interne:3000/api/auth/fediverse/callback')
    expect(appCalls[0].body.website).toBe('https://interne:3000/')
  })
})
