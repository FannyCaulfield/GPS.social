import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/auth/fediverse/callback
 *
 * Entièrement mocké : ni instance réelle, ni base. On fige le comportement du
 * parcours de retour OAuth, y compris le cas « compte déjà lié à un autre membre »
 * qui est celui que la maquette traite par l'overlay ERR_LINK_409.
 */

const mockGetInstance = vi.fn()
const mockGetUserByProviderId = vi.fn()
const mockCreateUser = vi.fn()
const mockSeedFeedConsent = vi.fn()
const mockUpdateUser = vi.fn()
const mockUpsertSocialAccount = vi.fn()
const mockUpsertAccount = vi.fn()
const mockGetAccount = vi.fn()
const mockAuth = vi.fn()
const mockSignIn = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    public cookies = { set: vi.fn() }
    constructor(public data: any, public init: any = {}) {}
    static json(data: any, init: any = {}) {
      return new NextResponse(data, init)
    }
    static redirect(url: any) {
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

vi.mock('@/app/auth', () => ({
  auth: mockAuth,
  signIn: mockSignIn,
}))

vi.mock('@/lib/repositories/auth/pg-fediverse-instance-repository', () => ({
  pgFediverseInstanceRepository: { getInstance: mockGetInstance },
}))

vi.mock('@/lib/consent/seedFeedConsent', () => ({ seedFeedConsentForNewMember: mockSeedFeedConsent }))

vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: {
    getUserByProviderId: mockGetUserByProviderId,
    createUser: mockCreateUser,
    updateUser: mockUpdateUser,
  },
}))

vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { upsertSocialAccount: mockUpsertSocialAccount },
}))

vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: { upsertAccount: mockUpsertAccount, getAccount: mockGetAccount },
  AccountLinkedToAnotherUserError: class AccountLinkedToAnotherUserError extends Error {},
}))

// Garde d'adresses sans DNS : la vraie validation du nom, et un hôte réservé au test.
vi.mock('@/lib/validation/mastodon-host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/validation/mastodon-host')>()
  return {
    ...actual,
    assertSafeMastodonHost: vi.fn(async (instance: string) => {
      const host = String(instance).toLowerCase().trim()
      if (!actual.isValidMastodonHostname(host)) throw new actual.MastodonHostError('Invalid Mastodon instance hostname')
      if (host === 'interne.test') throw new actual.MastodonHostError('Mastodon instance resolves to a disallowed address')
      return host
    }),
  }
})

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const ETAT = 'etat-attendu'

const COOKIE = {
  host: 'piaille.fr',
  state: ETAT,
  codeVerifier: 'verifier-xyz',
  redirectTo: null as string | null,
  scopes: ['read'],
}

const INSTANCE = {
  host: 'piaille.fr',
  instance_type: 'mastodon',
  client_id: 'client-abc',
  client_secret: 'secret-abc',
  token_endpoint: 'https://piaille.fr/oauth/token',
  userinfo_endpoint: 'https://piaille.fr/api/v1/accounts/verify_credentials',
}

function requete(params: Record<string, string | null>, cookie: any = COOKIE) {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== null) sp.set(k, v)
  return {
    nextUrl: { origin: 'https://app.test', searchParams: sp },
    cookies: { get: (nom: string) => (nom === 'fediverse_oauth' && cookie ? { value: JSON.stringify(cookie) } : undefined) },
  }
}

async function appeler(params: Record<string, string | null>, cookie: any = COOKIE) {
  const { GET } = await import('@/app/api/auth/fediverse/callback/route')
  return (GET as any)(requete(params, cookie))
}

describe('GET /api/auth/fediverse/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    process.env.NEXTAUTH_URL = 'https://app.test'
    process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'
    mockGetInstance.mockResolvedValue(INSTANCE)
    mockAuth.mockResolvedValue(null)
    mockGetUserByProviderId.mockResolvedValue(null)
    mockGetAccount.mockResolvedValue(null)
    mockCreateUser.mockResolvedValue({ id: 'user-neuf' })
    mockSignIn.mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/oauth/token')) {
        return { ok: true, json: async () => ({ access_token: 'jeton-acces', scope: 'read', token_type: 'Bearer' }) }
      }
      return { ok: true, json: async () => ({ id: '42', username: 'alice', display_name: 'Alice', avatar: null, url: 'https://piaille.fr/@alice' }) }
    }))
  })

  describe('signIn final', () => {
    it('porte une signature serveur que le provider fediverse accepte (H1)', async () => {
      await appeler({ code: 'code-ok', state: ETAT })

      const [provider, payload] = mockSignIn.mock.calls[0]
      expect(provider).toBe('fediverse')
      const { verifyCredentialsSignature } = await import('@/lib/auth/credentials-signature')
      expect(
        verifyCredentialsSignature({
          provider: 'fediverse',
          userId: payload.id,
          auth_exp: payload.auth_exp,
          auth_signature: payload.auth_signature,
        }),
      ).toBe(true)
    })

    it('parcours v3 : retour relatif vers /onboarding/upload?network=fediverse', async () => {
      await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, redirectTo: '/fr/onboarding/upload?network=fediverse' })
      expect(mockSignIn.mock.calls[0][1].redirectTo).toBe('/fr/onboarding/upload?network=fediverse')
    })

    it('autre chemin : comportement d’avant (URL absolue sur NEXTAUTH_URL)', async () => {
      await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, redirectTo: '/fr/dashboard' })
      expect(mockSignIn.mock.calls[0][1].redirectTo).toBe('https://app.test/fr/dashboard')
    })
  })

  describe('instance du compte', () => {
    it("prend l'hôte de l'échange, jamais l'url du profil renvoyée par l'instance", async () => {
      // Un faux serveur annonce l'id et l'url d'un compte de mastodon.social.
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).includes('/oauth/token')) {
          return { ok: true, json: async () => ({ access_token: 'jeton-acces', scope: 'read', token_type: 'Bearer' }) }
        }
        return { ok: true, json: async () => ({ id: '42', username: 'victime', display_name: 'V', avatar: null, url: 'https://mastodon.social/@victime' }) }
      }))

      await appeler({ code: 'code-ok', state: ETAT })

      expect(mockGetUserByProviderId).toHaveBeenCalledWith('mastodon', '42', 'https://piaille.fr')
      expect(mockUpsertSocialAccount.mock.calls[0][0].instance).toBe('https://piaille.fr')
      expect(mockSignIn.mock.calls[0][1].mastodon_instance).toBe('https://piaille.fr')
    })
  })

  describe('cas nominal', () => {
    it('crée le compte et alimente social_accounts', async () => {
      await appeler({ code: 'code-ok', state: ETAT })

      expect(mockCreateUser).toHaveBeenCalledTimes(1)
      // F13 : la ligne feed par défaut d'un nouveau membre est tentée sur ce chemin (hors adapter).
      expect(mockSeedFeedConsent).toHaveBeenCalledWith({ id: 'user-neuf' })
      expect(mockUpsertSocialAccount).toHaveBeenCalledTimes(1)
      const compte = mockUpsertSocialAccount.mock.calls[0][0]
      expect(compte.provider).toBe('mastodon')
      expect(compte.provider_account_id).toBe('42')
      expect(compte.username).toBe('alice')
      // ⚠️ Asymétrie réelle, figée ici volontairement : `init` normalise l'hôte sans
      // protocole (`piaille.fr`) alors que le callback stocke l'origine complète.
      // C'est pour ça que les fonctions SQL font un regexp_replace('^https?://').
      expect(compte.instance).toBe('https://piaille.fr')
      expect(mockUpsertAccount).toHaveBeenCalledTimes(1)
      expect(mockSignIn).toHaveBeenCalledTimes(1)
    })

    it('rattache le compte existant au lieu d\'en créer un second', async () => {
      mockGetUserByProviderId.mockResolvedValue({ id: 'user-deja-la' })

      await appeler({ code: 'code-ok', state: ETAT })

      expect(mockCreateUser).not.toHaveBeenCalled()
      expect(mockSeedFeedConsent).not.toHaveBeenCalled()
      expect(mockUpdateUser).toHaveBeenCalledWith('user-deja-la', expect.any(Object))
      expect(mockUpsertSocialAccount.mock.calls[0][0].user_id).toBe('user-deja-la')
    })
  })

  describe('état et paramètres', () => {
    it('refuse un state qui ne correspond pas au cookie', async () => {
      const res = await appeler({ code: 'code-ok', state: 'autre-etat' })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Invalid OAuth state')
      expect(res.data.code).toBe('ERR_FEDI_CALLBACK_INVALID')
      expect(mockGetInstance).not.toHaveBeenCalled()
    })

    it('refuse quand le cookie a disparu', async () => {
      const res = await appeler({ code: 'code-ok', state: ETAT }, null)
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Invalid OAuth state')
    })

    it('refuse un retour sans code', async () => {
      const res = await appeler({ state: ETAT })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Missing OAuth callback parameters')
      expect(res.data.code).toBe('ERR_FEDI_CALLBACK_INVALID')
    })

    it("relaie l'erreur renvoyée par l'instance", async () => {
      const res = await appeler({ error: 'access_denied', state: ETAT })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('access_denied')
      expect(res.data.code).toBe('ERR_FEDI_DENIED')
    })
  })

  describe('compte déjà lié à un autre membre', () => {
    it('redirige vers FediverseAccountAlreadyLinked sans rien écrire', async () => {
      mockGetUserByProviderId.mockResolvedValue({ id: 'proprietaire' })
      mockAuth.mockResolvedValue({ user: { id: 'quelqu-un-dautre' } })

      const res = await appeler({ code: 'code-ok', state: ETAT })

      expect(res.redirectedTo).toContain('/auth/error')
      expect(res.redirectedTo).toContain('FediverseAccountAlreadyLinked')
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
      expect(mockUpsertAccount).not.toHaveBeenCalled()
      expect(mockSignIn).not.toHaveBeenCalled()
    })

    it('connexion de l’onboarding : droit sur sa page de retour, code v3', async () => {
      mockGetUserByProviderId.mockResolvedValue({ id: 'proprietaire' })
      mockAuth.mockResolvedValue({ user: { id: 'quelqu-un-dautre' } })

      const res = await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, redirectTo: '/fr/onboarding/upload?network=fediverse' })

      expect(res.redirectedTo).toContain('/fr/onboarding/upload?network=fediverse&error=ERR_AUTH_ACCOUNT_ALREADY_LINKED')
      expect(res.redirectedTo).not.toContain('/auth/error')
      expect(mockSignIn).not.toHaveBeenCalled()
    })

    it('page de retour d’un autre hôte : jamais suivie, on reste chez nous', async () => {
      mockGetUserByProviderId.mockResolvedValue({ id: 'proprietaire' })
      mockAuth.mockResolvedValue({ user: { id: 'quelqu-un-dautre' } })

      const res = await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, redirectTo: 'https://evil.example/fr/onboarding/upload?network=fediverse' })

      expect(res.redirectedTo).not.toContain('evil.example')
    })
  })

  describe('ligne de jetons de ce compte (même id, même instance) déjà à un autre membre', () => {
    it('la ligne de jetons se cherche par id ET instance ; elle s’écrit avec son instance (160, 161)', async () => {
      await appeler({ code: 'code-ok', state: ETAT })
      expect(mockGetAccount).toHaveBeenCalledWith('mastodon', '42', 'https://piaille.fr')
      expect(mockUpsertAccount).toHaveBeenCalledWith(expect.objectContaining({ provider_account_id: '42', instance: 'https://piaille.fr' }))
    })

    it('sans session : refus « déjà lié », ni membre créé ni ligne écrite', async () => {
      mockGetAccount.mockResolvedValue({ user_id: 'autre-membre', provider: 'mastodon', provider_account_id: '42' })
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.redirectedTo).toContain('error=FediverseAccountAlreadyLinked')
      expect(mockCreateUser).not.toHaveBeenCalled()
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
      expect(mockUpsertAccount).not.toHaveBeenCalled()
    })

    it('session ouverte : refus aussi, la ligne de l’autre membre ne bouge pas', async () => {
      mockAuth.mockResolvedValue({ user: { id: 'moi' } })
      mockGetAccount.mockResolvedValue({ user_id: 'autre-membre', provider: 'mastodon', provider_account_id: '42' })
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.redirectedTo).toContain('error=FediverseAccountAlreadyLinked')
      expect(mockUpsertAccount).not.toHaveBeenCalled()
    })

    it('la ligne est déjà la sienne : reconnexion normale', async () => {
      mockGetUserByProviderId.mockResolvedValue({ id: 'moi' })
      mockGetAccount.mockResolvedValue({ user_id: 'moi', provider: 'mastodon', provider_account_id: '42' })
      await appeler({ code: 'code-ok', state: ETAT })
      expect(mockUpsertAccount).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'moi' }))
      expect(mockSignIn).toHaveBeenCalled()
    })

    it('écriture refusée par la base (course, ou ancienne clé avant 161) : refus « déjà lié », pas une 500', async () => {
      const { AccountLinkedToAnotherUserError } = await import('@/lib/repositories/auth/pg-account-repository')
      mockUpsertAccount.mockRejectedValue(new AccountLinkedToAnotherUserError('mastodon'))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.redirectedTo).toContain('error=FediverseAccountAlreadyLinked')
    })
  })

  describe('liaison : la session ouverte, et elle seule (faille corrigée le 21/09/2026)', () => {
    it('un userId glissé dans le cookie (ancien init) est ignoré : sans session, nouvel utilisateur', async () => {
      await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, userId: 'victime' })

      expect(mockCreateUser).toHaveBeenCalledTimes(1)
      expect(mockUpdateUser).not.toHaveBeenCalledWith('victime', expect.anything())
      expect(mockUpsertSocialAccount.mock.calls[0][0].user_id).toBe('user-neuf')
      expect(mockUpsertAccount.mock.calls[0][0].user_id).toBe('user-neuf')
    })

    it('session ouverte : lié à elle, même si le cookie nomme quelqu’un d’autre', async () => {
      mockAuth.mockResolvedValue({ user: { id: 'moi' } })

      await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, userId: 'victime' })

      expect(mockCreateUser).not.toHaveBeenCalled()
      expect(mockUpsertSocialAccount.mock.calls[0][0].user_id).toBe('moi')
      expect(mockUpsertAccount.mock.calls[0][0].user_id).toBe('moi')
    })
  })

  describe('échanges qui tournent mal', () => {
    it("refuse quand l'instance n'est plus connue", async () => {
      mockGetInstance.mockResolvedValue(null)
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Unknown Fediverse instance')
      expect(res.data.code).toBe('ERR_FEDI_INSTANCE_UNKNOWN')
      expect(res.data.host).toBe('piaille.fr')
    })

    it("refuse quand l'échange ne renvoie aucun jeton", async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(400)
      expect(res.data.error).toBe('Missing access token')
      expect(res.data.code).toBe('ERR_FEDI_TOKEN_EXCHANGE_FAILED')
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
    })

    it("répond 502 ERR_FEDI_TOKEN_EXCHANGE_FAILED quand l'instance refuse l'échange de jeton", async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, text: async () => 'invalid_grant' })))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_TOKEN_EXCHANGE_FAILED')
      expect(res.data.host).toBe('piaille.fr')
      expect(JSON.stringify(res.data)).not.toContain('invalid_grant')
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
    })

    it("répond 502 aussi quand l'instance ne répond plus à l'échange", async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_TOKEN_EXCHANGE_FAILED')
    })

    it("ne suit aucune redirection : chaque appel part avec redirect: 'error'", async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes('/oauth/token')) {
          return { ok: true, json: async () => ({ access_token: 'jeton-acces', scope: 'read' }) }
        }
        return { ok: true, json: async () => ({ id: '42', username: 'alice' }) }
      })
      vi.stubGlobal('fetch', fetchMock)
      await appeler({ code: 'code-ok', state: ETAT })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      for (const [, init] of fetchMock.mock.calls as any[]) expect(init.redirect).toBe('error')
    })

    it("l'instance répond par une redirection → 502 ERR_FEDI_TOKEN_EXCHANGE_FAILED, rien d'écrit", async () => {
      // Ce que fait fetch avec redirect: 'error' devant un 302.
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('unexpected redirect') }))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_TOKEN_EXCHANGE_FAILED')
      expect(mockUpsertAccount).not.toHaveBeenCalled()
    })

    it("point d'accès sur une adresse interne → 502, aucun appel", async () => {
      mockGetInstance.mockResolvedValue({ ...INSTANCE, token_endpoint: 'https://interne.test/oauth/token' })
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(502)
      expect(res.data.code).toBe('ERR_FEDI_TOKEN_EXCHANGE_FAILED')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it("point d'accès hors https ou sur un autre port → 502, aucun appel", async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      for (const token_endpoint of ['http://piaille.fr/oauth/token', 'https://piaille.fr:8764/oauth/token']) {
        mockGetInstance.mockResolvedValue({ ...INSTANCE, token_endpoint })
        const res = await appeler({ code: 'code-ok', state: ETAT })
        expect(res.init.status).toBe(502)
      }
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('répond 503 ERR_SRV_UNAVAILABLE quand la base tombe, sans rien avoir écrit à moitié', async () => {
      mockGetInstance.mockRejectedValue(new Error('connection terminated'))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
    })

    it('répond 500 ERR_SRV_INTERNAL sur une erreur non classée de notre côté', async () => {
      mockGetInstance.mockRejectedValue(new Error('unexpected token in JSON'))
      const res = await appeler({ code: 'code-ok', state: ETAT })
      expect(res.init.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to complete Fediverse OAuth')
      expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
    })
  })

  describe('depuis l’onboarding v3 : l’échec revient sur l’écran d’erreur', () => {
    const RETOUR = '/fr/onboarding/upload?network=fediverse'
    const cookieV3 = { ...COOKIE, redirectTo: RETOUR }

    it("l'instance ne répond plus à l'échange → renvoi avec ERR_FEDI_TOKEN_EXCHANGE_FAILED", async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
      const res = await appeler({ code: 'code-ok', state: ETAT }, cookieV3)
      expect(res.init.status).toBe(307)
      expect(res.redirectedTo).toBe(`https://app.test${RETOUR}&error=ERR_FEDI_TOKEN_EXCHANGE_FAILED`)
    })

    it('refus de la personne → renvoi avec ERR_FEDI_DENIED', async () => {
      const res = await appeler({ error: 'access_denied', state: ETAT }, cookieV3)
      expect(res.redirectedTo).toBe(`https://app.test${RETOUR}&error=ERR_FEDI_DENIED`)
    })

    it('panne de notre côté → renvoi avec ERR_SRV_INTERNAL', async () => {
      mockGetInstance.mockRejectedValue(new Error('boom'))
      const res = await appeler({ code: 'code-ok', state: ETAT }, cookieV3)
      expect(res.redirectedTo).toBe(`https://app.test${RETOUR}&error=ERR_SRV_INTERNAL`)
    })

    it('une page de retour étrangère garde le JSON (pas de redirection ouverte)', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
      const res = await appeler({ code: 'code-ok', state: ETAT }, { ...COOKIE, redirectTo: 'https://evil.example/fr/onboarding/upload' })
      expect(res.init.status).toBe(502)
      expect(res.redirectedTo).toBeUndefined()
    })
  })
})
