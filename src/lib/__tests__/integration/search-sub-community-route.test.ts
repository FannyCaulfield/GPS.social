import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/search/sub-community (carte de profil, la sous-communauté d'une personne ; 19/10).
 * Route et repository réels ; middleware, base et logger mockés (`TEST_SKIP_DB=1`). La garde (qui
 * l'app montre) est dans la fonction SQL (086) : ses preuves sont en fin de migration. Le badge
 * « Soutien » (133) est lu par la même route ; sur vraie base : `pg-supporter-repository.test.ts`.
 */

const mockQueryNetwork = vi.fn()
const mockLogWarning = vi.fn()
vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/database', () => ({ queryNetwork: mockQueryNetwork, queryGraph: vi.fn(), transactionNetwork: vi.fn() }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: '00000000-0000-4000-8000-0000000000aa' } }
const IDENTITY = '00000000-0000-4000-8000-000000000001'
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })
async function call(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/search/sub-community/route')
  return (GET as any)(request(params), {}, session)
}

/** Une réponse par fonction appelée : 086 (`sub`) et 133 (`supporter`). */
function answer(sub: unknown, supporter: unknown = false) {
  mockQueryNetwork.mockImplementation(async (text: string) =>
    text.includes('person_supporter') ? { rows: [{ supporter }] } : { rows: [{ sub }] })
}

beforeEach(() => {
  vi.clearAllMocks()
  answer('1.1')
})

describe('GET /api/search/sub-community', () => {
  it('401 sans session, sans lire la base', async () => {
    expect((await call({ id: `i:${IDENTITY}` }, { user: null })).status).toBe(401)
    expect(mockQueryNetwork).not.toHaveBeenCalled()
  })

  it('400 : clé absente, d’un autre réseau, paramètre en trop', async () => {
    const cases: Record<string, string>[] = [{}, { id: 'b:did:plc:x' }, { id: `i:${IDENTITY}`, x: '1' }]
    for (const params of cases) {
      expect((await call(params)).status).toBe(400)
    }
    expect(mockQueryNetwork).not.toHaveBeenCalled()
  })

  it('la clé de la sous-communauté, par la fonction de 086, private no-store', async () => {
    const res = await call({ id: `i:${IDENTITY}` })
    expect(res.data).toEqual({ sub: '1.1', supporter: false })
    expect(res.headers?.['Cache-Control'] ?? res.headers?.get?.('Cache-Control')).toBe('private, no-store')
    expect(mockQueryNetwork).toHaveBeenCalledWith(expect.stringContaining('network.person_sub_community($1::uuid, $2::text)'), [SESSION.user.id, `i:${IDENTITY}`])
  })

  it('null : pas de sous-communauté, ou une valeur illisible', async () => {
    answer(null)
    expect((await call({ id: 'x:12345' })).data).toEqual({ sub: null, supporter: false })
    answer('pas une clé')
    expect((await call({ id: 'x:12345' })).data).toEqual({ sub: null, supporter: false })
  })

  it('sans 086 (42883) ou sur une version sans sous-communautés (42703) : null, un avertissement', async () => {
    for (const code of ['42883', '42703']) {
      mockQueryNetwork.mockImplementation(async (text: string) => {
        if (text.includes('person_supporter')) return { rows: [{ supporter: false }] }
        throw Object.assign(new Error('missing'), { code })
      })
      expect((await call({ id: `i:${IDENTITY}` })).data).toEqual({ sub: null, supporter: false })
    }
    expect(mockLogWarning).toHaveBeenCalledTimes(2)
  })

  it('le badge « Soutien » (133) : lu par la même requête de la carte, avec la clé seule', async () => {
    answer('1.1', true)
    expect((await call({ id: `x:12345` })).data).toEqual({ sub: '1.1', supporter: true })
    expect(mockQueryNetwork).toHaveBeenCalledWith(expect.stringContaining('network.person_supporter($1::text)'), ['x:12345'])
  })

  it('sans 133 (42883) : pas de badge, un avertissement, la sous-communauté quand même', async () => {
    mockQueryNetwork.mockImplementation(async (text: string) => {
      if (text.includes('person_supporter')) throw Object.assign(new Error('missing'), { code: '42883' })
      return { rows: [{ sub: '2.3' }] }
    })
    expect((await call({ id: `i:${IDENTITY}` })).data).toEqual({ sub: '2.3', supporter: false })
    expect(mockLogWarning).toHaveBeenCalledTimes(1)
  })

  it('une limite de débit explicite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/search/sub-community']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
  })
})
