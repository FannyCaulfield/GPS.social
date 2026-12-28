import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { encodeHistoryCursor, encodeHistoryGroupCursor } from '@/lib/v3/history'

/**
 * GET /api/users/history et GET /api/users/history/group — « Votre historique » (H1). Routes,
 * service et SQL réels ; base (transaction, requêtes), middleware et logger mockés
 * (`TEST_SKIP_DB=1`). Le SQL sur vraie base : pg-history.test.ts (écrit, pas lancé).
 */

const mockClientQuery = vi.fn()
const mockQueryNetwork = vi.fn()

vi.mock('@/lib/database', () => ({
  transactionNetwork: async (callback: (client: { query: typeof mockClientQuery }) => Promise<unknown>) => callback({ query: mockClientQuery }),
  queryNetwork: mockQueryNetwork,
}))
vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const USER = '11111111-1111-4111-8111-111111111111'
const JOB = '22222222-2222-4222-8222-222222222222'
const SESSION = { user: { id: USER } }
const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:128.0) Gecko/20100101 Firefox/128.0'

const request = (params: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })
const rows = (list: unknown[]) => ({ rows: list, rowCount: list.length })

async function history(params: Record<string, string> = {}, session: any = SESSION) {
  const { GET } = await import('@/app/api/users/history/route')
  return (GET as any)(request(params), {}, session)
}

async function group(params: Record<string, string>, session: any = SESSION) {
  const { GET } = await import('@/app/api/users/history/group/route')
  return (GET as any)(request(params), {}, session)
}

/** La requête de la page (la seule qui n'est ni le SET ni la vérification d'un job). */
const pageCall = () => mockClientQuery.mock.calls.find(([sql]) => String(sql).includes('WITH v3_followed AS'))!

let pageRows: unknown[] = []

beforeEach(async () => {
  vi.clearAllMocks()
  vi.resetModules()
  pageRows = []
  mockClientQuery.mockImplementation(async (sql: string) => (String(sql).startsWith('SET LOCAL') ? rows([]) : rows(pageRows)))
  mockQueryNetwork.mockResolvedValue(rows([{ journal: '2026-11-13T10:00:00.000000Z', automatic_reconnect: '2026-11-12T08:00:00.000000Z', sign_ins: '2026-11-13T14:00:00.000000Z' }]))
  const { resetHistorySinceCache } = await import('@/lib/services/historyService')
  resetHistorySinceCache()
})

describe('GET /api/users/history', () => {
  it('401 sans session, sans rien lire', async () => {
    const res = await history({}, { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('400 : filtre inconnu, curseur illisible, paramètre en trop', async () => {
    const cases: Array<Record<string, string>> = [{ filter: 'secrets' }, { cursor: 'abc' }, { cursor: 'a=b' }, { user: USER }]
    for (const params of cases) {
      const res = await history(params)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })

  it('la personne de la session, plafonnée à 5 s ; « Tout » = les cinq catégories', async () => {
    await history()

    expect(mockClientQuery.mock.calls[0][0]).toBe('SET LOCAL statement_timeout = 5000')
    const [, params] = pageCall()
    expect(params[0]).toBe(USER)
    expect(params[1]).toBeNull()
    expect(params[3]).toBe(31)
    expect(params[4]).toEqual(['consents', 'follows', 'posts', 'accounts', 'reports'])
    expect(params[5]).toContain('automatic_reconnect')
  })

  it('un filtre ne lit que sa catégorie ; le curseur passe date et clé', async () => {
    await history({ filter: 'follows', cursor: encodeHistoryCursor('2026-11-13T10:42:01.123456Z', 'f:abc') })

    const [, params] = pageCall()
    expect(params[4]).toEqual(['follows'])
    expect(params[1]).toBe('2026-11-13T10:42:01.123456Z')
    expect(params[2]).toBe('f:abc')
  })

  it('le SQL ne lit jamais l’IP, la décision d’un signalement ni le message d’erreur d’un job ; chaque source filtre sur la personne', async () => {
    await history()

    const [sql] = pageCall()
    expect(sql).not.toMatch(/ip_address|handled_action|error_message|last_error/)
    for (const source of ['network_sync_jobs s', 'newsletter_consents n', 'consent_names cn', 'follow_jobs j', 'unfollow_jobs j', 'member_history h', 'feed_published_posts p', 'import_jobs ij', 'feed_reports r']) {
      expect(sql).toContain(source)
    }
    expect(sql).toContain("n.consent_origin <> 'default'")
    expect(sql).toContain('r.reporter_user_id = $1::uuid')
    expect(sql).toContain('lf.user_id = $1::uuid')
    expect(sql).not.toMatch(/sources_targets|sources_followers/)
    expect(sql).toContain('s.user_id = $1::uuid')
    // Une synchro d'activité n'est pas un geste de la personne.
    expect(sql).toContain("s.triggered_by <> 'user_activity'")
  })

  it('les lignes deviennent des entrées : navigateur et appareil, jamais le user agent ni une IP', async () => {
    pageRows = [
      { at: '2026-11-13T10:00:00.000000Z', key: 'c:1', category: 'consents', type: 'consent', data: { consent: 'feed', value: false, ua: FIREFOX_MAC, ip: '1.2.3.4' } },
      { at: '2026-11-13T09:00:00.000000Z', key: 'n:2', category: 'consents', type: 'graph_visibility', data: { value: 'all_consent', ua: null } },
      { at: '2026-11-13T08:00:00.000000Z', key: `f:${JOB}`, category: 'follows', type: 'follow_job', data: { id: JOB, trigger: 'automatic_reconnect', status: 'partial', counts: [{ network: 'bluesky', followed: 340, failed: 5, pending: 0 }] } },
      { at: '2026-11-13T07:00:00.000000Z', key: 'l:mastodon:2026-06-03', category: 'follows', type: 'legacy_follow', data: { network: 'mastodon', day: '2026-06-03', count: 12 } },
      { at: '2026-11-13T06:00:00.000000Z', key: 'u:3', category: 'follows', type: 'unfollow_job', data: { status: 'success', accounts: [{ network: 'mastodon', handle: 'bob', instance: 'mamot.fr', status: 'unfollowed' }] } },
      { at: '2026-11-13T05:00:00.000000Z', key: 'h:4', category: 'posts', type: 'journal', data: { kind: 'unlike', platform: 'bluesky', url: 'https://bsky.app/profile/a/post/1', author: 'a.bsky.social', detail: null } },
      { at: '2026-11-13T04:00:00.000000Z', key: 'h:5', category: 'accounts', type: 'journal', data: { kind: 'identity_change', platform: null, detail: { change: 'separate', separate: true } } },
      { at: '2026-11-13T03:00:00.000000Z', key: 'p:k', category: 'posts', type: 'published', data: { images: 2, links: [{ network: 'bluesky', url: 'https://bsky.app/x' }, { network: 'mastodon', url: null }] } },
      { at: '2026-11-13T02:00:00.000000Z', key: 'r:6', category: 'reports', type: 'report', data: { platform: 'mastodon', url: 'https://m.fr/@x/1', author: 'x@m.fr', reason: 'spam', handled: true, handled_action: 'suspended' } },
      { at: '2026-11-13T01:00:00.000000Z', key: 'i:7', category: 'accounts', type: 'import', data: { jobType: null, status: 'completed', followers: 10, following: '20' } },
      { at: '2026-11-12T23:00:00.000000Z', key: 'h:9', category: 'accounts', type: 'journal', data: { kind: 'sign_in', platform: 'mastodon', detail: { browser: 'Safari', device: 'iPhone' } } },
      { at: '2026-11-12T22:30:00.000000Z', key: 'h:10', category: 'accounts', type: 'journal', data: { kind: 'archive_delete', platform: 'linkedin', detail: null } },
      { at: '2026-11-12T22:20:00.000000Z', key: 'h:11', category: 'accounts', type: 'journal', data: { kind: 'archive_delete', platform: 'bluesky', detail: null } },
      { at: '2026-11-12T22:00:00.000000Z', key: 's:bluesky:2026-11-12', category: 'accounts', type: 'network_sync', data: { network: 'bluesky', status: 'reauth' } },
      { at: '2026-11-12T21:00:00.000000Z', key: 's:x', category: 'accounts', type: 'network_sync', data: { network: 'twitter', status: 'done' } },
      { at: '2026-11-13T00:00:00.000000Z', key: 'x:8', category: 'consents', type: 'consent', data: { consent: 'inconnu', value: true } },
    ]

    const res = await history()
    const entries = res.data.entries

    expect(entries.map((entry: { type: string }) => entry.type)).toEqual([
      'consent', 'graph_visibility', 'follow_job', 'legacy_follow', 'unfollow_job', 'feed_action', 'identity', 'published', 'report', 'import', 'sign_in', 'archive_delete', 'network_sync',
    ])
    expect(entries[10]).toMatchObject({ type: 'sign_in', network: 'mastodon', device: { browser: 'Safari', device: 'iPhone' } })
    expect(entries[11]).toEqual({ key: 'h:10', at: '2026-11-12T22:30:00.000000Z', type: 'archive_delete', network: 'linkedin' })
    expect(entries[12]).toMatchObject({ type: 'network_sync', network: 'bluesky', status: 'reauth' })
    expect(entries[0]).toEqual({ key: 'c:1', at: '2026-11-13T10:00:00.000000Z', type: 'consent', consent: 'feed', value: false, device: { browser: 'Firefox', device: 'Mac' } })
    expect(entries[1]).toMatchObject({ visible: true, device: null })
    expect(entries[2]).toMatchObject({ groupId: `job:${JOB}`, by: 'app', counts: [{ network: 'bluesky', followed: 340, failed: 5, pending: 0 }] })
    expect(entries[3]).toMatchObject({ groupId: 'legacy:mastodon:2026-06-03', count: 12 })
    expect(entries[4]).toMatchObject({ accounts: [{ network: 'mastodon', handle: 'bob@mamot.fr', state: 'done' }] })
    expect(entries[8]).toEqual({ key: 'r:6', at: '2026-11-13T02:00:00.000000Z', type: 'report', network: 'mastodon', url: 'https://m.fr/@x/1', author: 'x@m.fr', reason: 'spam', handled: true })
    expect(entries[9]).toMatchObject({ network: 'twitter', status: 'done', followers: 10, following: 20 })
    const body = JSON.stringify(res.data)
    expect(body).not.toMatch(/1\.2\.3\.4|Gecko|suspended|handled_action|"ua"/)
    expect(res.data.since).toEqual({ journal: '2026-11-13T10:00:00.000000Z', automaticReconnect: '2026-11-12T08:00:00.000000Z', signIns: '2026-11-13T14:00:00.000000Z' })
  })

  it('31 lignes : 30 entrées et le curseur de la 30e ; sinon pas de suite', async () => {
    pageRows = Array.from({ length: 31 }, (_, index) => ({
      at: `2026-11-13T10:00:${String(59 - index).padStart(2, '0')}.000000Z`, key: `h:${index}`, category: 'posts', type: 'journal', data: { kind: 'like', platform: 'bluesky' },
    }))
    const res = await history()
    expect(res.data.entries).toHaveLength(30)
    expect(res.data.nextCursor).toBe(encodeHistoryCursor('2026-11-13T10:00:30.000000Z', 'h:29'))

    pageRows = pageRows.slice(0, 3)
    expect((await history()).data.nextCursor).toBeNull()
  })

  it('les dates de début illisibles n’empêchent pas la page', async () => {
    mockQueryNetwork.mockRejectedValue(new Error('relation "network.member_history" does not exist'))
    const res = await history()
    expect(res.data.since).toEqual({ journal: null, automaticReconnect: null, signIns: null })
  })

  it('requête trop longue (57014) : 503 ERR_SRV_UNAVAILABLE ; sans 137 (42501) : 500', async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).startsWith('SET LOCAL')) return rows([])
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
    })
    let res = await history()
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')

    mockClientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).startsWith('SET LOCAL')) return rows([])
      throw Object.assign(new Error('permission denied for table follow_jobs'), { code: '42501' })
    })
    res = await history()
    expect(res.status).toBe(500)
    expect(res.data.code).toBe('ERR_SRV_INTERNAL')
  })

  it('chaque route a sa limite, par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/users/history']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
    expect(RATE_LIMIT_CONFIGS['/api/users/history/group']).toMatchObject({ maxRequests: 120, identifier: 'userId' })
  })
})

describe('GET /api/users/history/group', () => {
  it('un job de la personne : ses comptes, le code d’un échec, jamais son message', async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).startsWith('SET LOCAL')) return rows([])
      if (String(sql).includes('FROM jobs.follow_jobs WHERE id')) return rows([{ '?column?': 1 }])
      return rows([
        { key: '10', network: 'bluesky', handle: 'a.bsky.social', instance: null, status: 'followed', error_code: null },
        { key: '11', network: 'mastodon', handle: 'b', instance: 'piaille.fr', status: 'unavailable', error_code: 'NOT_FOUND' },
      ])
    })

    const res = await group({ id: `job:${JOB}` })

    expect(res.data).toEqual({
      accounts: [
        { key: '10', network: 'bluesky', handle: 'a.bsky.social', state: 'followed', error: null },
        { key: '11', network: 'mastodon', handle: 'b@piaille.fr', state: 'failed', error: 'NOT_FOUND' },
      ],
      nextCursor: null,
    })
    const [ownerSql, ownerParams] = mockClientQuery.mock.calls.find(([sql]) => String(sql).includes('FROM jobs.follow_jobs WHERE id'))!
    expect(ownerSql).toContain('user_id = $2::uuid')
    expect(ownerParams).toEqual([JOB, USER])
    const itemsSql = String(mockClientQuery.mock.calls.find(([sql]) => String(sql).includes('follow_job_items i'))![0])
    expect(itemsSql).not.toContain('error_message')
  })

  it('404 ERR_JOB_NOT_FOUND : job inconnu ou d’une autre personne, la même réponse', async () => {
    mockClientQuery.mockImplementation(async () => rows([]))

    const res = await group({ id: `job:${JOB}` })

    expect(res.status).toBe(404)
    expect(res.data.code).toBe('ERR_JOB_NOT_FOUND')
  })

  it('les suivis d’avant le v3 d’un jour : réseau, jour et curseur passés à la requête', async () => {
    await group({ id: 'legacy:bluesky:2026-06-03', cursor: encodeHistoryGroupCursor('legacy:bluesky:2026-06-03', 'x:42') })

    const [sql, params] = mockClientQuery.mock.calls.find(([text]) => String(text).includes('FROM legacy l'))!
    expect(sql).toContain("AT TIME ZONE 'Europe/Paris'")
    expect(params).toEqual([USER, 'bluesky', '2026-06-03', 'x:42', 51])
  })

  it('400 : groupe illisible, ou curseur d’un autre groupe', async () => {
    const cases: Array<Record<string, string>> = [
      { id: 'job:nope' },
      { id: 'legacy:twitter:2026-06-03' },
      { id: `job:${JOB}`, cursor: encodeHistoryGroupCursor('legacy:bluesky:2026-06-03', 'x:1') },
    ]
    for (const params of cases) {
      const res = await group(params)
      expect(res.status).toBe(400)
    }
    expect(mockClientQuery).not.toHaveBeenCalled()
  })
})
