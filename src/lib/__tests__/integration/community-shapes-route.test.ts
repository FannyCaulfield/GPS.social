import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/communities/shapes (V3-15 : sortie de /api/dev/, plus de garde DEV_PAGES). Route réelle ;
 * middleware, base et logger mockés (`TEST_SKIP_DB=1`). À froid, un seul parcours de la table même
 * si plusieurs appels arrivent ensemble ; ensuite, la mémoire du processus.
 */

const mockTransaction = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/database', () => ({ transactionGraph: mockTransaction }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

let tableReads = 0

function fakeClient() {
  return {
    query: vi.fn(async (q: string | { text: string }) => {
      const text = typeof q === 'string' ? q : q.text
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      if (text.includes('FROM graph.versions')) return { rows: [{ id: 7 }] }
      tableReads += 1
      await new Promise((resolve) => setTimeout(resolve, 10))
      return { rows: [['1.2', 0.1, 0.2], ['1.2', 0.3, 0.4], ['3.1', 0.5, 0.6]] }
    }),
  }
}

async function shapes(session: any = SESSION, params: Record<string, string> = { v: '7' }) {
  const { GET } = await import('@/app/api/communities/shapes/route')
  return (GET as any)(request(params), {}, session)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  tableReads = 0
  mockTransaction.mockImplementation(async (fn: (client: any) => Promise<any>) => fn(fakeClient()))
})

describe('GET /api/communities/shapes', () => {
  it('sans session : 401', async () => {
    const res = await shapes(null)
    expect(res.status).toBe(401)
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it('ouverte sans DEV_PAGES (la carte en dépend)', async () => {
    vi.stubEnv('DEV_PAGES', 'off')
    const res = await shapes()
    expect(res.status ?? 200).toBe(200)
    expect(res.data.version).toBe(7)
    vi.unstubAllEnvs()
  })

  it('trois appels ensemble à froid : un seul parcours de la table', async () => {
    const results = await Promise.all([shapes(), shapes(), shapes()])
    expect(results.map((r) => r.status ?? 200)).toEqual([200, 200, 200])
    expect(results.every((r) => r.data.version === 7)).toBe(true)
    expect(tableReads).toBe(1)
  })

  it('appel suivant, même version : la mémoire, pas de nouveau parcours', async () => {
    await shapes()
    await shapes()
    expect(tableReads).toBe(1)
  })
})
