import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La sheet « Un seul nom » (103) : la réponse gardée dans Redis pour une liste de comptes liés (charge,
 * 15/12/2026 pour « rien à montrer », 16/12 pour une sheet due), au lieu de 3 à 4 lectures en base à
 * chaque page rendue.
 */

const mockNoticeSeen = vi.fn()
const mockMarkNoticeSeen = vi.fn(async () => true)
const mockFeedState = vi.fn(async () => ({ seenAt: null as string | null }))
const mockFindByUsers = vi.fn()
const mockFindAccounts = vi.fn()
const store = new Map<string, string>()
const mockGet = vi.fn(async (key: string) => store.get(key) ?? null)
const mockSet = vi.fn(async (key: string, value: string) => {
  store.set(key, value)
  return true
})
const mockDel = vi.fn(async (key: string) => store.delete(key))

vi.mock('@/lib/repositories/network/pg-member-identity-repository', () => ({
  pgMemberIdentityRepository: { noticeSeen: mockNoticeSeen, markNoticeSeen: mockMarkNoticeSeen, findByUsers: mockFindByUsers, findAccounts: mockFindAccounts },
}))
vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({
  pgConsentRepository: { getFeedConsentState: mockFeedState },
}))
vi.mock('@/lib/services/memberHistoryService', () => ({ recordMemberHistory: vi.fn() }))
vi.mock('@/lib/redis', () => ({ redis: { get: mockGet, set: mockSet, del: mockDel } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const USER = '11111111-1111-4111-8111-111111111111'
const ONE = [{ provider: 'bluesky', username: 'moi.bsky.social', instance: '' }]
const TWO = [...ONE, { provider: 'mastodon', username: 'moi', instance: 'https://piaille.fr' }]

beforeEach(() => {
  vi.clearAllMocks()
  store.clear()
  mockNoticeSeen.mockResolvedValue(false)
  // Aucune identité calculable : rien à montrer.
  mockFindByUsers.mockResolvedValue([])
  mockFindAccounts.mockResolvedValue([])
})

describe('identityNoticeFor : « rien à montrer » gardé', () => {
  it('rien à montrer : gardé pour cette liste de comptes ; la page suivante ne relit pas la base', async () => {
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    expect(await identityNoticeFor(USER, ONE)).toBeNull()
    expect(mockNoticeSeen).toHaveBeenCalledTimes(1)
    expect(mockSet).toHaveBeenCalledWith(`identity:notice:v2:${USER}`, JSON.stringify({ f: 'bluesky:moi.bsky.social:', n: null }), 6 * 3600)
    expect(await identityNoticeFor(USER, ONE)).toBeNull()
    expect(mockNoticeSeen).toHaveBeenCalledTimes(1)
    expect(mockFindByUsers).toHaveBeenCalledTimes(1)
  })

  it('déjà vue : gardée aussi', async () => {
    mockNoticeSeen.mockResolvedValue(true)
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    expect(await identityNoticeFor(USER, TWO)).toBeNull()
    expect(await identityNoticeFor(USER, [...TWO].reverse())).toBeNull()
    expect(mockNoticeSeen).toHaveBeenCalledTimes(1)
    expect(mockFindByUsers).not.toHaveBeenCalled()
  })

  it('un compte lié de plus : la question se repose aussitôt', async () => {
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    await identityNoticeFor(USER, ONE)
    await identityNoticeFor(USER, TWO)
    expect(mockNoticeSeen).toHaveBeenCalledTimes(2)
  })

  it('une erreur : rien de gardé ; sans la liste des comptes : rien de gardé non plus', async () => {
    mockNoticeSeen.mockRejectedValueOnce(new Error('down'))
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    expect(await identityNoticeFor(USER, ONE)).toBeNull()
    expect(mockSet).not.toHaveBeenCalled()
    expect(await identityNoticeFor(USER)).toBeNull()
    expect(mockSet).not.toHaveBeenCalled()
    // La clé, puis l'ancienne marque (avant le 16/12) ; rien sans la liste des comptes.
    expect(mockGet).toHaveBeenCalledTimes(2)
  })

  it('un choix des Réglages efface la marque', async () => {
    const { saveMemberIdentityChoice } = await import('@/lib/services/memberIdentityService')
    store.set(`identity:notice:v2:${USER}`, 'x')
    const { pgMemberIdentityRepository } = await import('@/lib/repositories/network/pg-member-identity-repository')
    ;(pgMemberIdentityRepository as any).saveChoice = vi.fn(async () => ({ before: true }))
    await saveMemberIdentityChoice(USER, { separate: false })
    expect(mockDel).toHaveBeenCalledWith(`identity:notice:v2:${USER}`)
    expect(mockDel).toHaveBeenCalledWith(`identity:notice:none:${USER}`)
  })

  it('l\'ancienne marque « rien à montrer » (avant le 16/12) vaut encore', async () => {
    store.set(`identity:notice:none:${USER}`, 'bluesky:moi.bsky.social:')
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    expect(await identityNoticeFor(USER, ONE)).toBeNull()
    expect(mockNoticeSeen).not.toHaveBeenCalled()
  })
})

describe('identityNoticeFor : une sheet due, gardée aussi (16/12)', () => {
  const settingsRows = () => {
    mockFindByUsers.mockResolvedValue([{
      user_id: USER, identity_id: '22222222-2222-4222-8222-222222222222', separate: false,
      name: 'Moi', name_is_handle: false, name_network: 'bluesky', name_account_id: 'a1',
      avatar_url: 'https://cdn.bsky.app/moi.jpg', avatar_network: 'bluesky', avatar_account_id: 'a1',
    }])
    mockFindAccounts.mockResolvedValue([
      { user_id: USER, identity_id: '22222222-2222-4222-8222-222222222222', account_id: 'a1', network: 'bluesky', identifier: 'moi.bsky.social', name: 'Moi', avatar_url: 'https://cdn.bsky.app/moi.jpg', linked_at: null },
      { user_id: USER, identity_id: '22222222-2222-4222-8222-222222222222', account_id: 'a2', network: 'mastodon', identifier: 'moi@piaille.fr', name: 'Moi aussi', avatar_url: null, linked_at: null },
    ])
  }

  it('due : rendue, gardée 1 h ; la page suivante ne relit ni l\'identité ni ses comptes', async () => {
    settingsRows()
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    const first = await identityNoticeFor(USER, TWO, true)
    expect(first).toMatchObject({ feedConsentSeen: true })
    expect(first?.name).toBeTruthy()
    expect(mockSet).toHaveBeenCalledWith(`identity:notice:v2:${USER}`, expect.any(String), 3600)
    expect(await identityNoticeFor(USER, TWO, true)).toEqual(first)
    expect(mockNoticeSeen).toHaveBeenCalledTimes(1)
    expect(mockFindAccounts).toHaveBeenCalledTimes(1)
    // Le consentement feed fourni par l'appelant : jamais relu.
    expect(mockFeedState).not.toHaveBeenCalled()
  })

  it('sans le consentement feed de l\'appelant : relu, et pas gardé avec la sheet', async () => {
    settingsRows()
    const { identityNoticeFor } = await import('@/lib/services/memberIdentityService')
    expect((await identityNoticeFor(USER, TWO))?.feedConsentSeen).toBe(false)
    mockFeedState.mockResolvedValueOnce({ seenAt: '2026-12-16T10:00:00.000Z' })
    expect((await identityNoticeFor(USER, TWO))?.feedConsentSeen).toBe(true)
    expect(mockFeedState).toHaveBeenCalledTimes(2)
  })

  it('vue : la sheet gardée est effacée, la page suivante ne la montre plus', async () => {
    settingsRows()
    const { identityNoticeFor, markIdentityNoticeSeen } = await import('@/lib/services/memberIdentityService')
    expect(await identityNoticeFor(USER, TWO, true)).not.toBeNull()
    await markIdentityNoticeSeen(USER)
    expect(mockMarkNoticeSeen).toHaveBeenCalledWith(USER)
    mockNoticeSeen.mockResolvedValue(true)
    expect(await identityNoticeFor(USER, TWO, true)).toBeNull()
  })
})
