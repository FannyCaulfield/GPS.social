import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/graph/v3/map/account (« Voir sur la carte → » d'une carte de profil, 04/11).
 * Route, service et repository réels ; middleware, base, logger et identités des membres mockés
 * (`TEST_SKIP_DB=1`). Qui a une place se décide dans la fonction SQL (118, même filtre que les noms
 * de la carte) : ses preuves sur la vraie base sont en fin de migration. Ici : ce que la route fait
 * de sa réponse — une ligne = la position ; aucune ligne (consentement feed seul, « Lié » non
 * visible, sans nœud, inconnu), 118 absente, aucune version = le même 404.
 */

const mockClientQuery = vi.fn()
const mockLogWarning = vi.fn()
const mockMemberIdentities = vi.fn()
vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryNetwork: vi.fn(),
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
vi.mock('@/lib/redis', () => ({ redis: { get: vi.fn(async () => null), set: vi.fn(async () => true) } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/services/memberIdentityService', () => ({ memberIdentitiesByIdentityOf: mockMemberIdentities }))
// Les communautés masquées (159) viennent du catalogue, qui a ses propres tests (et son Redis).
const mockHidden = vi.fn()
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: { hidden: mockHidden } }))

const route = await import('@/app/api/graph/v3/map/account/route')

const SESSION = { user: { id: '11111111-1111-4111-8111-111111111111' } }
const IDENTITY = '22222222-2222-4222-8222-222222222222'
const VERSION_ROW = { id: 7, calculated_at: new Date('2026-07-22T00:00:00Z') }
const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as any
async function call(params: Record<string, string>, session: any = SESSION) {
  // next/server est simulé (setup.ts) : NextResponse.json rend { data, status?, headers? }.
  const res = await (route.GET as any)(request(params), {}, session)
  return { status: (res.status ?? 200) as number, body: res.data, cache: (res.headers?.['Cache-Control'] ?? null) as string | null }
}

let rows: any[] = []
beforeEach(() => {
  vi.clearAllMocks()
  mockMemberIdentities.mockResolvedValue(new Map())
  mockHidden.mockResolvedValue(new Set<number>())
  rows = []
  mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows }))
})

const lastSql = () => String(mockClientQuery.mock.calls.at(-1)?.[0])

describe('GET /api/graph/v3/map/account', () => {
  it('401 sans session, sans lire la base', async () => {
    expect((await call({ v: '7', key: `i:${IDENTITY}` }, { user: null })).status).toBe(401)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : clé mal formée ou absente, version absente ou illisible, paramètre en trop — sans lire la base', async () => {
    const cases: Record<string, string>[] = [
      { v: '7' },
      { v: '7', key: 'b:did:plc:x' },
      { v: '7', key: 'i:pas-un-uuid' },
      { v: '7', key: 'x:99999999999999999999' },
      { v: '7', key: '1.2' },
      { key: `i:${IDENTITY}` },
      { v: '0', key: `i:${IDENTITY}` },
      { v: 'abc', key: `i:${IDENTITY}` },
      { v: '7', key: `i:${IDENTITY}`, x: '1' },
    ]
    for (const params of cases) {
      const res = await call(params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('une personne visible sur le graphe : sa position, par network.map_account (118), en 10 s au plus, private no-store', async () => {
    rows = [{ ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: ' Prof. Martin ', x: 0.1234567891, y: '0.5', community: 3 }]
    const res = await call({ v: '7', key: `i:${IDENTITY}` })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      version: { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' },
      account: { key: `i:${IDENTITY}`, name: 'Prof. Martin', x: 0.123457, y: 0.5, community: 3 },
    })
    expect(res.cache).toBe('private, no-store')
    expect(mockClientQuery).toHaveBeenCalledWith(expect.stringContaining('statement_timeout = 10000'))
    expect(lastSql()).toContain('network.map_account($1::text)')
    expect(lastSql()).toContain('graph.versions WHERE is_current')
    expect(mockClientQuery.mock.calls.at(-1)?.[1]).toEqual([`i:${IDENTITY}`])
  })

  it('le nom d’un membre est celui de son identité, comme sur la carte (sauf « séparément »)', async () => {
    rows = [{ ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: '@martin', x: 0.4, y: 0.6, community: 3 }]
    mockMemberIdentities.mockResolvedValueOnce(new Map([[IDENTITY, { identityId: IDENTITY, separate: false, name: 'Martin Dupont' }]]))
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).body.account.name).toBe('Martin Dupont')
    mockMemberIdentities.mockResolvedValueOnce(new Map([[IDENTITY, { identityId: IDENTITY, separate: true, name: 'Martin Dupont' }]]))
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).body.account.name).toBe('@martin')
  })

  it('une personne morale sans identité (clé x:, 19 chiffres compris) : sa position', async () => {
    const key = 'x:1234567890123456789'
    rows = [{ ...VERSION_ROW, person_key: key, name: 'Le Monde', x: 0.41, y: 0.61, community: 0 }]
    const res = await call({ v: '7', key })
    expect(res.status).toBe(200)
    expect(res.body.account).toEqual({ key, name: 'Le Monde', x: 0.41, y: 0.61, community: 0 })
  })

  it('404 identique : aucune ligne (consentement feed seul, « Lié » non visible, sans position, inconnu)', async () => {
    rows = [{ ...VERSION_ROW, person_key: null, name: null, x: null, y: null, community: null }]
    const res = await call({ v: '7', key: `i:${IDENTITY}` })
    expect(res.status).toBe(404)
    expect(res.body.code).toBe('ERR_GRAPH_NODE_NOT_FOUND')
    expect(res.cache).toBe('private, no-store')
    // Ni position ni nom dans la réponse.
    expect(JSON.stringify(res.body)).not.toMatch(/"x"|"y"|"name"|"community"/)
  })

  it('404 identique : une ligne illisible ou d’une autre clé', async () => {
    const bad = [
      { ...VERSION_ROW, person_key: 'x:42', name: 'Autre', x: 0.1, y: 0.1, community: 1 },
      { ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: '  ', x: 0.1, y: 0.1, community: 1 },
      { ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: 'Martin', x: null, y: 0.1, community: 1 },
      { ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: 'Martin', x: 0.1, y: 0.1, community: null },
    ]
    for (const row of bad) {
      rows = [row]
      expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(404)
    }
  })

  it('404 identique : aucune version en cours, ou 118 pas appliquée (42883, un avertissement)', async () => {
    rows = []
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(404)
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('function network.map_account(text) does not exist'), { code: '42883' })
    })
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(404)
    expect(mockLogWarning).toHaveBeenCalledTimes(1)
  })

  it('au-delà du plafond (57014) : 503 ; une autre panne : 500', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
    })
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(503)
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw new Error('boom')
    })
    const res = await call({ v: '7', key: `i:${IDENTITY}` })
    expect(res.status).toBe(500)
    expect(res.body.code).toBe('ERR_SRV_INTERNAL')
  })

  it('la réponse porte la version EN COURS, quelle que soit celle demandée (la page compare)', async () => {
    rows = [{ ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: 'Martin', x: 0.4, y: 0.6, community: 3 }]
    expect((await call({ v: '6', key: `i:${IDENTITY}` })).body.version.id).toBe(7)
  })

  it('159 (05/12) : un compte d’une communauté masquée n’a plus de place — le même 404', async () => {
    mockHidden.mockResolvedValue(new Set([3]))
    rows = [{ ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: 'Martin', x: 0.4, y: 0.6, community: 3 }]
    const res = await call({ v: '7', key: `i:${IDENTITY}` })
    expect(res.status).toBe(404)
    expect(res.body.code).toBe('ERR_GRAPH_NODE_NOT_FOUND')
    expect(JSON.stringify(res.body)).not.toContain('Martin')
    // catalogue illisible : rien n'est masqué
    mockHidden.mockRejectedValue(new Error('redis down'))
    expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(200)
  })

  it('jamais dans Redis (consentement relu à chaque appel)', async () => {
    const { redis } = await import('@/lib/redis')
    rows = [{ ...VERSION_ROW, person_key: `i:${IDENTITY}`, name: 'Martin', x: 0.4, y: 0.6, community: 3 }]
    await call({ v: '7', key: `i:${IDENTITY}` })
    await call({ v: '7', key: `i:${IDENTITY}` })
    expect(redis.get).not.toHaveBeenCalled()
    expect(redis.set).not.toHaveBeenCalled()
    expect(mockClientQuery.mock.calls.filter(([text]) => String(text).includes('map_account'))).toHaveLength(2)
  })

  describe('mine=1 (desktop, la carte de profil du panneau ; 09/11)', () => {
    const NO_ROW = [{ ...VERSION_ROW, person_key: null, name: null, x: null, y: null, community: null }]
    const MINE = { version: { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' }, account: { key: `i:${IDENTITY}`, name: '', x: 0.2, y: 0.3, community: 4 } }

    it('118 dit non : l’exception du 06/11 (mes abonnés et abonnements, 121 / 126 / 127), pour la personne connectée', async () => {
      const { graphMapService } = await import('@/lib/services/graphMapService')
      const spy = vi.spyOn(graphMapService, 'accountForViewer').mockResolvedValue(MINE as any)
      rows = NO_ROW
      const res = await call({ v: '7', key: `i:${IDENTITY}`, mine: '1' })
      expect(res.status).toBe(200)
      expect(res.body.account).toMatchObject({ key: `i:${IDENTITY}`, x: 0.2, y: 0.3, community: 4 })
      expect(res.cache).toBe('private, no-store')
      expect(spy).toHaveBeenCalledWith(SESSION.user.id, `i:${IDENTITY}`)
      spy.mockRestore()
    })

    it('sans mine=1 (« Voir sur la carte → », `?account=`) : 404 comme avant, l’exception n’est pas lue', async () => {
      const { graphMapService } = await import('@/lib/services/graphMapService')
      const spy = vi.spyOn(graphMapService, 'accountForViewer')
      rows = NO_ROW
      expect((await call({ v: '7', key: `i:${IDENTITY}` })).status).toBe(404)
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    })

    it('l’exception illisible : 404 identique, un avertissement ; mine=autre chose : 400', async () => {
      const { graphMapService } = await import('@/lib/services/graphMapService')
      const spy = vi.spyOn(graphMapService, 'accountForViewer').mockRejectedValue(new Error('timeout'))
      rows = NO_ROW
      const res = await call({ v: '7', key: `i:${IDENTITY}`, mine: '1' })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe('ERR_GRAPH_NODE_NOT_FOUND')
      expect(mockLogWarning).toHaveBeenCalled()
      spy.mockRestore()
      expect((await call({ v: '7', key: `i:${IDENTITY}`, mine: 'true' })).status).toBe(400)
    })
  })

  it('une limite de débit explicite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/account']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
  })
})
