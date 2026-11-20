import { describe, expect, it } from 'vitest'
import { groupJobs, summarizeJobs } from '@/hooks/useNetworkSyncProgress'
import { counterFetched, counterTotal, displayedPercent } from '@/lib/v3/syncDisplayProgress'

/** Écran « compte connecté » : état de la récupération d'un réseau, d'après GET /api/network-sync/status. */

function job(status: string, extra: Partial<Parameters<typeof summarizeJobs>[0][number]> = {}) {
  const done = ['success', 'partial', 'failed', 'needs_reauth', 'cancelled'].includes(status)
  return { id: '1', provider: 'mastodon' as const, createdAt: '2026-09-21T10:00:00.000Z', status, done, processedItems: null, followersFetched: null, followingsFetched: null, ...extra }
}

describe('summarizeJobs', () => {
  it('aucun job encore : démarrage (la mise en file au signIn peut arriver après la lecture)', () => {
    expect(summarizeJobs([])).toEqual({ state: 'starting' })
  })

  it('un job non terminé : en cours, avec le compte si le worker le fournit', () => {
    expect(summarizeJobs([job('running', { processedItems: 120 })])).toEqual({ state: 'running', fetched: 120, percent: null, expected: null, jobKey: '1' })
    expect(summarizeJobs([job('pending')])).toEqual({ state: 'running', fetched: null, percent: null, expected: null, jobKey: '1' })
    expect(summarizeJobs([job('retrying', { followersFetched: 3, followingsFetched: 4 })])).toEqual({ state: 'running', fetched: 7, percent: null, expected: null, jobKey: '1' })
  })

  it('en cours tant qu’un des jobs tourne', () => {
    expect(summarizeJobs([job('success', { processedItems: 10 }), job('running', { processedItems: 5 })])).toEqual({
      state: 'running',
      fetched: 15,
      percent: null,
      expected: null,
      jobKey: '1+1',
    })
  })

  it('tous terminés avec au moins un succès (partial compris) : terminé', () => {
    expect(summarizeJobs([job('partial', { processedItems: 8 }), job('failed')])).toEqual({ state: 'done', fetched: 8, expected: null, jobKey: '1+1' })
  })

  it('total attendu : somme des expected_total, seulement si tous les jobs l’annoncent', () => {
    expect(summarizeJobs([job('success', { id: 'a', processedItems: 3180, expectedTotal: 3200 })])).toEqual({
      state: 'done',
      fetched: 3180,
      expected: 3200,
      jobKey: 'a',
    })
    expect(summarizeJobs([job('success', { id: 'b', expectedTotal: 10 }), job('running', { id: 'a' })])).toMatchObject({
      expected: null,
      jobKey: 'a+b',
    })
  })

  it('tous terminés sans succès : erreur, réautorisation d’abord', () => {
    expect(summarizeJobs([job('failed', { code: 'ERR_JOB_FAILED' })])).toEqual({ state: 'error', code: 'ERR_JOB_FAILED', jobKey: '1' })
    expect(summarizeJobs([job('failed', { code: 'ERR_JOB_FAILED' }), job('needs_reauth', { code: 'ERR_AUTH_REAUTH_REQUIRED' })])).toEqual({
      state: 'error',
      code: 'ERR_AUTH_REAUTH_REQUIRED',
      jobKey: '1+1',
    })
    expect(summarizeJobs([job('cancelled')])).toEqual({ state: 'error', code: 'ERR_JOB_FAILED', jobKey: '1' })
  })
})

describe('displayedPercent — la barre met au moins 30 s à se remplir', () => {
  it('sync en cours : 0 → 90 % sur les 30 premières secondes', () => {
    expect(displayedPercent('running', 0)).toBe(0)
    expect(displayedPercent('running', 15_000)).toBe(45)
    expect(displayedPercent('starting', 30_000)).toBe(90)
  })

  it('sync en cours au-delà : se rapproche de 99 % sans l’atteindre', () => {
    const later = displayedPercent('running', 5 * 60_000)
    expect(later).toBeGreaterThan(90)
    expect(later).toBeLessThan(100)
    expect(displayedPercent('running', 60 * 60_000)).toBeLessThanOrEqual(99)
  })

  it('sync fini avant les 30 s : la barre ne se remplit qu’à 30 s', () => {
    expect(displayedPercent('done', 5_000)).toBe(17)
    expect(displayedPercent('done', 29_500)).toBe(98)
    expect(displayedPercent('done', 30_000)).toBe(100)
  })

  it('sync fini après les 30 s : pleine tout de suite', () => {
    expect(displayedPercent('done', 3 * 60_000)).toBe(100)
  })
})

describe('displayedPercent — avec l’avancement réel du worker', () => {
  it('gros compte : l’avancement réel mène', () => {
    expect(displayedPercent('running', 30_000, 20)).toBe(20)
    expect(displayedPercent('running', 5 * 60_000, 75)).toBe(75)
  })

  it('petit compte fini en quelques secondes : le temps mène', () => {
    expect(displayedPercent('running', 3_000, 99)).toBe(10)
    expect(displayedPercent('running', 30_000, 99)).toBe(99)
  })

  it('reste sous 100 tant que le sync tourne', () => {
    expect(displayedPercent('running', 10 * 60_000, 99)).toBe(99)
  })
})

describe('compteur « Import des contacts X : n/total » — calé sur la barre', () => {
  it('dénominateur : ce que le sync lira en cours, ce qui a été importé à la fin', () => {
    expect(counterTotal({ state: 'running', fetched: 100, expected: 3200 })).toBe(3200)
    expect(counterTotal({ state: 'running', fetched: 100, expected: null })).toBeNull()
    expect(counterTotal({ state: 'done', fetched: 3180, expected: 3200 })).toBe(3180)
    expect(counterTotal({ state: 'done', fetched: null, expected: null })).toBeNull()
  })

  it('petit compte importé en 10 s : le compteur avance avec la barre, pas d’un coup', () => {
    // import fini (3180 lus), barre à 25 % au bout de 15 s
    expect(counterFetched(3180, 3180, 25, false)).toBe(795)
    expect(counterFetched(3180, 3180, 99, false)).toBe(3148)
    expect(counterFetched(3180, 3180, 100, true)).toBe(3180)
  })

  it('gros compte : jamais au-delà de ce qui a vraiment été lu', () => {
    expect(counterFetched(400, 3200, 50, false)).toBe(400)
  })

  it('sans nombre lu (rechargement, SSE pas encore arrivé) : suit la barre', () => {
    expect(counterFetched(null, 1000, 30, false)).toBe(300)
  })
})

describe('groupJobs — un avancement par réseau', () => {
  it('regroupe les derniers jobs par provider', () => {
    const groups = groupJobs([
      job('running', { id: 'm1', provider: 'mastodon' }),
      job('pending', { id: 'b1', provider: 'bluesky' as never }),
      job('success', { id: 'm2', provider: 'mastodon' }),
    ])
    expect([...groups.keys()]).toEqual(['mastodon', 'bluesky'])
    expect(groups.get('mastodon')?.map((j) => j.id)).toEqual(['m1', 'm2'])
  })
})
