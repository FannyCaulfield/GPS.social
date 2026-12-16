import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le rappel `session` de NextAuth (auth.config.ts), relu à chaque `auth()` : l'utilisateur et ses comptes
 * liés, une lecture chacun (charge, 15/12/2026 ; avant, les comptes étaient lus deux fois). La session
 * rendue est la même.
 */

const mockGetSessionUser = vi.fn()
const mockGetSocialAccounts = vi.fn()
const mockAdapterGetUser = vi.fn()

vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { getSessionUser: mockGetSessionUser },
}))
vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { getSocialAccountsByUserId: mockGetSocialAccounts },
}))
vi.mock('@/lib/pg-adapter', () => ({ pgAdapter: { getUser: mockAdapterGetUser } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const USER = '11111111-1111-4111-8111-111111111111'
const now = new Date('2026-12-15T10:00:00Z')
const account = (provider: string, provider_account_id: string, username: string, instance = '') => ({
  id: `${provider}-row`, user_id: USER, provider, provider_account_id, username, instance, email: null,
  is_primary: false, created_at: now, updated_at: now, last_seen_at: null,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockGetSessionUser.mockResolvedValue({
    id: USER, name: 'Moi', email: null, email_verified: null, image: null, created_at: now, updated_at: now,
    has_onboarded: true, hqx_newsletter: false, oep_accepted: true, automatic_reconnect: true, research_accepted: false,
    have_seen_newsletter: true, have_seen_v2: true,
  })
  mockGetSocialAccounts.mockResolvedValue([
    account('bluesky', 'did:plc:moi', 'moi.bsky.social'),
    account('mastodon', '42', 'moi', 'https://piaille.fr'),
    account('twitter', '123', 'moi_x'),
  ])
})

describe('rappel session', () => {
  it('une lecture de l’utilisateur, une des comptes ; la session porte les mêmes champs', async () => {
    const { authConfig } = await import('@/app/auth.config')
    const session = await (authConfig.callbacks as any).session({
      session: { user: { name: 'x' }, expires: '2027-01-01' },
      token: { id: USER, bluesky_username: 'jeton.bsky.social', mastodon_auth_at: 1_700_000_000 },
    })
    expect(mockGetSessionUser).toHaveBeenCalledTimes(1)
    expect(mockGetSocialAccounts).toHaveBeenCalledTimes(1)
    expect(mockAdapterGetUser).not.toHaveBeenCalled()
    expect(session.user).toMatchObject({
      id: USER,
      has_onboarded: true,
      oep_accepted: true,
      automatic_reconnect: true,
      have_seen_newsletter: true,
      research_accepted: false,
      name: 'Moi',
      twitter_id: '123',
      twitter_username: 'moi_x',
      bluesky_id: 'did:plc:moi',
      bluesky_username: 'jeton.bsky.social',
      mastodon_id: '42',
      mastodon_username: 'moi',
      mastodon_instance: 'https://piaille.fr',
      mastodon_auth_at: 1_700_000_000,
    })
    expect(session.user.social_accounts).toEqual([
      { provider: 'bluesky', username: 'moi.bsky.social', instance: '' },
      { provider: 'mastodon', username: 'moi', instance: 'https://piaille.fr' },
      { provider: 'twitter', username: 'moi_x', instance: '' },
    ])
  })

  it('utilisateur supprimé : la session reste celle de NextAuth, sans id', async () => {
    mockGetSessionUser.mockResolvedValue(null)
    const { authConfig } = await import('@/app/auth.config')
    const session = await (authConfig.callbacks as any).session({ session: { user: { name: 'x' } }, token: { id: USER } })
    expect(session.user).toEqual({ name: 'x' })
  })
})
