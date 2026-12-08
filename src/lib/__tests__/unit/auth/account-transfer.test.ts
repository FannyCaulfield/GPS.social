import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md) :
 * la preuve côté serveur (cookie signé, Redis, 10 min, session), l'écart des choix, l'aiguillage
 * après le rattachement, et le service de confirmation (ordre des suites, refus).
 */

vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'cle-de-test-factice'
  process.env.NEXTAUTH_SECRET = 'secret-de-test'
})

const store = vi.hoisted(() => new Map<string, string>())
vi.mock('@/lib/redis', () => ({
  redis: {
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value)
      return true
    }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    del: vi.fn(async (key: string) => store.delete(key)),
    exists: vi.fn(async (key: string) => store.has(key)),
    deleteByPattern: vi.fn(async (pattern: string) => { deletedPatterns.push(pattern); return 0 }),
  },
}))
/** Les motifs effacés (185 : ma place, relue après le rattachement). */
const deletedPatterns = vi.hoisted(() => [] as string[])

const db = vi.hoisted(() => ({
  queryNetwork: vi.fn(),
  queryJobs: vi.fn(async () => ({ rows: [], rowCount: 1 })),
}))
vi.mock('@/lib/database', () => db)

const calls = vi.hoisted(() => [] as string[])
vi.mock('@/lib/consent/feed-consent-notifier', () => ({
  notifyFeedConsentChange: vi.fn(async (userId: string, value: boolean) => {
    calls.push(`feed:${userId}:${value}`)
  }),
}))
vi.mock('@/lib/repositories/auth/pg-account-repository', () => ({
  pgAccountRepository: {
    upsertAccount: vi.fn(async (row: { user_id: string; access_token: string }) => {
      calls.push(`tokens:${row.user_id}:${row.access_token}`)
      return row
    }),
  },
}))
vi.mock('@/lib/repositories/auth/pg-social-account-repository', () => ({
  pgSocialAccountRepository: { getSocialAccountsByUserId: vi.fn(async () => [{ provider: 'bluesky' }]) },
}))
vi.mock('@/lib/services/memberIdentityService', () => ({ recordAccountProfile: vi.fn(async () => undefined) }))
vi.mock('@/lib/sse-publisher', () => ({ publishSSEEvent: vi.fn(async () => undefined) }))

import {
  createTransferProof,
  readTransferCookie,
  readTransferProof,
  signTransferCookie,
  type TransferProofInput,
} from '@/lib/auth/accountTransferProof'
import { diffTransferChoices, effectiveConsent } from '@/lib/services/accountTransferChoices'
import { confirmTransfer, getTransferOffer } from '@/lib/services/accountTransferService'
import { transferExit } from '@/lib/v3/accountTransfer'

const KEPT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const input = (overrides: Partial<TransferProofInput> = {}): TransferProofInput => ({
  provider: 'bluesky',
  providerAccountId: 'did:plc:abc',
  instance: '',
  keptUserId: KEPT,
  otherUserId: OTHER,
  tokens: { access_token: 'jeton-neuf', refresh_token: 'rafraichi' },
  display: { name: 'Alice', handle: 'alice.bsky.social', avatar: null },
  ...overrides,
})

beforeEach(() => {
  store.clear()
  calls.length = 0
  db.queryNetwork.mockReset()
  db.queryJobs.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('cookie de la preuve', () => {
  it('rend la clé d’un cookie signé, refuse un cookie altéré ou mal formé', () => {
    const key = 'a'.repeat(43)
    const value = signTransferCookie(key)
    expect(readTransferCookie(value)).toBe(key)
    expect(readTransferCookie(`${'b'.repeat(43)}.${value.split('.')[1]}`)).toBeNull()
    expect(readTransferCookie(`${key}.${'0'.repeat(64)}`)).toBeNull()
    expect(readTransferCookie(key)).toBeNull()
    expect(readTransferCookie(undefined)).toBeNull()
  })
})

describe('la preuve, côté serveur', () => {
  it('garde les jetons chiffrés dans Redis, jamais en clair', async () => {
    const cookie = await createTransferProof(input())
    expect(cookie).not.toBeNull()
    const [raw] = [...store.values()]
    expect(raw).not.toContain('jeton-neuf')
    const read = await readTransferProof(cookie, KEPT)
    expect(read.status).toBe('ok')
    if (read.status === 'ok') expect(read.proof.tokens?.access_token).toBe('jeton-neuf')
  })

  it('refuse une autre session que le profil gardé', async () => {
    const cookie = await createTransferProof(input())
    expect((await readTransferProof(cookie, OTHER)).status).toBe('other_session')
  })

  it('expire au bout de 10 minutes, même si Redis l’a encore', async () => {
    const now = Date.now()
    const cookie = await createTransferProof(input(), now)
    expect((await readTransferProof(cookie, KEPT, now + 9 * 60 * 1000)).status).toBe('ok')
    expect((await readTransferProof(cookie, KEPT, now + 11 * 60 * 1000)).status).toBe('expired')
  })

  it('sans cookie : rien ; cookie signé mais preuve effacée : expirée', async () => {
    expect((await readTransferProof(undefined, KEPT)).status).toBe('missing')
    const cookie = await createTransferProof(input())
    store.clear()
    expect((await readTransferProof(cookie, KEPT)).status).toBe('expired')
  })
})

describe('les choix à reprendre', () => {
  it('sans ligne, le partage des posts vaut oui, le reste non', () => {
    expect(effectiveConsent('feed', null)).toBe(true)
    expect(effectiveConsent('email_newsletter', null)).toBe(false)
    expect(effectiveConsent('automatic_reconnect', true)).toBe(true)
  })

  it('ne garde que ce qui diffère, dans l’ordre de l’écran ; un oui au bot exige le réseau lié', () => {
    const choices = diffTransferChoices(
      { automatic_reconnect: true, feed: false, mastodon_dm: true, bluesky_dm: true, graph_name: true, email_newsletter: null },
      { automatic_reconnect: false, feed: null, mastodon_dm: false, bluesky_dm: false, graph_name: true, email_newsletter: false },
      new Set(['bluesky'])
    )
    expect(choices).toEqual([
      { key: 'automatic_reconnect', previous: true, current: false },
      { key: 'feed', previous: false, current: true },
      { key: 'bluesky_dm', previous: true, current: false },
    ])
  })
})

describe('après le rattachement', () => {
  it('l’ancien profil récupéré et supprimé : l’app ; sinon la suite de la connexion', () => {
    expect(transferExit({ network: 'bluesky', otherProfileDeleted: true, hasOnboarded: true, choicesPending: false })).toBe('app')
    expect(transferExit({ network: 'bluesky', otherProfileDeleted: true, hasOnboarded: false, choicesPending: false })).toBe('continue')
    expect(transferExit({ network: 'bluesky', otherProfileDeleted: false, hasOnboarded: true, choicesPending: false })).toBe('continue')
  })
})

describe('confirmTransfer', () => {
  const transferRow = (transfer: Record<string, unknown>) => ({ rows: [{ transfer }] })

  it('sans preuve : 410 ERR_AUTH_TRANSFER_EXPIRED, la base n’est pas appelée', async () => {
    await expect(confirmTransfer(undefined, KEPT)).rejects.toMatchObject({ status: 410, code: 'ERR_AUTH_TRANSFER_EXPIRED' })
    expect(db.queryNetwork).not.toHaveBeenCalled()
  })

  it('un job de l’autre profil tourne : 409, la preuve reste pour « Réessayer »', async () => {
    const cookie = await createTransferProof(input())
    db.queryNetwork.mockResolvedValueOnce(transferRow({ status: 'job_running' }))
    await expect(confirmTransfer(cookie!, KEPT)).rejects.toMatchObject({ status: 409, code: 'ERR_AUTH_TRANSFER_JOB_RUNNING' })
    expect((await readTransferProof(cookie, KEPT)).status).toBe('ok')
  })

  it('le compte a changé de mains entre-temps : 410, la preuve consommée', async () => {
    const cookie = await createTransferProof(input())
    db.queryNetwork.mockResolvedValueOnce(transferRow({ status: 'not_owner' }))
    await expect(confirmTransfer(cookie!, KEPT)).rejects.toMatchObject({ status: 410 })
    expect((await readTransferProof(cookie, KEPT)).status).toBe('expired')
  })

  it('rattaché, l’autre profil supprimé : jetons neufs, feed de l’autre puis du gardé, synchro, choix gardés', async () => {
    const cookie = await createTransferProof(input())
    db.queryNetwork
      .mockResolvedValueOnce(transferRow({
        status: 'ok',
        other_deleted: true,
        kept_onboarded: true,
        other_consents: { automatic_reconnect: true, feed: null, email: 'alice@example.org' },
      }))
      .mockResolvedValueOnce({ rows: [{ consents: { automatic_reconnect: false, feed: null, email: null } }] })

    const done = await confirmTransfer(cookie!, KEPT)

    expect(db.queryNetwork.mock.calls[0][1]).toEqual([KEPT, OTHER, 'bluesky', 'did:plc:abc', ''])
    expect(done).toEqual({ network: 'bluesky', otherProfileDeleted: true, choicesPending: true, hasOnboarded: true })
    expect(calls).toEqual([`tokens:${KEPT}:jeton-neuf`, `feed:${OTHER}:false`, `feed:${KEPT}:true`])
    expect(db.queryJobs).toHaveBeenCalledTimes(1)
    expect((db.queryJobs.mock.calls[0] as unknown[])[1]).toEqual([KEPT, 'bluesky', `account_transfer:${KEPT}:bluesky:full_sync`])
    expect(store.has(`account_transfer:choices:${KEPT}`)).toBe(true)
    // « Ma communauté » (185) : la place des deux profils est relue.
    for (const user of [KEPT, OTHER]) {
      expect(deletedPatterns).toEqual(expect.arrayContaining([`graph:map:me:*:${user}:*`, `feed:community:*:${user}:*`]))
    }
    // Consommée : un second clic ne rejoue rien.
    expect((await readTransferProof(cookie, KEPT)).status).toBe('expired')
  })

  it('l’autre profil gardé : il est notifié avec ses comptes restants, aucun choix à reprendre', async () => {
    const cookie = await createTransferProof(input({ provider: 'twitter', providerAccountId: '42', tokens: null }))
    db.queryNetwork.mockResolvedValueOnce(transferRow({ status: 'ok', other_deleted: false, kept_onboarded: false, other_consents: null }))
    const done = await confirmTransfer(cookie!, KEPT)
    expect(done).toMatchObject({ otherProfileDeleted: false, choicesPending: false })
    expect(calls).toEqual([`feed:${OTHER}:true`, `feed:${KEPT}:true`])
    // X : pas de synchro par API.
    expect(db.queryJobs).not.toHaveBeenCalled()
  })
})

describe('getTransferOffer', () => {
  it('annonce l’archive seulement si l’autre profil est supprimé', async () => {
    const cookie = await createTransferProof(input())
    db.queryNetwork.mockResolvedValueOnce({ rows: [{ preview: { status: 'ok', other_deleted: false, archive_moves: true } }] })
    const offer = await getTransferOffer(cookie!, KEPT)
    expect(offer).toEqual({
      network: 'bluesky',
      account: { name: 'Alice', handle: 'alice.bsky.social', avatar: null },
      otherProfileDeleted: false,
      archiveMoves: false,
    })
  })
})
