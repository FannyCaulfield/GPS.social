import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * DELETE /api/archive?network=twitter|linkedin — supprimer son archive (Réglages › Mes archives,
 * 08/12/2026). Entièrement mocké : la fonction SQL (184) est appelée par une transaction simulée,
 * Redis est un faux, next/server celui de setup.ts (`{ data, status }`). Lancer avec `TEST_SKIP_DB=1`. La fonction elle-même, sur vraie base :
 * integration/pg-archive-delete.test.ts.
 */

const mockClientQuery = vi.fn()
const mockTransaction = vi.fn(async (run: (client: { query: typeof mockClientQuery }) => Promise<unknown>) => run({ query: mockClientQuery }))
const mockRedisDel = vi.fn()
const mockDeleteByPattern = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>, options: unknown) => {
    const wrapped = async (request: any, data: any, session: any) => handler(request, data, session)
    ;(wrapped as any).options = options
    return wrapped
  },
}))

vi.mock('@/lib/database', () => ({ transactionNetwork: mockTransaction }))
vi.mock('@/lib/redis', () => ({ redis: { del: mockRedisDel, deleteByPattern: mockDeleteByPattern } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }

function request(network: string | null) {
  const url = network === null ? 'https://gps.social/api/archive' : `https://gps.social/api/archive?network=${network}`
  return new Request(url, { method: 'DELETE' })
}

async function call(network: string | null, session: any = SESSION) {
  const { DELETE } = await import('@/app/api/archive/route')
  return (DELETE as any)(request(network), {}, session)
}

function sqlAnswers(result: unknown) {
  mockClientQuery.mockImplementation(async (sql: string) => (sql.startsWith('SET LOCAL') ? { rows: [] } : { rows: [{ result }] }))
}

describe('DELETE /api/archive', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockRedisDel.mockResolvedValue(true)
    mockDeleteByPattern.mockResolvedValue(0)
  })

  it('a sa limite explicite (20 / 5 min) et valide le réseau dans l’URL', async () => {
    const { DELETE } = await import('@/app/api/archive/route')
    const options = (DELETE as any).options
    expect(options.customRateLimit).toEqual({ windowMs: 5 * 60_000, maxRequests: 20 })
    expect(options.requireAuth).toBe(true)
    expect(options.queryParamsSchema.safeParse({ network: 'twitter' }).success).toBe(true)
    expect(options.queryParamsSchema.safeParse({ network: 'bluesky' }).success).toBe(false)
  })

  it('X : appelle network.archive_delete pour la personne de la session, plafonnée, puis vide ses caches', async () => {
    sqlAnswers({ status: 'ok', deleted: true, cancelled_follow_job: true })
    const response = await call('twitter')
    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ deleted: true, cancelledFollowJob: true })
    expect(mockClientQuery.mock.calls[0][0]).toMatch(/SET LOCAL statement_timeout = 60000/)
    expect(mockClientQuery).toHaveBeenCalledWith('SELECT network.archive_delete($1::uuid, $2::text) AS result', ['user-1', 'twitter'])
    expect(mockRedisDel).toHaveBeenCalledWith('user:stats:user-1')
    expect(mockRedisDel).toHaveBeenCalledWith('search:ranking:relevant:user-1')
    expect(mockDeleteByPattern).toHaveBeenCalledWith('community:cards:user-1:*')
  })

  it('LinkedIn : même chemin ; rien à effacer → 200 deleted:false, caches laissés', async () => {
    sqlAnswers({ status: 'ok', deleted: false, cancelled_follow_job: false })
    const response = await call('linkedin')
    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ deleted: false, cancelledFollowJob: false })
    expect(mockClientQuery).toHaveBeenCalledWith(expect.any(String), ['user-1', 'linkedin'])
    expect(mockRedisDel).not.toHaveBeenCalled()
  })

  it('un import ou un suivi lit l’archive → 409 ERR_UPLOAD_ARCHIVE_BUSY, famille retry', async () => {
    sqlAnswers({ status: 'busy' })
    const response = await call('twitter')
    expect(response.status).toBe(409)
    expect(response.data.code).toBe('ERR_UPLOAD_ARCHIVE_BUSY')
    const { ERROR_RECOVERY } = await import('@/lib/api-errors-recovery')
    expect(ERROR_RECOVERY.ERR_UPLOAD_ARCHIVE_BUSY).toBe('retry')
    expect(mockRedisDel).not.toHaveBeenCalled()
  })

  it('plus d’une minute → 503 ERR_SRV_UNAVAILABLE (rien d’effacé, on peut réessayer)', async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
    })
    const response = await call('twitter')
    expect(response.status).toBe(503)
    expect(response.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('184 pas appliquée (fonction absente) → 500 ERR_SRV_INTERNAL', async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('function network.archive_delete(uuid, text) does not exist'), { code: '42883' })
    })
    const response = await call('twitter')
    expect(response.status).toBe(500)
    expect(response.data.code).toBe('ERR_SRV_INTERNAL')
  })

  it('réseau absent ou inconnu → 400 ERR_SRV_VALIDATION, sans appel à la base', async () => {
    for (const network of [null, 'bluesky', 'twitter;']) {
      const response = await call(network)
      expect(response.status).toBe(400)
      expect(response.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it('sans session → 401', async () => {
    const response = await call('twitter', null)
    expect(response.status).toBe(401)
    expect(mockTransaction).not.toHaveBeenCalled()
  })
})
