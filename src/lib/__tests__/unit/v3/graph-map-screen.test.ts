import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Carte v3, C3 — le « @ » : GET /api/graph/v3/map/screen (les comptes suivables de l'écran) et le
 * corps `mapAccounts` de POST /api/follow-jobs. Base, Redis et logger mockés : aucune base n'est
 * touchée (la preuve sur vraie base : schema_db/explain/carte_C3_screen.explain.sql).
 */

const mockClientQuery = vi.fn()
const mockQueryJobs = vi.fn()
vi.mock('@/lib/database', () => ({
  queryGraph: vi.fn(),
  queryJobs: mockQueryJobs,
  transactionGraph: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
}))
const counters = new Map<string, number>()
vi.mock('@/lib/redis', () => ({
  redis: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => true),
    incr: vi.fn(async (key: string) => {
      const next = (counters.get(key) ?? 0) + 1
      counters.set(key, next)
      return next
    }),
    expire: vi.fn(async () => true),
  },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
vi.mock('@/lib/validation/middleware', () => ({
  withPublicValidation: (_schema: unknown, handler: unknown) => handler,
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))

const screen = await import('@/app/api/graph/v3/map/screen/route')
const { MAP_SCREEN_DAILY_QUOTA, MAP_SCREEN_MAX, MAP_SCREEN_RANDOM, MAP_SCREEN_TOP } = await import('@/lib/types/graphMap')
const { API_ERROR_CODES } = await import('@/lib/api-errors')
const { ERROR_RECOVERY } = await import('@/lib/api-errors-recovery')
const { FOLLOW_JOB_TRIGGERS } = await import('@/lib/types/followJob')
const { resetSearchQuotaFallback } = await import('@/lib/services/searchQuota')
const follow = await import('@/app/api/follow-jobs/route')

type Reply = { data: any; status?: number; headers?: Record<string, string> }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const SESSION = { user: { id: '11111111-1111-1111-1111-111111111111' } }
const call = async (query: string, session: any = SESSION) => (await (screen.GET as any)(request(query), {}, session)) as Reply
const WINDOW = 'v=3&x0=0.400000&x1=0.530000&y0=0.250000&y1=0.320000'

const VERSION_ROW = { id: 3, calculated_at: new Date('2025-11-02T23:00:00Z') }
const ID_A = '22222222-2222-2222-2222-222222222222'
const ID_B = '33333333-3333-3333-3333-333333333333'
const SCREEN_ROWS = [
  { ...VERSION_ROW, identity_id: ID_A, name: ' CNRS ', handle: 'cnrs.fr', handle_network: 'bluesky', avatar_url: 'https://cdn/a.jpg',
    community: 3, x: 0.4123456789, y: 0.3, picked: 'top', followable_total: '340' },
  { ...VERSION_ROW, identity_id: ID_B, name: null, handle: 'marie@piaille.fr', handle_network: 'mastodon', avatar_url: '',
    community: null, x: 0.45, y: 0.26, picked: 'random', followable_total: 340, person_key: `i:${ID_B}`, level: 'graph' },
  // 181 : une personne morale sans identité — clé x:, identityId null, niveau legal.
  { ...VERSION_ROW, identity_id: null, person_key: 'x:1234567', level: 'legal', name: 'Radio France', handle: 'radiofrance.fr',
    handle_network: 'bluesky', avatar_url: null, community: 2, x: 0.5, y: 0.3, picked: 'top', followable_total: 340 },
  // Illisibles : sautées (une clé x: qui n'est pas un id X, une ligne sans identité ni clé).
  { ...VERSION_ROW, identity_id: null, person_key: 'x:abc', level: 'legal', name: 'W', handle: 'w', handle_network: 'bluesky', avatar_url: null, community: 1, x: 0.4, y: 0.3, picked: 'top', followable_total: 340 },
  { ...VERSION_ROW, identity_id: null, person_key: null, level: 'legal', name: 'V', handle: 'v', handle_network: 'bluesky', avatar_url: null, community: 1, x: 0.4, y: 0.3, picked: 'top', followable_total: 340 },
  { ...VERSION_ROW, identity_id: 'pas-un-uuid', name: 'X', handle: 'x', handle_network: 'bluesky', avatar_url: null, community: 1, x: 0.4, y: 0.3, picked: 'top', followable_total: 340 },
  { ...VERSION_ROW, identity_id: ID_A.replace('2', '4'), name: 'Y', handle: 'y', handle_network: 'twitter', avatar_url: null, community: 1, x: 0.4, y: 0.3, picked: 'top', followable_total: 340 },
  { ...VERSION_ROW, identity_id: ID_A.replace('2', '5'), name: 'Z', handle: '', handle_network: 'bluesky', avatar_url: null, community: 1, x: 0.4, y: 0.3, picked: 'top', followable_total: 340 },
]

let rows: any[] = SCREEN_ROWS
beforeEach(() => {
  counters.clear()
  resetSearchQuotaFallback()
  mockClientQuery.mockReset()
  mockQueryJobs.mockReset()
  rows = SCREEN_ROWS
  mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows }))
})

describe('GET /api/graph/v3/map/screen', () => {
  it('la fenêtre et les deux parts (50 + 50) vont à map_screen_accounts (075), 10 s, version dans la même requête', async () => {
    const reply = await call(WINDOW)
    expect(reply.status ?? 200).toBe(200)
    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 10000')
    const [sql, params] = mockClientQuery.mock.calls.at(-1) as [string, unknown[]]
    expect(sql).toContain('network.map_screen_accounts($1::uuid')
    // 181 : la clé de la carte et le niveau.
    expect(sql).toContain('s.person_key, s.level')
    expect(sql).toContain('graph.versions WHERE is_current')
    expect(params).toEqual([SESSION.user.id, 0.4, 0.53, 0.25, 0.32, MAP_SCREEN_TOP, MAP_SCREEN_RANDOM])
    expect(MAP_SCREEN_TOP + MAP_SCREEN_RANDOM).toBe(100)
  })

  it('la réponse : des lignes de la recherche avec leur position, illisibles sautées, `total` avant la coupe, no-store', async () => {
    const reply = await call(WINDOW)
    expect(reply.headers?.['Cache-Control']).toBe('private, no-store')
    expect(reply.data.version).toEqual({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' })
    expect(reply.data.total).toBe(340)
    expect(reply.data.accounts).toEqual([
      // Une base sans `level` (lignes de 075) : une identité est `graph`.
      { key: `i:${ID_A}`, identityId: ID_A, level: 'graph', name: 'CNRS', handle: 'cnrs.fr', handleNetwork: 'bluesky', avatarUrl: 'https://cdn/a.jpg',
        community: 3, x: 0.412346, y: 0.3, picked: 'top' },
      // Sans nom : le pseudo ; avatar vide : null ; communauté absente : null.
      { key: `i:${ID_B}`, identityId: ID_B, level: 'graph', name: 'marie@piaille.fr', handle: 'marie@piaille.fr', handleNetwork: 'mastodon', avatarUrl: null,
        community: null, x: 0.45, y: 0.26, picked: 'random' },
      // Une personne morale sans identité (181) : montrée, sans identité à suivre.
      { key: 'x:1234567', identityId: null, level: 'legal', name: 'Radio France', handle: 'radiofrance.fr', handleNetwork: 'bluesky', avatarUrl: null,
        community: 2, x: 0.5, y: 0.3, picked: 'top' },
    ])
    expect(JSON.stringify(reply.data)).not.toMatch(/twitter|label/)
  })

  it('plus de 100 lignes reçues : coupé à 100', async () => {
    rows = Array.from({ length: 130 }, (_, i) => ({
      ...SCREEN_ROWS[0],
      identity_id: `${String(i).padStart(8, '0')}-2222-2222-2222-222222222222`,
    }))
    const reply = await call(WINDOW)
    expect(reply.data.accounts).toHaveLength(MAP_SCREEN_MAX)
  })

  it('personne dans la fenêtre : une liste vide, total 0 ; aucune version : 503', async () => {
    rows = [{ ...VERSION_ROW, identity_id: null, followable_total: null }]
    const empty = await call(WINDOW)
    expect(empty.data).toMatchObject({ accounts: [], total: 0 })
    rows = []
    const none = await call(WINDOW)
    expect(none.status).toBe(503)
    expect(none.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('401 sans session ; 400 : fenêtre vide, inversée, hors bornes, exposant, paramètre manquant ou inconnu — sans entamer le quota', async () => {
    expect((await call(WINDOW, null)).status).toBe(401)
    for (const query of [
      'v=3&x0=0.5&x1=0.5&y0=0.2&y1=0.3',
      'v=3&x0=0.6&x1=0.5&y0=0.2&y1=0.3',
      'v=3&x0=-0.6&x1=0.5&y0=0.2&y1=0.3',
      'v=3&x0=0.1&x1=1.6&y0=0.2&y1=0.3',
      'v=3&x0=1e-2&x1=0.5&y0=0.2&y1=0.3',
      'v=3&x0=0.1&x1=0.5&y0=0.2',
      'x0=0.1&x1=0.5&y0=0.2&y1=0.3',
      `${WINDOW}&limit=1000`,
    ]) {
      const reply = await call(query)
      expect(reply.status, query).toBe(400)
      expect(reply.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(counters.size).toBe(0)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it(`quota : ${MAP_SCREEN_DAILY_QUOTA} appuis par jour ; le suivant : 429 ERR_MAP_SCREEN_QUOTA avec retryAfter, sans lire la base`, async () => {
    for (let i = 0; i < MAP_SCREEN_DAILY_QUOTA; i += 1) expect((await call(WINDOW)).status ?? 200).toBe(200)
    const reads = mockClientQuery.mock.calls.length
    const refused = await call(WINDOW)
    expect(refused.status).toBe(429)
    expect(refused.data.code).toBe('ERR_MAP_SCREEN_QUOTA')
    expect(refused.data.retryAfter).toBeGreaterThan(0)
    expect(mockClientQuery.mock.calls.length).toBe(reads)
    expect([...counters.keys()][0]).toMatch(/^map:screen_quota:11111111-1111-1111-1111-111111111111:\d{8}$/)
    expect(MAP_SCREEN_DAILY_QUOTA).toBe(30)
  })

  it('le code du quota est déclaré, famille `back` (il ne se lève qu’à minuit UTC)', () => {
    expect(API_ERROR_CODES).toContain('ERR_MAP_SCREEN_QUOTA')
    expect(ERROR_RECOVERY.ERR_MAP_SCREEN_QUOTA).toBe('back')
  })
})

describe('POST /api/follow-jobs, corps `mapAccounts`', () => {
  const post = async (body: unknown) => (await (follow.POST as any)({}, body, SESSION)) as Reply

  beforeEach(() => {
    process.env.FOLLOW_JOBS_ENABLED = 'true'
  })

  it('jobs.enqueue_map_follow (075) reçoit la liste dédoublonnée ; rien à suivre → { job: null }', async () => {
    mockQueryJobs.mockResolvedValue({ rows: [] })
    const reply = await post({ mapAccounts: [ID_A, ID_B, ID_A] })
    expect(reply.data).toEqual({ job: null })
    const [sql, params] = mockQueryJobs.mock.calls[0] as [string, unknown[]]
    expect(sql).toContain('jobs.enqueue_map_follow($1::uuid, $2::uuid[], $3::text[])')
    expect(params).toEqual([SESSION.user.id, [ID_A, ID_B], null])
  })

  it('400 : liste vide, plus de 100, pas des uuid, champ en trop — sans appeler la base', async () => {
    const many = Array.from({ length: MAP_SCREEN_MAX + 1 }, (_, i) => `${String(i).padStart(8, '0')}-2222-2222-2222-222222222222`)
    for (const body of [{ mapAccounts: [] }, { mapAccounts: many }, { mapAccounts: ['x:12345'] }, { mapAccounts: [ID_A], all: true }]) {
      const reply = await post(body)
      expect(reply.status).toBe(400)
      expect(reply.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockQueryJobs).not.toHaveBeenCalled()
  })

  it('le déclencheur `map` est connu de la vue du job', () => {
    expect(FOLLOW_JOB_TRIGGERS).toContain('map')
  })
})
