import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/auth/unlink — délier un compte depuis Réglages.
 *
 * C'était l'une des trois routes qui exposaient déjà un code stable (`LAST_ACCOUNT`…).
 * Les codes sont passés à la convention `ERR_<DOMAINE>_<CAS>` ; `ProfileCard` a suivi.
 * Entièrement mocké. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockGetSocialAccountsByUserId = vi.fn()
const mockDeleteSocialAccount = vi.fn()
const mockGetProviderAccount = vi.fn()
const mockDeleteAccount = vi.fn()
const mockCancelQueuedNetworkSyncJobs = vi.fn()
const mockDeleteNetworkEdgesByUserId = vi.fn()
const mockNotifyFeed = vi.fn()
const mockToFeedAccount = vi.fn()
const mockHistoryRecord = vi.fn()
const mockClearPlace = vi.fn()
const mockDeleteBlueskySession = vi.fn()
const mockDropUnlinkedNetwork = vi.fn()

// La session OAuth Bluesky part avec le compte ; un suivi en cours lâche le réseau délié (198).
vi.mock('@/lib/services/blueskyOAuthClient', () => ({ deleteBlueskySession: mockDeleteBlueskySession }))
vi.mock('@/lib/repositories/jobs/pg-follow-jobs-repository', () => ({
  pgFollowJobsRepository: { dropUnlinkedNetwork: mockDropUnlinkedNetwork },
}))

// « Ma communauté » (185) : ma place est relue après la déliaison.
vi.mock('@/lib/services/memberPlaceCache', () => ({ clearMemberPlaceCaches: mockClearPlace }))

vi.mock('@/lib/repositories/network/pg-member-history-repository', () => ({
  pgMemberHistoryRepository: { record: mockHistoryRecord },
}))

vi.mock('@/lib/consent/feed-consent-notifier', () => ({
  notifyFeedConsentChange: mockNotifyFeed,
  toFeedConsentAccount: mockToFeedAccount,
}))

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: {
    getSocialAccountsByUserId: mockGetSocialAccountsByUserId,
    deleteSocialAccount: mockDeleteSocialAccount,
  },
}))

vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: { getProviderAccount: mockGetProviderAccount, deleteAccount: mockDeleteAccount },
}))

vi.mock('@/lib/repositories/jobs/networkCleanupRepository', () => ({
  cancelQueuedNetworkSyncJobs: mockCancelQueuedNetworkSyncJobs,
  deleteNetworkEdgesByUserId: mockDeleteNetworkEdgesByUserId,
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const BLUESKY = { provider: 'bluesky', provider_account_id: 'did:plc:alice', instance: null, username: 'alice.bsky.social' }
const MASTODON = { provider: 'mastodon', provider_account_id: '42', instance: 'https://piaille.fr', username: 'alice' }

async function appeler(provider: string, session: any = SESSION) {
  const { POST } = await import('@/app/api/auth/unlink/route')
  return (POST as any)({}, { provider }, session)
}

describe('POST /api/auth/unlink', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockClearPlace.mockReset()
    mockClearPlace.mockResolvedValue(undefined)
    mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, MASTODON])
    mockGetProviderAccount.mockResolvedValue({ provider_account_id: 'did:plc:alice' })
    mockCancelQueuedNetworkSyncJobs.mockResolvedValue(undefined)
    mockDeleteNetworkEdgesByUserId.mockResolvedValue(undefined)
    mockDeleteAccount.mockResolvedValue(undefined)
    mockDeleteSocialAccount.mockResolvedValue(undefined)
    mockDeleteBlueskySession.mockResolvedValue(undefined)
    mockDropUnlinkedNetwork.mockResolvedValue(0)
    mockNotifyFeed.mockResolvedValue(undefined)
    mockHistoryRecord.mockResolvedValue(undefined)
    // Le format §7.1 du compte délié (le vrai est testé dans feed-consent-notifier.test.ts).
    mockToFeedAccount.mockImplementation((account: { provider: string; provider_account_id: string; instance: string | null }) =>
      account.provider === 'bluesky'
        ? { platform: 'bluesky', provider_account_id: account.provider_account_id, username: 'alice', instance: null }
        : account.provider === 'mastodon'
          ? { platform: 'mastodon', provider_account_id: account.provider_account_id, username: 'alice', instance: 'piaille.fr' }
          : null
    )
  })

  describe('service feed prévenu (F13, règle 6)', () => {
    it('délier Bluesky envoie false au service pour ce seul compte, avant toute suppression', async () => {
      const order: string[] = []
      mockNotifyFeed.mockImplementation(async () => { order.push('notify') })
      mockDeleteSocialAccount.mockImplementation(async () => { order.push('delete') })
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockNotifyFeed).toHaveBeenCalledTimes(1)
      expect(mockNotifyFeed.mock.calls[0][0]).toBe('user-1')
      expect(mockNotifyFeed.mock.calls[0][1]).toBe(false)
      expect(mockNotifyFeed.mock.calls[0][3]).toEqual({
        accounts: [{ platform: 'bluesky', provider_account_id: 'did:plc:alice', username: 'alice', instance: null }],
      })
      expect(order).toEqual(['notify', 'delete'])
    })

    it('délier un compte qui n’est ni Bluesky ni Mastodon ne prévient pas le service', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, { provider: 'twitter', provider_account_id: '7', instance: null }])
      mockGetProviderAccount.mockResolvedValue({ provider_account_id: '7' })
      const res = await appeler('twitter')
      expect(res.data).toEqual({ success: true })
      expect(mockNotifyFeed).not.toHaveBeenCalled()
    })

    it('un compte que le service ne peut pas résoudre : la déliaison aboutit sans le prévenir', async () => {
      mockToFeedAccount.mockReturnValue(null)
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockNotifyFeed).not.toHaveBeenCalled()
      expect(mockDeleteSocialAccount).toHaveBeenCalled()
    })

    it('la mise en forme du compte échoue : la déliaison aboutit quand même', async () => {
      mockToFeedAccount.mockImplementation(() => { throw new Error('boom') })
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockNotifyFeed).not.toHaveBeenCalled()
      expect(mockDeleteSocialAccount).toHaveBeenCalled()
    })

    it('deux comptes Mastodon liés : seul celui qui est délié part en false', async () => {
      const second = { provider: 'mastodon', provider_account_id: '77', instance: 'https://mastodon.social' }
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, MASTODON, second])
      const res = await appeler('mastodon')
      expect(res.data).toEqual({ success: true })
      expect(mockNotifyFeed).toHaveBeenCalledTimes(1)
      expect(mockNotifyFeed.mock.calls[0][3].accounts.map((a: { provider_account_id: string }) => a.provider_account_id)).toEqual(['42'])
      expect(mockDeleteSocialAccount).toHaveBeenCalledWith('user-1', 'mastodon', '42', 'https://piaille.fr')
    })

    it('le dernier compte : refus avant d’avoir prévenu le service', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY])
      await appeler('bluesky')
      expect(mockNotifyFeed).not.toHaveBeenCalled()
    })
  })

  describe('cas nominal', () => {
    it('délie Bluesky : annule ses jobs, purge ses arêtes, supprime les deux lignes', async () => {
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockCancelQueuedNetworkSyncJobs).toHaveBeenCalledWith('user-1', 'bluesky')
      expect(mockDeleteNetworkEdgesByUserId).toHaveBeenCalledWith('user-1', 'bluesky')
      expect(mockDeleteAccount).toHaveBeenCalledTimes(1)
      expect(mockDeleteSocialAccount).toHaveBeenCalledWith('user-1', 'bluesky', 'did:plc:alice', null)
    })

    it('délie Bluesky : la session OAuth est effacée AVANT les comptes, puis le suivi en cours lâche Bluesky', async () => {
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockDeleteBlueskySession).toHaveBeenCalledWith('did:plc:alice')
      expect(mockDeleteBlueskySession.mock.invocationCallOrder[0]).toBeLessThan(mockDeleteAccount.mock.invocationCallOrder[0])
      expect(mockDropUnlinkedNetwork).toHaveBeenCalledWith('user-1', 'bluesky')
      expect(mockDropUnlinkedNetwork.mock.invocationCallOrder[0]).toBeGreaterThan(mockDeleteSocialAccount.mock.invocationCallOrder[0])
    })

    it('délie Mastodon : pas de session Bluesky touchée, le suivi en cours lâche Mastodon', async () => {
      const res = await appeler('mastodon')
      expect(res.data).toEqual({ success: true })
      expect(mockDeleteBlueskySession).not.toHaveBeenCalled()
      expect(mockDropUnlinkedNetwork).toHaveBeenCalledWith('user-1', 'mastodon')
    })

    it('délie YouTube : ni session Bluesky, ni suivi touché', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, { provider: 'youtube', provider_account_id: 'yt', instance: null, username: 'a' }])
      const res = await appeler('youtube')
      expect(res.data).toEqual({ success: true })
      expect(mockDeleteBlueskySession).not.toHaveBeenCalled()
      expect(mockDropUnlinkedNetwork).not.toHaveBeenCalled()
    })

    it('le suivi en cours ne se met pas à jour (198 absente) : la déliaison aboutit quand même', async () => {
      mockDropUnlinkedNetwork.mockRejectedValueOnce(new Error('function jobs.drop_unlinked_network_from_follow_job does not exist'))
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
    })

    it('journal de « Votre historique » (136) : une ligne `account_unlink` après la suppression, avec le compte', async () => {
      const order: string[] = []
      mockDeleteSocialAccount.mockImplementation(async () => { order.push('delete') })
      mockHistoryRecord.mockImplementation(async () => { order.push('history') })

      mockClearPlace.mockImplementation(async () => { order.push('place') })

      await appeler('mastodon')

      expect(order).toEqual(['delete', 'place', 'history'])
      expect(mockClearPlace).toHaveBeenCalledWith('user-1', 'unlink')
      expect(mockHistoryRecord).toHaveBeenCalledWith({
        userId: 'user-1', kind: 'account_unlink', platform: 'mastodon', detail: { account: 'alice@piaille.fr' },
      })
    })

    it('journal : rien quand la suppression échoue ; un journal en échec ne fait pas échouer la déliaison', async () => {
      mockDeleteSocialAccount.mockRejectedValueOnce(new Error('db down'))
      await appeler('bluesky')
      expect(mockHistoryRecord).not.toHaveBeenCalled()

      mockHistoryRecord.mockRejectedValue(new Error('relation "network.member_history" does not exist'))
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockHistoryRecord).toHaveBeenCalledWith(expect.objectContaining({ kind: 'account_unlink', detail: { account: 'alice.bsky.social' } }))
    })

    it('journal : rien sur un refus (dernier compte, nettoyage en échec)', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY])
      await appeler('bluesky')
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, MASTODON])
      mockCancelQueuedNetworkSyncJobs.mockRejectedValueOnce(new Error('db down'))
      await appeler('bluesky')
      expect(mockHistoryRecord).not.toHaveBeenCalled()
    })

    it('réussit même si la ligne `accounts` a déjà disparu', async () => {
      mockGetProviderAccount.mockResolvedValue(null)
      const res = await appeler('bluesky')
      expect(res.data).toEqual({ success: true })
      expect(mockDeleteAccount).not.toHaveBeenCalled()
    })
  })

  describe('refus', () => {
    it('401 ERR_AUTH_REQUIRED sans session', async () => {
      const res = await appeler('bluesky', { user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    })

    it('400 ERR_AUTH_NOT_LINKED quand le fournisseur n’est pas lié', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY, MASTODON])
      const res = await appeler('twitter')
      expect(res.status).toBe(400)
      expect(res.data).toEqual({ error: 'Account not found', code: 'ERR_AUTH_NOT_LINKED' })
      expect(mockDeleteSocialAccount).not.toHaveBeenCalled()
    })

    it('500 ERR_SRV_INTERNAL quand une suppression échoue : jamais « délié » avec des jetons restés en base', async () => {
      mockDeleteAccount.mockRejectedValueOnce(new Error('db down'))
      const res = await appeler('bluesky')
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')

      mockDeleteSocialAccount.mockRejectedValueOnce(new Error('db down'))
      const res2 = await appeler('bluesky')
      expect(res2.status).toBe(500)
      expect(res2.data.code).toBe('ERR_SRV_INTERNAL')
      expect(mockHistoryRecord).not.toHaveBeenCalled()
    })

    it('500 ERR_SRV_INTERNAL quand la session Bluesky ne s’efface pas : les comptes restent, on peut réessayer', async () => {
      mockDeleteBlueskySession.mockRejectedValueOnce(new Error('db down'))
      const res = await appeler('bluesky')
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(mockDeleteAccount).not.toHaveBeenCalled()
      expect(mockDeleteSocialAccount).not.toHaveBeenCalled()
    })

    it('400 ERR_AUTH_LAST_ACCOUNT : on ne délie pas le dernier compte', async () => {
      mockGetSocialAccountsByUserId.mockResolvedValue([BLUESKY])
      const res = await appeler('bluesky')
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_AUTH_LAST_ACCOUNT')
      expect(mockDeleteSocialAccount).not.toHaveBeenCalled()
      expect(mockDeleteNetworkEdgesByUserId).not.toHaveBeenCalled()
    })
  })

  describe('panne de notre côté', () => {
    it('500 ERR_SRV_INTERNAL si le nettoyage du réseau échoue, avant toute suppression de compte', async () => {
      mockDeleteNetworkEdgesByUserId.mockRejectedValue(new Error('deadlock detected'))
      const res = await appeler('bluesky')
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(mockDeleteSocialAccount).not.toHaveBeenCalled()
      expect(JSON.stringify(res.data)).not.toContain('deadlock')
    })

    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable', async () => {
      mockGetSocialAccountsByUserId.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
      const res = await appeler('bluesky')
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })
  })
})
