import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/graph/v3/map/relations/rows — les premières lignes de la modale « Vos relations dans <nom> »
 * de la carte de Relations (128, 129, 10/11 : une relation seule non consentante reste un point anonyme,
 * son nom n'est nulle part sur la carte). Route, service (myNetworkService) et repository réels ;
 * middleware, base, catalogue, version, sous-communautés et logger mockés (`TEST_SKIP_DB=1`).
 * QUI a une ligne se décide dans la fonction SQL (network.map_relation_bubble_rows) : ses preuves sur
 * la vraie base sont en fin de migration 129 et dans schema_db/explain/relations_modal_par_onglet.explain.sql.
 */

const mockClientQuery = vi.fn()
const mockLogWarning = vi.fn()
const mockCatalog = vi.fn()
const mockVersion = vi.fn()
const mockClusters = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryNetwork: vi.fn(async () => ({ rows: [] })),
  queryPublic: vi.fn(async () => ({ rows: [] })),
  transactionNetwork: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/services/communityCatalogService', () => ({ communityCatalogService: {
  current: mockCatalog,
  // 159 : les numéros masqués, lus dans le catalogue simulé.
  hidden: async () => new Set<number>(((await mockCatalog()) as { hidden?: number[] } | null)?.hidden ?? []),
} }))
vi.mock('@/lib/services/graphMapService', () => ({ graphMapService: { currentVersion: mockVersion, clusters: mockClusters } }))
// Les compléments d'une ligne (relations en commun, LinkedIn, YouTube, identité de membre) : jamais
// bloquants, vides ici.
vi.mock('@/lib/services/memberLinkedinService', () => ({ linkedinAccountsOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/memberYoutubeService', () => ({ memberYoutubeAccountsOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/memberIdentityService', () => ({ memberIdentitiesByIdentityOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/publicAccountChannelsService', () => ({ youtubeChannelsOf: vi.fn(async () => new Map()) }))

const route = await import('@/app/api/graph/v3/map/relations/rows/route')

const SESSION = { user: { id: '11111111-1111-4111-8111-111111111111' } }
const VERSION = { id: 7, calculatedAt: '2026-07-22T00:00:00.000Z' }
const CATALOG = { version: 7, communities: [0, 1, 17].map(id => ({ id, name: { fr: `C${id}`, en: `C${id}` }, hue: id })) }
const CLUSTERS = {
  version: VERSION,
  estimated: 0,
  clusters: [
    { key: '17.2', community: 17, size: 120, noise: 0, cx: 0.4, cy: 0.4, r: 0.01 },
    { key: '1.0', community: 1, size: 500, noise: 0, cx: 0.2, cy: 0.2, r: 0.02 },
  ],
}

/** Une ligne de map_relation_modal_rows (la forme de network.my_network_row). */
function sqlRow(overrides: Record<string, unknown> = {}) {
  return {
    person_key: 'i:22222222-2222-4222-8222-222222222222',
    segment: 'x',
    seg_key: '42',
    sort_at: null,
    identity_id: '22222222-2222-4222-8222-222222222222',
    node_id: '42',
    name: 'Alice',
    avatar_url: null,
    community: 17,
    relation: 'mutual',
    accounts: [{ network: 'bluesky', accountId: 'did:plc:alice', handle: 'alice.bsky.social', instance: null, followedViaGps: false }],
    follow: null,
    ...overrides,
  }
}

const request = (params: Record<string, string>) => ({ nextUrl: { searchParams: new URLSearchParams(params) } }) as any
async function call(params: Record<string, string>, session: any = SESSION) {
  // next/server est simulé (setup.ts) : NextResponse.json rend { data, status?, headers? }.
  const res = await (route.GET as any)(request(params), {}, session)
  return { status: (res.status ?? 200) as number, body: res.data, cache: (res.headers?.['Cache-Control'] ?? null) as string | null }
}

let sqlRows: any[] = []
const modalCalls = () => mockClientQuery.mock.calls.filter(([text]) => String(text).includes('map_relation_bubble_rows'))

beforeEach(() => {
  vi.clearAllMocks()
  sqlRows = []
  mockClientQuery.mockImplementation(async (text: string) => (String(text).startsWith('SET LOCAL') ? { rows: [] } : { rows: sqlRows }))
  mockCatalog.mockResolvedValue(CATALOG)
  mockVersion.mockResolvedValue(VERSION)
  mockClusters.mockResolvedValue(CLUSTERS)
})

describe('GET /api/graph/v3/map/relations/rows (la modale d’une bulle, 128)', () => {
  it('401 sans session, sans rien lire', async () => {
    expect((await call({ v: '7', community: '17' }, { user: null })).status).toBe(401)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : paramètres absents, illisibles ou en trop, sans rien lire', async () => {
    for (const params of [
      {}, { v: '7' }, { community: '17' }, { v: '0', community: '17' }, { v: '7', community: '1e1' },
      { v: '7', community: '17', sub: 'x' }, { v: '7', community: '17', tab: 'all' }, { v: '7', community: '17', limit: '50' },
    ] as Record<string, string>[]) {
      const res = await call(params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : une communauté hors du catalogue, une sous-communauté d’une autre communauté ou hors de la version', async () => {
    for (const params of [
      { v: '7', community: '5' },
      { v: '7', community: '17', sub: '1.0' },
      { v: '7', community: '17', sub: '17.9' },
    ] as Record<string, string>[]) {
      const res = await call(params)
      expect(res.status, JSON.stringify(params)).toBe(400)
      expect(res.body.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(modalCalls()).toHaveLength(0)
  })

  it('les lignes de la fonction de la carte (128), jamais la liste Vous suit ; 4 au plus ; plafonnée ; private no-store', async () => {
    sqlRows = [sqlRow()]
    const res = await call({ v: '7', community: '17' })
    expect(res.status).toBe(200)
    expect(res.cache).toBe('private, no-store')
    expect(res.body.version).toEqual(VERSION)
    expect(res.body.community).toBe(17)
    expect(res.body.sub).toBeNull()
    expect(res.body.items).toHaveLength(1)
    expect(res.body.items[0]).toMatchObject({ id: 'i:22222222-2222-4222-8222-222222222222', name: 'Alice', relation: 'mutual', community: 17 })
    // Le filtre « consentant ou mutuel » est dans la fonction SQL : la route ne lit rien d'autre.
    const [text, values] = modalCalls()[0]
    expect(String(text)).toContain('network.map_relation_bubble_rows($1::uuid, $2::text, $3::integer, $4::text, $5::integer)')
    expect(String(text)).not.toMatch(/my_network_page|my_network_followers_sub_page/)
    // Sans `tab` : Vous suit.
    expect(values).toEqual([SESSION.user.id, 'followers', 17, null, 4])
    expect(res.body.tab).toBe('followers')
    expect(mockClientQuery.mock.calls.some(([t]) => String(t).startsWith('SET LOCAL statement_timeout'))).toBe(true)
  })

  it('une sous-communauté part avec sa communauté', async () => {
    const res = await call({ v: '7', community: '17', sub: '17.2' })
    expect(res.status).toBe(200)
    expect(res.body.sub).toBe('17.2')
    expect(res.body.items).toEqual([])
    expect(modalCalls()[0][1]).toEqual([SESSION.user.id, 'followers', 17, '17.2', 4])
  })

  it('l’onglet ouvert (10/11 : la modale suit l’onglet) : Suivi, Lien mutuel, À suivre ; un onglet inconnu → 400', async () => {
    for (const tab of ['following', 'mutual', 'to_follow']) {
      mockClientQuery.mockClear()
      const res = await call({ v: '7', community: '1', tab })
      expect(res.status, tab).toBe(200)
      expect(res.body.tab).toBe(tab)
      expect(modalCalls()[0][1]).toEqual([SESSION.user.id, tab, 1, null, 4])
    }
    const bad = await call({ v: '7', community: '1', tab: 'recent' })
    expect(bad.status).toBe(400)
  })

  it('503 : plafond dépassé, 128 absente (avertissement), version sans sous-communautés ; aucune version', async () => {
    for (const code of ['57014', '42883', '42703']) {
      mockClientQuery.mockImplementation(async (text: string) => {
        if (String(text).startsWith('SET LOCAL')) return { rows: [] }
        throw Object.assign(new Error('boom'), { code })
      })
      const res = await call({ v: '7', community: '17' })
      expect(res.status, code).toBe(503)
      expect(res.body.code).toBe('ERR_SRV_UNAVAILABLE')
    }
    expect(mockLogWarning).toHaveBeenCalledWith('Service', 'myNetworkService.getMapModalRows', expect.stringContaining('129'), SESSION.user.id)
    mockClientQuery.mockImplementation(async () => ({ rows: [] }))
    mockVersion.mockResolvedValue(null)
    expect((await call({ v: '7', community: '17' })).status).toBe(503)
  })

  it('a sa limite de débit (60 / 5 min par personne), comme les points de la modale', () => {
    expect(RATE_LIMIT_CONFIGS['/api/graph/v3/map/relations/rows']).toMatchObject({ maxRequests: 60, windowMs: 300_000, identifier: 'userId' })
  })
})
