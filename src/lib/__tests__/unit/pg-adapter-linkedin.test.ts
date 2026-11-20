import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La connexion LinkedIn garde le nom OIDC pour la carte de profil v3 (28/10 ; 101) :
 * `username` reste l'e-mail (l'ancien front le lit), le nom part dans
 * `identity.platform_accounts.metadata`, jamais l'e-mail ; une écriture en échec ne fait pas
 * échouer la connexion. Mocké (`TEST_SKIP_DB=1`).
 */

const mockUpsert = vi.fn()
const mockGetSocial = vi.fn()
const mockGetUser = vi.fn()
const mockUpdateUser = vi.fn()
const mockRecordName = vi.fn()
const mockLogWarning = vi.fn()

vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { upsertSocialAccount: mockUpsert, getSocialAccountsByUserId: mockGetSocial },
}))
vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { getUser: mockGetUser, updateUser: mockUpdateUser },
}))
vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({ pgAccountRepository: {} }))
vi.mock('@/lib/repositories/auth/pg-mastodon-instance-repository', () => ({ pgMastodonInstanceRepository: {} }))
vi.mock('@/lib/repositories/network/pg-member-linkedin-repository', () => ({
  pgMemberLinkedinRepository: { recordName: mockRecordName },
}))
vi.mock('@/lib/consent/seedFeedConsent', () => ({ seedFeedConsentForNewMember: vi.fn() }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const USER = { id: 'user-1', name: 'Hélène', email: 'compte@example.org', has_onboarded: true }
const PROFILE = {
  sub: 'li-sub-123', name: 'Hélène Dupont', given_name: 'Hélène', family_name: 'Dupont',
  email: 'helene.dupont@example.org', email_verified: true, picture: 'https://media.licdn.com/p.jpg',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue(USER)
  mockGetSocial.mockResolvedValue([])
  mockUpsert.mockResolvedValue({})
  mockRecordName.mockResolvedValue(true)
})

async function connectLinkedin(profile: Record<string, unknown> = PROFILE) {
  const { updateUser } = await import('@/lib/pg-adapter')
  return updateUser('user-1', { provider: 'linkedin', profile: profile as never })
}

describe('connexion LinkedIn : le nom gardé pour la carte de profil', () => {
  it('`username` inchangé (l’e-mail, lu par l’ancien front) ; le nom gardé à part, sans l’e-mail', async () => {
    await connectLinkedin()
    expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({ provider: 'linkedin', provider_account_id: 'li-sub-123', username: 'helene.dupont@example.org' }))
    expect(mockRecordName).toHaveBeenCalledWith('user-1', 'li-sub-123', { name: 'Hélène Dupont', given_name: 'Hélène', family_name: 'Dupont' })
    expect(JSON.stringify(mockRecordName.mock.calls)).not.toContain('example.org')
    // Le compte social est écrit AVANT le nom : la ligne de platform_accounts existe déjà.
    expect(mockUpsert.mock.invocationCallOrder[0]).toBeLessThan(mockRecordName.mock.invocationCallOrder[0])
  })

  it('un nom en forme d’e-mail n’est pas gardé ; rien de gardable → aucune écriture', async () => {
    await connectLinkedin({ sub: 'li-sub-123', name: 'helene@example.org', email: 'helene@example.org' })
    expect(mockRecordName).not.toHaveBeenCalled()
  })

  it('jamais bloquant : écriture en échec ou ligne absente → la connexion réussit, avertissement', async () => {
    mockRecordName.mockRejectedValueOnce(new Error('permission denied'))
    await expect(connectLinkedin()).resolves.toMatchObject({ id: 'user-1' })
    mockRecordName.mockResolvedValueOnce(false)
    await expect(connectLinkedin()).resolves.toMatchObject({ id: 'user-1' })
    expect(mockLogWarning).toHaveBeenCalledTimes(2)
  })

  it('YouTube : rien n’est gardé par ce chemin', async () => {
    const { updateUser } = await import('@/lib/pg-adapter')
    await updateUser('user-1', { provider: 'youtube', profile: { sub: 'g-1', name: 'Hélène', email: 'h@example.org' } as never })
    expect(mockRecordName).not.toHaveBeenCalled()
  })
})
