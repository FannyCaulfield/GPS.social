import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetProviderAccount = vi.fn()
const mockUpdateTokens = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockDpopFetch = vi.fn()
const mockRestore = vi.fn()

vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: {
    getProviderAccount: mockGetProviderAccount,
    updateTokens: mockUpdateTokens,
  },
}))

vi.mock('@/lib/services/blueskyOAuthClient', () => ({
  createBlueskyOAuthClient: vi.fn(async () => ({
    restore: mockRestore,
  })),
}))

vi.mock('@/lib/services/redisClient', () => ({
  getRedis: () => ({
    get: mockRedisGet,
    set: mockRedisSet,
  }),
}))

vi.mock('@/lib/log_utils', () => ({
  default: {
    logError: vi.fn(),
    logWarning: vi.fn(),
    logInfo: vi.fn(),
    logDebug: vi.fn(),
  },
}))

describe('AccountService.verifyAndRefreshBlueskyToken', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDpopFetch.mockResolvedValue({
      ok: true,
    })
    mockRestore.mockResolvedValue({
      dpopFetch: mockDpopFetch,
    })
  })

  it('syncs Redis OAuth session tokens from the database when they differ', async () => {
    mockGetProviderAccount.mockResolvedValue({
      provider: 'bluesky',
      provider_account_id: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      access_token: 'db-access-token',
      refresh_token: 'db-refresh-token',
    })

    mockRedisGet.mockResolvedValue(JSON.stringify({
      tokenSet: {
        access_token: 'redis-access-token',
        refresh_token: 'redis-refresh-token',
        scope: 'atproto transition:generic',
      },
    }))

    const { AccountService } = await import('@/lib/services/accountService')
    const service = new AccountService()

    const result = await service.verifyAndRefreshBlueskyToken('user-123')

    expect(result).toEqual({ success: true })
    expect(mockGetProviderAccount).toHaveBeenCalledWith('bluesky', 'user-123')
    expect(mockRedisGet).toHaveBeenCalledWith('bsky:session:did:plc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(mockUpdateTokens).toHaveBeenCalledWith('bluesky', 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
      access_token: 'redis-access-token',
      refresh_token: 'redis-refresh-token',
      expires_at: null,
    })
    expect(mockRedisSet).not.toHaveBeenCalled()
  })

  it('does not rewrite Redis when OAuth session tokens already match the database', async () => {
    mockGetProviderAccount.mockResolvedValue({
      provider: 'bluesky',
      provider_account_id: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      access_token: 'db-access-token',
      refresh_token: 'db-refresh-token',
    })

    mockRedisGet.mockResolvedValue(JSON.stringify({
      tokenSet: {
        access_token: 'db-access-token',
        refresh_token: 'db-refresh-token',
        scope: 'atproto transition:generic',
      },
    }))

    const { AccountService } = await import('@/lib/services/accountService')
    const service = new AccountService()

    const result = await service.verifyAndRefreshBlueskyToken('user-123')

    expect(result).toEqual({ success: true })
    expect(mockRedisSet).not.toHaveBeenCalled()
  })
})
