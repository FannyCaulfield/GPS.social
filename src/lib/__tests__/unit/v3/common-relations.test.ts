import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La liste des relations en commun (16/11/2026) : GET /api/my_network/common, son curseur, sa
 * preuve, et les règles de l'écran (la case « Communs » qui ouvre la liste, la pile de la carte).
 * Base, Redis, logger et enrichissements mockés : la garde elle-même est en base
 * (network.common_relations_list, 143) — ici, ce que la route fait de sa réponse.
 */

const mockClientQuery = vi.fn()
vi.mock('@/lib/database', () => ({
  queryNetwork: vi.fn(),
  queryGraph: vi.fn(),
  transactionNetwork: async (run: (client: { query: typeof mockClientQuery }) => unknown) => run({ query: mockClientQuery }),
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
  withValidation: (_schema: unknown, handler: unknown) => handler,
}))
vi.mock('@/lib/services/memberLinkedinService', () => ({ linkedinAccountsOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/memberYoutubeService', () => ({ memberYoutubeAccountsOf: vi.fn(async () => new Map()) }))
vi.mock('@/lib/services/memberIdentityService', () => ({ memberIdentitiesByIdentityOf: vi.fn(async () => new Map()) }))

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'secret-de-test'
})

const route = await import('@/app/api/my_network/common/route')
const { encodeCommonRelationsCursor, decodeCommonRelationsCursor, COMMON_RELATIONS_CURSOR_PATTERN } = await import('@/lib/v3/commonRelationsCursor')
const { signCommonRelationsProof, verifyCommonRelationsProof } = await import('@/lib/services/commonRelationsProof')
const { COMMON_RELATIONS_PAGE_SIZE } = await import('@/lib/types/commonRelations')
const { SEARCH_PROFILE_DAILY_QUOTA } = await import('@/lib/types/search')
const { API_ERROR_CODES } = await import('@/lib/api-errors')
const { ERROR_RECOVERY } = await import('@/lib/api-errors-recovery')
const { resetSearchQuotaFallback } = await import('@/lib/services/searchQuota')
const rules = await import('@/lib/v3/commonRelations')

type Reply = { data: any; status?: number; headers?: Record<string, string> }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const ME = '11111111-1111-1111-1111-111111111111'
const SESSION = { user: { id: ME } }
const PERSON = '22222222-2222-2222-2222-222222222222'
const call = async (query: string, session: any = SESSION) => (await (route.GET as any)(request(query), {}, session)) as Reply

const header = (shown: number, hidden: number) => ({ person_key: null, shown_total: shown, hidden_total: hidden })
const row = (n: number) => {
  const id = `${String(n).padStart(8, '0')}-3333-3333-3333-333333333333`
  return {
    person_key: `i:${id}`, identity_id: id, name: `Personne ${n}`, avatar_url: null, community: 3, relation: 'following',
    accounts: [{ network: 'bluesky', accountId: 'did:plc:x', handle: `p${n}.bsky.social`, instance: null, followedViaGps: false }],
    follow: { identityId: id, nodeId: null, targets: [] }, handle: `p${n}.bsky.social`, handle_network: 'bluesky', level: 'graph',
    common_relations: 4, sort_key: `${100 - n}:${id}`, handle_avatar_url: null, shown_total: null, hidden_total: null,
  }
}

let rows: any[] = []
beforeEach(() => {
  counters.clear()
  resetSearchQuotaFallback()
  mockClientQuery.mockReset()
  rows = [header(2, 5), row(1), row(2)]
  mockClientQuery.mockImplementation(async (text: string) => (text.startsWith('SET LOCAL') ? { rows: [] } : { rows }))
})

describe('GET /api/my_network/common', () => {
  it('« moi » vient de la session ; 51 lignes demandées à network.common_relations_list (143), 5 s, sans preuve : p_served faux', async () => {
    const reply = await call(`identity=${PERSON}`)
    expect(reply.status ?? 200).toBe(200)
    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 5000')
    const [sql, params] = mockClientQuery.mock.calls.at(-1) as [string, unknown[]]
    expect(sql).toContain('network.common_relations_list($1::uuid, $2::uuid, $3::text, $4::integer, $5::boolean)')
    expect(params).toEqual([ME, PERSON, null, COMMON_RELATIONS_PAGE_SIZE + 1, false])
    expect(reply.headers?.['Cache-Control']).toBe('private, no-store')
  })

  it('la réponse : des cartes complètes, les deux comptes de l’en-tête, pas de suite', async () => {
    const reply = await call(`identity=${PERSON}`)
    expect(reply.data).toMatchObject({ shownTotal: 2, hiddenTotal: 5, nextCursor: null })
    expect(reply.data.items).toHaveLength(2)
    expect(reply.data.items[0]).toMatchObject({
      id: row(1).person_key, identityId: row(1).identity_id, name: 'Personne 1', relation: 'following',
      commonRelations: 4, handle: 'p1.bsky.social', level: 'graph', becameFollowableAt: null,
    })
  })

  it('la garde : aucune ligne (ni en-tête) — identité non montrable, pas une relation, suivis inconnus — 404, la même réponse', async () => {
    rows = []
    const reply = await call(`identity=${PERSON}`)
    expect(reply.status).toBe(404)
    expect(reply.data.code).toBe('ERR_PROFILE_COMMON_NOT_FOUND')
    // 143 absente : la même réponse.
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('function network.common_relations_list does not exist'), { code: '42883' })
    })
    const missing = await call(`identity=${PERSON}`)
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('ERR_PROFILE_COMMON_NOT_FOUND')
  })

  it('le code est déclaré (famille back) ; ni montrable ni relation : rien d’autre que le 404 ne sort', async () => {
    expect(API_ERROR_CODES).toContain('ERR_PROFILE_COMMON_NOT_FOUND')
    expect(ERROR_RECOVERY.ERR_PROFILE_COMMON_NOT_FOUND).toBe('back')
    rows = []
    const reply = await call(`identity=${PERSON}`)
    expect(Object.keys(reply.data).sort()).toEqual(['code', 'error'])
  })

  it('une page pleine : 50 lignes, le curseur porte la clé de tri de la 50e ; la suite le repasse à la base', async () => {
    rows = [header(60, 0), ...Array.from({ length: 51 }, (_, i) => row(i + 1))]
    const first = await call(`identity=${PERSON}`)
    expect(first.data.items).toHaveLength(COMMON_RELATIONS_PAGE_SIZE)
    expect(first.data.nextCursor).toMatch(COMMON_RELATIONS_CURSOR_PATTERN)
    expect(decodeCommonRelationsCursor(first.data.nextCursor)).toBe(row(50).sort_key)

    rows = [header(60, 0), ...Array.from({ length: 10 }, (_, i) => row(i + 51))]
    const next = await call(`identity=${PERSON}&cursor=${first.data.nextCursor}`)
    expect(next.status ?? 200).toBe(200)
    expect((mockClientQuery.mock.calls.at(-1) as [string, unknown[]])[1][2]).toBe(row(50).sort_key)
    expect(next.data.nextCursor).toBeNull()
  })

  it('quota : chaque PREMIÈRE page compte dans celui des cartes (100), la suite non ; au-delà 429 sans lire la base', async () => {
    const cursor = encodeCommonRelationsCursor(row(1).sort_key)
    for (let i = 0; i < SEARCH_PROFILE_DAILY_QUOTA; i++) expect((await call(`identity=${PERSON}`)).status ?? 200).toBe(200)
    // La suite au défilement passe toujours.
    expect((await call(`identity=${PERSON}&cursor=${cursor}`)).status ?? 200).toBe(200)
    mockClientQuery.mockClear()
    const refused = await call(`identity=${PERSON}`)
    expect(refused.status).toBe(429)
    expect(refused.data.code).toBe('ERR_SEARCH_PROFILE_QUOTA')
    expect(refused.data.retryAfter).toBeGreaterThan(0)
    expect(mockClientQuery).not.toHaveBeenCalled()
    // Le même compteur que GET /api/search/profile.
    expect([...counters.keys()][0]).toMatch(/^search:profile_quota:/)
  })

  it('401 sans session ; 400 : identité absente ou mal formée, curseur illisible ou forgé, preuve mal formée, paramètre inconnu — sans quota', async () => {
    expect((await call(`identity=${PERSON}`, null)).status).toBe(401)
    for (const query of [
      '',
      'identity=abc',
      'identity=ABCDEF12-2222-2222-2222-222222222222',
      `identity=${PERSON}&cursor=pas=un=curseur`,
      `identity=${PERSON}&cursor=${Buffer.from(JSON.stringify({ v: 1, k: 'x:1' })).toString('base64url')}`,
      `identity=${PERSON}&cursor=${Buffer.from(JSON.stringify({ v: 2, k: row(1).sort_key })).toString('base64url')}`,
      `identity=${PERSON}&proof=1.abc`,
      `identity=${PERSON}&user=${ME}`,
    ]) {
      const reply = await call(query)
      expect(reply.status, query).toBe(400)
      expect(reply.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(counters.size).toBe(0)
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('22023 → 400, 57014 → 503', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('bad'), { code: '22023' })
    })
    expect((await call(`identity=${PERSON}`)).status).toBe(400)
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.startsWith('SET LOCAL')) return { rows: [] }
      throw Object.assign(new Error('canceled'), { code: '57014' })
    })
    const slow = await call(`identity=${PERSON}`)
    expect(slow.status).toBe(503)
    expect(slow.data.code).toBe('ERR_SRV_UNAVAILABLE')
  })

  it('la preuve d’une carte du feed (V3-10) : p_served vrai pour CETTE personne et CETTE identité seulement', async () => {
    const proof = signCommonRelationsProof(ME, PERSON)
    await call(`identity=${PERSON}&proof=${proof}`)
    expect((mockClientQuery.mock.calls.at(-1) as [string, unknown[]])[1][4]).toBe(true)

    const otherIdentity = '44444444-4444-4444-4444-444444444444'
    await call(`identity=${otherIdentity}&proof=${proof}`)
    expect((mockClientQuery.mock.calls.at(-1) as [string, unknown[]])[1][4]).toBe(false)

    const otherUser = signCommonRelationsProof('55555555-5555-5555-5555-555555555555', PERSON)
    await call(`identity=${PERSON}&proof=${otherUser}`)
    expect((mockClientQuery.mock.calls.at(-1) as [string, unknown[]])[1][4]).toBe(false)
  })
})

describe('preuve et curseur', () => {
  it('une preuve expirée ou retouchée ne vaut rien', () => {
    const now = Date.parse('2026-11-16T12:00:00Z')
    const proof = signCommonRelationsProof(ME, PERSON, now)
    expect(verifyCommonRelationsProof(proof, ME, PERSON, now)).toBe(true)
    expect(verifyCommonRelationsProof(proof, ME, PERSON, now + 25 * 3600 * 1000)).toBe(false)
    expect(verifyCommonRelationsProof(proof.replace(/.$/, (c) => (c === '0' ? '1' : '0')), ME, PERSON, now)).toBe(false)
    expect(verifyCommonRelationsProof(undefined, ME, PERSON, now)).toBe(false)
  })

  it('le curseur : base64url sans padding, aller-retour ; illisible ou d’une autre forme → null', () => {
    const cursor = encodeCommonRelationsCursor(row(7).sort_key)
    expect(cursor).not.toMatch(/[=+/]/)
    expect(decodeCommonRelationsCursor(cursor)).toBe(row(7).sort_key)
    expect(decodeCommonRelationsCursor('$$$')).toBeNull()
    expect(decodeCommonRelationsCursor(Buffer.from('{"v":1,"k":"7:pas-un-uuid"}').toString('base64url'))).toBeNull()
    expect(decodeCommonRelationsCursor(Buffer.from(JSON.stringify({ v: 1, k: row(7).sort_key, x: 1 })).toString('base64url'))).toBeNull()
  })
})

describe('l’écran', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: `i:${PERSON}`, follow: null, commonRelations: 179, ...over,
  }) as any

  it('la case « Communs » ouvre la liste à partir de 1, pour une identité connue ; 0 et inconnu : pas de bouton', () => {
    expect(rules.opensCommonRelations(item())).toBe(true)
    expect(rules.opensCommonRelations(item({ commonRelations: 0 }))).toBe(false)
    expect(rules.opensCommonRelations(item({ commonRelations: null }))).toBe(false)
    expect(rules.opensCommonRelations(item({ id: 'x:12345' }))).toBe(false)
    expect(rules.opensCommonRelations(item({ id: 'x:12345', follow: { identityId: PERSON, nodeId: '12345', targets: [] } }))).toBe(true)
    expect(rules.profileIdentityId(item())).toBe(PERSON)
  })

  it('l’adresse : identité, suite, preuve ; jamais « moi »', () => {
    expect(rules.commonRelationsUrl(PERSON, null, null)).toBe(`/api/my_network/common?identity=${PERSON}`)
    expect(rules.commonRelationsUrl(PERSON, 'abc', '1.ff')).toBe(`/api/my_network/common?identity=${PERSON}&cursor=abc&proof=1.ff`)
  })

  it('la pile : propre à une carte ; le retour enlève le haut ; une autre carte repart de zéro', () => {
    const root = item()
    let stack = rules.pushStack(null, root.id, { kind: 'common', of: root })
    stack = rules.pushStack(stack, root.id, { kind: 'profile', item: item({ id: 'i:other' }) })
    expect(rules.stackFor(stack, root.id).map((entry) => entry.kind)).toEqual(['common', 'profile'])
    expect(rules.stackFor(rules.popStack(stack, root.id), root.id).map((entry) => entry.kind)).toEqual(['common'])
    expect(rules.stackFor(stack, 'i:someone-else')).toEqual([])
    expect(rules.stackFor(stack, null)).toEqual([])
  })
})
