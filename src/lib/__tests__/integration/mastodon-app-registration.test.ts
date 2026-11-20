import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MASTODON_APP_SCOPES, MASTODON_LEGACY_SCOPES } from '@/lib/v3/mastodonScopes'

/**
 * createMastodonApp (src/lib/services/mastodonAppService.ts) — notre application OAuth sur une
 * instance Mastodon et ses droits (F10, migration 058). Repository, résolution d'hôte, logger et
 * `fetch` mockés (`TEST_SKIP_DB=1`). Rien ici ne parle à une vraie instance : le maintien des
 * jetons de l'ancienne application après un ré-enregistrement reste à prouver (NOTE_feeds_F10).
 */

const mockGetInstance = vi.fn()
const mockCreateInstance = vi.fn()
const mockReplaceApp = vi.fn()
const mockFetch = vi.fn()

vi.mock('@/lib/repositories/auth/pg-mastodon-instance-repository', () => ({
  pgMastodonInstanceRepository: {
    getInstance: mockGetInstance,
    createInstance: mockCreateInstance,
    replaceApp: mockReplaceApp,
  },
}))
vi.mock('@/lib/validation/mastodon-host', () => ({
  MastodonHostError: class MastodonHostError extends Error {},
  assertSafeMastodonHost: async (host: string) => host.toLowerCase(),
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const OLD = { id: 1, instance: 'piaille.fr', client_id: 'old-id', client_secret: 'old-secret', created_at: new Date() }

const APP_URL = 'https://gps.social'
const REDIRECT = `${APP_URL}/api/auth/callback/mastodon`
const OLD_REDIRECT = 'https://openportability.org/api/auth/callback/mastodon'

const appResponse = (clientId: string, clientSecret: string) => ({
  ok: true,
  status: 200,
  json: async () => ({ client_id: clientId, client_secret: clientSecret }),
  text: async () => '',
})

async function createApp(instance = 'piaille.fr') {
  const { createMastodonApp } = await import('@/lib/services/mastodonAppService')
  return createMastodonApp(instance)
}

const registeredScopes = () => JSON.parse(mockFetch.mock.calls[0][1].body).scopes
const registeredBody = () => JSON.parse(mockFetch.mock.calls[0][1].body)

describe('createMastodonApp — droits de l’application', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)
    mockFetch.mockResolvedValue(appResponse('new-id', 'new-secret'))
    mockCreateInstance.mockResolvedValue(undefined)
    mockReplaceApp.mockImplementation(async (instance: string, _prev: string, app: object) => ({ ...OLD, instance, ...app }))
    process.env.NEXTAUTH_URL = APP_URL
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('instance inconnue : application enregistrée avec le droit de liker, ligne créée avec ses droits', async () => {
    mockGetInstance.mockResolvedValue(null)

    const app = await createApp()

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch.mock.calls[0][0]).toBe('https://piaille.fr/api/v1/apps')
    expect(registeredScopes()).toBe(MASTODON_APP_SCOPES)
    expect(mockCreateInstance).toHaveBeenCalledWith({
      instance: 'piaille.fr', client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES, redirect_uri: REDIRECT,
    })
    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES })
  })

  it('droits suffisants : rien n’est enregistré ni écrit', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES })

    const app = await createApp()

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockCreateInstance).not.toHaveBeenCalled()
    expect(mockReplaceApp).not.toHaveBeenCalled()
    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'old-id', client_secret: 'old-secret', scopes: MASTODON_APP_SCOPES })
  })

  it('droits insuffisants : nouvelle application, la ligne de l’instance est REMPLACÉE (pas une de plus)', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_LEGACY_SCOPES })

    const app = await createApp()

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(registeredScopes()).toBe(MASTODON_APP_SCOPES)
    // Pas de colonne redirect_uri dans la ligne (158 absente) : l'adresse n'est ni comparée ni écrite.
    expect(mockReplaceApp).toHaveBeenCalledWith('piaille.fr', 'old-id', {
      client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES,
    })
    expect(mockCreateInstance).not.toHaveBeenCalled()
    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES })
  })

  it('l’instance refuse la nouvelle application : on se connecte avec l’ancienne et ses droits', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_LEGACY_SCOPES })
    mockFetch.mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', text: async () => 'down', json: async () => ({}) })

    const app = await createApp()

    expect(mockReplaceApp).not.toHaveBeenCalled()
    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'old-id', client_secret: 'old-secret', scopes: MASTODON_LEGACY_SCOPES })
  })

  it('la ligne ne peut pas être remplacée : l’application non gardée n’est pas utilisée', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_LEGACY_SCOPES })
    mockReplaceApp.mockRejectedValue(new Error('permission denied'))

    const app = await createApp()

    expect(app.client_id).toBe('old-id')
    expect(app.scopes).toBe(MASTODON_LEGACY_SCOPES)
  })

  it('migration 058 absente (pas de colonne) : ancienne application, anciens droits, aucun enregistrement', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD })

    const app = await createApp()

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockReplaceApp).not.toHaveBeenCalled()
    expect(app.scopes).toBe(MASTODON_LEGACY_SCOPES)
  })

  it('instance inconnue et injoignable : l’erreur remonte comme avant', async () => {
    mockGetInstance.mockResolvedValue(null)
    mockFetch.mockRejectedValue(new TypeError('fetch failed'))

    await expect(createApp()).rejects.toMatchObject({ name: 'MastodonAppError', code: 'INSTANCE_UNREACHABLE' })
    expect(mockCreateInstance).not.toHaveBeenCalled()
  })
})

/**
 * Passage à gps.social (20/11/2026, migration 158) : une application n'accepte que l'adresse de
 * retour de son enregistrement. Quand `NEXTAUTH_URL` change, la première connexion sur l'instance
 * en enregistre une nouvelle et remplace la ligne ; rien n'est à lancer le jour du changement.
 */
describe('createMastodonApp — adresse de retour (domaine de l’app)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.stubGlobal('fetch', mockFetch)
    mockFetch.mockResolvedValue(appResponse('new-id', 'new-secret'))
    mockCreateInstance.mockResolvedValue(undefined)
    mockReplaceApp.mockImplementation(async (instance: string, _prev: string, app: object) => ({ ...OLD, instance, ...app }))
    process.env.NEXTAUTH_URL = APP_URL
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('instance inconnue : adresse de retour et site tirés de NEXTAUTH_URL, jamais de domaine écrit en dur', async () => {
    mockGetInstance.mockResolvedValue(null)

    await createApp()

    expect(registeredBody().redirect_uris).toBe(REDIRECT)
    expect(registeredBody().website).toBe('https://gps.social/')
    expect(registeredBody().client_name).toBe('GPS.social')
  })

  it('même adresse de retour, droits suffisants : rien n’est enregistré', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: REDIRECT })

    const app = await createApp()

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockReplaceApp).not.toHaveBeenCalled()
    expect(app.client_id).toBe('old-id')
  })

  it('le domaine a changé : nouvelle application pour la nouvelle adresse, ligne remplacée avec elle', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: OLD_REDIRECT })

    const app = await createApp()

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(registeredBody().redirect_uris).toBe(REDIRECT)
    expect(mockReplaceApp).toHaveBeenCalledWith('piaille.fr', 'old-id', {
      client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES, redirect_uri: REDIRECT,
    })
    expect(mockCreateInstance).not.toHaveBeenCalled()
    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'new-id', client_secret: 'new-secret', scopes: MASTODON_APP_SCOPES })
  })

  it('application d’avant 158 (adresse inconnue, null) : réenregistrée une fois', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: null })

    const app = await createApp()

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockReplaceApp.mock.calls[0][2].redirect_uri).toBe(REDIRECT)
    expect(app.client_id).toBe('new-id')
  })

  it('le retour suit la beta ou tout autre domaine : seule NEXTAUTH_URL compte', async () => {
    process.env.NEXTAUTH_URL = 'https://beta.example.org'
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: REDIRECT })

    await createApp()

    expect(registeredBody().redirect_uris).toBe('https://beta.example.org/api/auth/callback/mastodon')
    expect(registeredBody().website).toBe('https://beta.example.org/')
  })

  it('domaine changé et l’instance refuse la nouvelle application : l’erreur remonte, pas de repli sur l’ancienne (elle refuserait le retour)', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: OLD_REDIRECT })
    mockFetch.mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', text: async () => 'down', json: async () => ({}) })

    await expect(createApp()).rejects.toMatchObject({ name: 'MastodonAppError', code: 'OAUTH_CREATION_FAILED' })
    expect(mockReplaceApp).not.toHaveBeenCalled()
  })

  it('domaine changé, connexion simultanée qui a déjà remplacé la ligne : c’est la ligne gardée en base qui sert', async () => {
    mockGetInstance.mockResolvedValue({ ...OLD, scopes: MASTODON_APP_SCOPES, redirect_uri: OLD_REDIRECT })
    mockReplaceApp.mockResolvedValue({ ...OLD, client_id: 'other-id', client_secret: 'other-secret', scopes: MASTODON_APP_SCOPES, redirect_uri: REDIRECT })

    const app = await createApp()

    expect(app).toEqual({ instance: 'piaille.fr', client_id: 'other-id', client_secret: 'other-secret', scopes: MASTODON_APP_SCOPES })
  })
})
