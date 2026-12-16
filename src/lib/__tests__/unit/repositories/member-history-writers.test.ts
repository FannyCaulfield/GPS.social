import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * « Votre historique », H2 (136) : les écrivains du journal hors du feed, base mockée.
 * - comptes liés : `pgSocialAccountRepository.upsertSocialAccount` (une ligne CRÉÉE = un compte lié) ;
 * - Mon nom et ma photo : `saveMemberIdentityChoice` (une ligne par vrai changement) ;
 * - visibilité du nom sur le graphe : `pgGraphNodesRepository.updateNameConsent` (une ligne de
 *   consent.consent_names par changement, l'ancienne désactivée).
 * Lancer avec `TEST_SKIP_DB=1`. Le journal sur vraie base : integration/pg-member-history.test.ts.
 */

const mockQueryNextAuth = vi.fn()
const mockQueryNetwork = vi.fn()
const mockQueryGraph = vi.fn()
const mockClientQuery = vi.fn()
const mockHistoryRecord = vi.fn()

vi.mock('@/lib/database', () => ({
  queryNextAuth: mockQueryNextAuth,
  queryNetwork: mockQueryNetwork,
  queryGraph: mockQueryGraph,
  transactionGraph: async (callback: (client: { query: typeof mockClientQuery }) => Promise<unknown>) => callback({ query: mockClientQuery }),
}))
vi.mock('@/lib/repositories/network/pg-member-history-repository', () => ({
  pgMemberHistoryRepository: { record: mockHistoryRecord },
}))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))
// Le « rien à montrer » de la sheet « Un seul nom », effacé à chaque choix (memberIdentityService).
vi.mock('@/lib/redis', () => ({
  redis: { get: vi.fn(async () => null), set: vi.fn(async () => true), del: vi.fn(async () => true) },
}))

const USER = '11111111-1111-4111-8111-111111111111'
const rows = (list: unknown[]) => ({ rows: list, rowCount: list.length })

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  mockHistoryRecord.mockResolvedValue(undefined)
})

describe('comptes liés — upsertSocialAccount', () => {
  const input = {
    user_id: USER,
    provider: 'mastodon' as const,
    provider_account_id: '42',
    username: 'alice',
    instance: 'https://piaille.fr',
  }
  const created = { ...input, id: 'sa-1', email: null, is_primary: true }

  async function upsert(value: Parameters<typeof import('@/lib/repositories/auth/pg-social-account-repository').pgSocialAccountRepository.upsertSocialAccount>[0] = input) {
    const { pgSocialAccountRepository } = await import('@/lib/repositories/auth/pg-social-account-repository')
    return pgSocialAccountRepository.upsertSocialAccount(value)
  }

  it('une ligne créée (inscription ou nouveau compte) : `account_link`, avec le réseau et le compte', async () => {
    mockQueryNextAuth.mockResolvedValueOnce(rows([])).mockResolvedValueOnce(rows([created]))

    await expect(upsert()).resolves.toEqual(created)

    expect(mockHistoryRecord).toHaveBeenCalledWith({
      userId: USER, kind: 'account_link', platform: 'mastodon', detail: { account: 'alice@piaille.fr' },
    })
  })

  it('une reconnexion (ligne déjà là, mise à jour) : rien au journal', async () => {
    mockQueryNextAuth.mockResolvedValueOnce(rows([created]))

    await upsert()

    expect(mockHistoryRecord).not.toHaveBeenCalled()
  })

  it('YouTube / LinkedIn : le compte n’est pas gardé (leur `username` est l’e-mail)', async () => {
    const youtube = { user_id: USER, provider: 'youtube' as const, provider_account_id: 'sub-1', username: 'alice@gmail.com' }
    mockQueryNextAuth.mockResolvedValueOnce(rows([])).mockResolvedValueOnce(rows([{ ...youtube, instance: '' }]))

    await upsert(youtube)

    expect(mockHistoryRecord).toHaveBeenCalledWith(expect.objectContaining({ platform: 'youtube', detail: { account: null } }))
    expect(JSON.stringify(mockHistoryRecord.mock.calls)).not.toContain('gmail')
  })

  it('jamais bloquant : sans 136, la liaison aboutit', async () => {
    mockQueryNextAuth.mockResolvedValueOnce(rows([])).mockResolvedValueOnce(rows([created]))
    mockHistoryRecord.mockRejectedValue(new Error('relation "network.member_history" does not exist'))

    await expect(upsert()).resolves.toEqual(created)
  })
})

describe('Mon nom et ma photo — saveMemberIdentityChoice', () => {
  const MASTO = '22222222-2222-4222-8222-222222222222'
  const BSKY = '33333333-3333-4333-8333-333333333333'
  const identityRow = { user_id: USER, identity_id: 'id-1', name: 'Alice', name_is_handle: false, name_network: 'mastodon', avatar_url: 'https://cdn.bsky.app/b.png', avatar_network: 'bluesky', separate: false, name_account_id: MASTO, avatar_account_id: BSKY }
  const accountRows = [
    { user_id: USER, identity_id: 'id-1', account_id: MASTO, network: 'mastodon', identifier: 'alice@piaille.fr', name: 'Alice', avatar_url: 'https://piaille.fr/a.png', linked_at: '2026-01-01' },
    { user_id: USER, identity_id: 'id-1', account_id: BSKY, network: 'bluesky', identifier: 'alice.bsky.social', name: 'Alice B', avatar_url: 'https://cdn.bsky.app/b.png', linked_at: '2026-02-01' },
  ]

  async function save(change: { nameAccountId: string } | { photoAccountId: string } | { separate: boolean }, before: unknown) {
    mockQueryNextAuth.mockResolvedValueOnce(rows(before === undefined ? [] : [{ before }]))
    mockQueryNetwork.mockImplementation(async (text: string) =>
      text.includes('member_identity_accounts') ? rows(accountRows) : rows([identityRow]))
    const { saveMemberIdentityChoice } = await import('@/lib/services/memberIdentityService')
    return saveMemberIdentityChoice(USER, change)
  }

  it('le nom change : `identity_change` avec ce qui a changé, le réseau et le compte choisis', async () => {
    await save({ nameAccountId: MASTO }, BSKY)

    expect(mockHistoryRecord).toHaveBeenCalledWith({
      userId: USER, kind: 'identity_change', platform: 'mastodon', detail: { change: 'name', account: 'alice@piaille.fr' },
    })
  })

  it('la photo change, et « séparément » (sans réseau)', async () => {
    await save({ photoAccountId: BSKY }, null)
    await save({ separate: true }, false)

    expect(mockHistoryRecord.mock.calls.map(([entry]) => entry)).toEqual([
      { userId: USER, kind: 'identity_change', platform: 'bluesky', detail: { change: 'photo', account: 'alice.bsky.social' } },
      { userId: USER, kind: 'identity_change', detail: { change: 'separate', separate: true } },
    ])
  })

  it('renvoyer la valeur en place n’écrit rien', async () => {
    await save({ nameAccountId: MASTO }, MASTO)
    await save({ separate: false }, false)

    expect(mockHistoryRecord).not.toHaveBeenCalled()
  })

  it('un choix refusé (compte d’autrui ou délié) n’écrit rien et rend null', async () => {
    await expect(save({ nameAccountId: MASTO }, undefined)).resolves.toBeNull()

    expect(mockHistoryRecord).not.toHaveBeenCalled()
  })

  it('la requête relit la valeur d’avant dans la même écriture', async () => {
    await save({ photoAccountId: BSKY }, null)

    const [sql, params] = mockQueryNextAuth.mock.calls[0]
    expect(sql).toContain('FROM identity.identities prev')
    expect(sql).toContain('RETURNING prev.shown_photo_account_id')
    expect(params).toEqual([USER, BSKY])
  })
})

describe('visibilité du nom sur le graphe — updateNameConsent', () => {
  async function update(value: 'no_consent' | 'all_consent', current: string | null) {
    mockClientQuery.mockImplementation(async (text: string) =>
      text.trimStart().startsWith('SELECT') ? rows(current === null ? [] : [{ consent_value: current }]) : rows([]))
    const { pgGraphNodesRepository } = await import('@/lib/repositories/graph/pg-graph-nodes-repository')
    return pgGraphNodesRepository.updateNameConsent(USER, value, { ip_address: '1.2.3.4, 10.0.0.1', user_agent: 'Firefox' })
  }
  const statements = () => mockClientQuery.mock.calls.map(([text]) => (text as string).trim().split(/\s+/).slice(0, 2).join(' '))

  it('un changement : ligne active verrouillée, désactivée, puis une nouvelle ligne (plus d’ON CONFLICT … DO UPDATE)', async () => {
    await expect(update('all_consent', 'no_consent')).resolves.toEqual({ success: true, consent_level: 'all_consent' })

    expect(statements()).toEqual(['SELECT consent_value', 'UPDATE consent.consent_names', 'INSERT INTO'])
    const [select] = mockClientQuery.mock.calls[0]
    expect(select).toContain('FOR UPDATE')
    const [insert, params] = mockClientQuery.mock.calls[2]
    expect(insert).not.toContain('ON CONFLICT')
    expect(params).toEqual([USER, 'all_consent', '1.2.3.4', 'Firefox', '1.2.3.4, 10.0.0.1'])
  })

  it('premier choix (aucune ligne) : une ligne', async () => {
    await update('no_consent', null)

    expect(statements()).toEqual(['SELECT consent_value', 'UPDATE consent.consent_names', 'INSERT INTO'])
  })

  it('la même valeur : rien d’écrit', async () => {
    await expect(update('all_consent', 'all_consent')).resolves.toEqual({ success: true, consent_level: 'all_consent' })

    expect(statements()).toEqual(['SELECT consent_value'])
  })

  it('deux envois simultanés (23505 sur unique_active_name_consent) : pas d’erreur', async () => {
    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.trimStart().startsWith('INSERT')) throw Object.assign(new Error('duplicate key'), { code: '23505' })
      return rows([])
    })
    const { pgGraphNodesRepository } = await import('@/lib/repositories/graph/pg-graph-nodes-repository')

    await expect(pgGraphNodesRepository.updateNameConsent(USER, 'all_consent')).resolves.toEqual({ success: true, consent_level: 'all_consent' })
  })
})

describe('connexions — recordSignIn (139, gardées un an)', () => {
  const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:128.0) Gecko/20100101 Firefox/128.0'

  it('une session ouverte : `sign_in`, le réseau, navigateur et appareil — jamais le user agent brut', async () => {
    const { recordSignIn } = await import('@/lib/services/memberHistoryService')

    await recordSignIn({ userId: USER, provider: 'piaille', userAgent: FIREFOX_MAC, hadSession: false })

    expect(mockHistoryRecord).toHaveBeenCalledWith({
      userId: USER, kind: 'sign_in', platform: 'mastodon', detail: { browser: 'Firefox', device: 'Mac' },
    })
    expect(JSON.stringify(mockHistoryRecord.mock.calls)).not.toContain('Gecko')
  })

  it('une session déjà ouverte (lier un compte, se reconnecter à un réseau), ou pas de personne : rien', async () => {
    const { recordSignIn } = await import('@/lib/services/memberHistoryService')

    await recordSignIn({ userId: USER, provider: 'youtube', userAgent: FIREFOX_MAC, hadSession: true })
    await recordSignIn({ userId: null, provider: 'bluesky', userAgent: FIREFOX_MAC, hadSession: false })

    expect(mockHistoryRecord).not.toHaveBeenCalled()
  })

  it('user agent illisible : la connexion est gardée sans navigateur ; sans 139 : la connexion n’échoue pas', async () => {
    const { recordSignIn } = await import('@/lib/services/memberHistoryService')
    await recordSignIn({ userId: USER, provider: 'bluesky', userAgent: null, hadSession: false })
    expect(mockHistoryRecord).toHaveBeenCalledWith(expect.objectContaining({ detail: { browser: null, device: null } }))

    mockHistoryRecord.mockRejectedValue(new Error('violates check constraint "member_history_kind_check"'))
    await expect(recordSignIn({ userId: USER, provider: 'bluesky', userAgent: null, hadSession: false })).resolves.toBeUndefined()
  })
})
