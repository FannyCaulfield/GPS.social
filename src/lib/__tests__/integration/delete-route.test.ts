import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * DELETE /api/delete — F13, règle 6 : le service feed est prévenu (consent_feed = false) AVANT
 * l'effacement du compte, sans jamais bloquer la suppression. Entièrement mocké
 * (`TEST_SKIP_DB=1`).
 */

const mockNotifyFeed = vi.fn()
const mockDeleteUser = vi.fn()
const mockUpdateUser = vi.fn()
const mockQueryNetwork = vi.fn()
const mockDeleteProjections = vi.fn()
const mockHistoryRecord = vi.fn()

// « Votre historique » (136) : supprimer le compte n'écrit AUCUNE ligne au journal — la cascade
// l'effacerait, ou ferait échouer l'ordre des suppressions.
vi.mock('@/lib/repositories/network/pg-member-history-repository', () => ({
  pgMemberHistoryRepository: { record: mockHistoryRecord },
}))

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/consent/feed-consent-notifier', () => ({ notifyFeedConsentChange: mockNotifyFeed }))
vi.mock('@/lib/redis', () => ({ redis: { del: vi.fn(), set: vi.fn() } }))
vi.mock('@/lib/database', () => ({ queryNetwork: mockQueryNetwork }))
vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { deleteUser: mockDeleteUser, updateUser: mockUpdateUser },
}))
vi.mock('@/lib/repositories/jobs/networkCleanupRepository', () => ({
  deleteAllUserNetworkProjectionData: mockDeleteProjections,
}))
vi.mock('@/lib/sse-publisher', () => ({ publishSSEEvent: vi.fn(), publishNodeTypeChanges: vi.fn() }))
vi.mock('@/lib/repositories/graph/pg-graph-nodes-repository', () => ({
  pgGraphNodesRepository: { getNodeCoordHashByTwitterId: vi.fn(async () => null) },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', has_onboarded: true, twitter_id: null } }

async function appeler(session: any = SESSION) {
  const { DELETE } = await import('@/app/api/delete/route')
  return (DELETE as any)({}, {}, session)
}

describe('DELETE /api/delete — service feed prévenu (F13)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockNotifyFeed.mockResolvedValue(undefined)
    mockDeleteUser.mockResolvedValue(undefined)
    mockUpdateUser.mockResolvedValue(undefined)
    mockQueryNetwork.mockResolvedValue({ rows: [] })
    mockDeleteProjections.mockResolvedValue(undefined)
  })

  it('envoie false au service avant d’effacer quoi que ce soit, comptes lus en base', async () => {
    const order: string[] = []
    mockNotifyFeed.mockImplementation(async () => { order.push('notify') })
    mockQueryNetwork.mockImplementation(async () => { order.push('sources'); return { rows: [] } })
    mockDeleteUser.mockImplementation(async () => { order.push('user') })

    const res = await appeler()
    expect(res.status ?? 200).toBe(200)
    expect(mockNotifyFeed).toHaveBeenCalledTimes(1)
    expect(mockNotifyFeed.mock.calls[0][0]).toBe('user-1')
    expect(mockNotifyFeed.mock.calls[0][1]).toBe(false)
    expect(mockNotifyFeed.mock.calls[0][3]).toBeUndefined()
    expect(order).toEqual(['notify', 'sources', 'user'])
    expect(mockHistoryRecord).not.toHaveBeenCalled()
  })

  it('sans session : refus, le service n’est pas appelé', async () => {
    const res = await appeler({ user: null })
    expect(res.status).toBe(401)
    expect(mockNotifyFeed).not.toHaveBeenCalled()
    expect(mockDeleteUser).not.toHaveBeenCalled()
  })
})
