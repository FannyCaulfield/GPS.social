import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/auth/bluesky/callback — à qui appartient le DID.
 *
 * Entièrement mocké : ni Bluesky, ni base. Le propriétaire se lit d'abord dans social_accounts
 * (là où le reste de l'app le lit), puis dans les jetons (accounts). Lu dans `accounts` seulement,
 * une ligne de jetons absente faisait créer un nouvel utilisateur : le membre arrivait dans un
 * compte vide, et son DID y était déplacé.
 */

const DID = 'did:plc:alice'

const mockGetUserByProviderId = vi.fn()
const mockGetUserByBlueskyId = vi.fn()
const mockUpdateBlueskyProfile = vi.fn()
const mockCreateUser = vi.fn()
const mockUpsertSocialAccount = vi.fn()
const mockUpsertAccount = vi.fn()
const mockAuth = vi.fn()
const mockSignIn = vi.fn()

vi.mock('next/server', () => {
  class NextResponse {
    constructor(public data: any, public init: any = {}) {}
    get status() { return this.init?.status ?? 200 }
    static json(data: any, init: any = {}) { return new NextResponse(data, init) }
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
  withPublicValidation: (_schema: unknown, handler: (request: any) => Promise<any>) => async (request: any) => handler(request),
}))

vi.mock('@/app/auth', () => ({ auth: mockAuth, signIn: mockSignIn }))

vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: async () => ({ callback: async () => ({ session: { sub: DID }, state: undefined }) }),
  getStoredBlueskySession: async () => ({ tokenSet: { access_token: 'acces', refresh_token: 'refresh', token_type: 'DPoP', scope: 'atproto' } }),
}))

vi.mock('@/lib/repositories/auth/pg-bluesky-repository', () => ({
  pgBlueskyRepository: { getUserByBlueskyId: mockGetUserByBlueskyId, updateBlueskyProfile: mockUpdateBlueskyProfile },
}))

vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { getUserByProviderId: mockGetUserByProviderId, createUser: mockCreateUser },
}))

vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { upsertSocialAccount: mockUpsertSocialAccount },
}))

vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: { upsertAccount: mockUpsertAccount },
}))

vi.mock('@/lib/services/blueskyServices', () => ({ BlueskyService: class {} }))
vi.mock('@/lib/consent/seedFeedConsent', () => ({ seedFeedConsentForNewMember: vi.fn() }))
vi.mock('@/lib/services/memberIdentityService', () => ({ recordAccountProfile: vi.fn() }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

function requete() {
  return { nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams({ code: 'c', state: 's' }) } }
}

async function appeler() {
  const { GET } = await import('@/app/api/auth/bluesky/callback/route')
  return (GET as any)(requete())
}

describe('GET /api/auth/bluesky/callback : le propriétaire du DID', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })))
    mockAuth.mockResolvedValue(null)
    mockGetUserByProviderId.mockResolvedValue(null)
    mockGetUserByBlueskyId.mockResolvedValue(null)
    mockCreateUser.mockResolvedValue({ id: 'user-neuf' })
    mockSignIn.mockResolvedValue({ ok: true })
  })

  it('ligne de jetons absente, compte lié dans social_accounts : le membre retrouve SON compte, aucun utilisateur créé', async () => {
    mockGetUserByProviderId.mockResolvedValue({ id: 'user-alice' })

    await appeler()

    expect(mockGetUserByProviderId).toHaveBeenCalledWith('bluesky', DID)
    expect(mockCreateUser).not.toHaveBeenCalled()
    expect(mockUpsertSocialAccount).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-alice', provider_account_id: DID }))
    expect(mockUpsertAccount).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-alice', provider_account_id: DID }))
    expect(mockSignIn).toHaveBeenCalledWith('bluesky', expect.objectContaining({ id: 'user-alice' }))
  })

  it('compte connu seulement par ses jetons (ancienne donnée) : toujours retrouvé', async () => {
    mockGetUserByBlueskyId.mockResolvedValue({ id: 'user-alice' })

    await appeler()

    expect(mockCreateUser).not.toHaveBeenCalled()
    expect(mockSignIn).toHaveBeenCalledWith('bluesky', expect.objectContaining({ id: 'user-alice' }))
  })

  it('session ouverte d’un autre membre, DID lié dans social_accounts : refus « déjà lié », rien d’écrit', async () => {
    mockAuth.mockResolvedValue({ user: { id: 'user-bob' } })
    mockGetUserByProviderId.mockResolvedValue({ id: 'user-alice' })

    const res = await appeler()

    expect(res.status).toBe(307)
    expect((res as any).redirectedTo).toContain('BlueskyAccountAlreadyLinked')
    expect(mockUpsertSocialAccount).not.toHaveBeenCalled()
    expect(mockUpsertAccount).not.toHaveBeenCalled()
  })

  it('DID inconnu partout : nouvel utilisateur', async () => {
    await appeler()

    expect(mockCreateUser).toHaveBeenCalledTimes(1)
    expect(mockSignIn).toHaveBeenCalledWith('bluesky', expect.objectContaining({ id: 'user-neuf' }))
  })
})
