import { afterEach, describe, expect, it, vi } from 'vitest'
import { isAwaitedJob } from '@/hooks/useNetworkSyncProgress'
import { appReturnTargetForPath, syncDetourPath } from '@/lib/v3/appReturn'
import {
  CLOCK_SLACK_MS,
  appSyncSheetState,
  awaitedProvider,
  markJobsSeen,
  markSyncWatch,
  nextTrackedIds,
  readSeenJobs,
  readSyncWatch,
  readTrackedJobs,
  saveTrackedJobs,
  syncUmamiNetworks,
  watchGraceLeft,
  WATCH_GRACE_MS,
  type AppSyncJob,
  type SyncWatch,
} from '@/lib/v3/appSyncSheet'

/** Sheet de fin de récupération de l'app (03/11) — règles pures, sans rendu. */

const NOW = Date.parse('2026-11-03T12:00:00Z')

function job(id: string, provider: AppSyncJob['provider'], status: 'running' | 'success' | 'failed' | 'needs_reauth', createdAt = '2026-11-03T11:59:00Z'): AppSyncJob {
  const failed = status === 'failed' || status === 'needs_reauth'
  return {
    id,
    provider,
    createdAt,
    done: status !== 'running',
    failed,
    code: status === 'failed' ? 'ERR_JOB_FAILED' : status === 'needs_reauth' ? 'ERR_AUTH_REAUTH_REQUIRED' : null,
  }
}

/** Ce que le layout fait à chaque lecture de la route : jobs suivis, puis l'état de la sheet. */
function read(jobs: AppSyncJob[], tracked: string[], { seen = [] as string[], watch = null as SyncWatch | null, graceOver = true } = {}) {
  const next = nextTrackedIds(jobs, { tracked, seen, watch })
  return { tracked: next, state: appSyncSheetState(jobs, next, awaitedProvider(jobs, watch, graceOver)) }
}

describe('jobs suivis et état de la sheet', () => {
  it('un sync qui finit : suivi à l’arrivée, en cours, puis la sheet de fin', () => {
    let step = read([job('b1', 'bluesky', 'running')], [])
    expect(step.tracked).toEqual(['b1'])
    expect(step.state.kind).toBe('running')

    step = read([job('b1', 'bluesky', 'success')], step.tracked)
    expect(step.state).toEqual({ kind: 'finished', succeeded: [job('b1', 'bluesky', 'success')], failed: [] })
  })

  it('deux syncs qui finissent à des moments différents : une seule sheet, quand les deux ont fini', () => {
    let step = read([job('b1', 'bluesky', 'running'), job('m1', 'mastodon', 'running')], [])
    expect(step.tracked).toEqual(['b1', 'm1'])

    step = read([job('b1', 'bluesky', 'success'), job('m1', 'mastodon', 'running')], step.tracked)
    expect(step.state.kind).toBe('running')

    step = read([job('b1', 'bluesky', 'success'), job('m1', 'mastodon', 'success')], step.tracked)
    expect(step.state.kind).toBe('finished')
    if (step.state.kind === 'finished') expect(step.state.succeeded.map((item) => item.id)).toEqual(['b1', 'm1'])
  })

  it('un échec : la sheet de fin porte le réseau en échec et son code', () => {
    let step = read([job('b1', 'bluesky', 'running'), job('m1', 'mastodon', 'running')], [])
    step = read([job('b1', 'bluesky', 'needs_reauth'), job('m1', 'mastodon', 'success')], step.tracked)
    expect(step.state).toEqual({
      kind: 'finished',
      succeeded: [job('m1', 'mastodon', 'success')],
      failed: [job('b1', 'bluesky', 'needs_reauth')],
    })
    if (step.state.kind === 'finished') expect(step.state.failed[0].code).toBe('ERR_AUTH_REAUTH_REQUIRED')
  })

  it('aucun sync en cours à l’arrivée : rien à suivre, pas de sheet (la lecture s’arrête)', () => {
    const step = read([job('b0', 'bluesky', 'success', '2026-10-20T10:00:00Z'), job('m0', 'mastodon', 'failed', '2026-10-20T10:00:00Z')], [])
    expect(step.tracked).toEqual([])
    expect(step.state).toEqual({ kind: 'none' })
  })

  it('un job suivi remplacé par un plus récent du même réseau n’est plus suivi ; le nouveau l’est s’il tourne', () => {
    const step = read([job('b2', 'bluesky', 'running')], ['b1'])
    expect(step.tracked).toEqual(['b2'])
  })
})

describe('synchro d’activité (28/12) : silencieuse', () => {
  // La route cache celle qui tourne ou échoue ; ce qu'elle laisse voir est toujours fini.
  it('finie ou à reconnecter à l’arrivée : aucun bandeau', () => {
    expect(read([job('a1', 'bluesky', 'success')], []).state.kind).toBe('none')
    expect(read([job('a1', 'mastodon', 'needs_reauth')], []).state.kind).toBe('none')
  })

  it('finie pendant qu’une connexion à un autre réseau est suivie : seul ce réseau est dans le bandeau', () => {
    const step = read([job('b1', 'bluesky', 'success'), job('m1', 'mastodon', 'running')], [])
    expect(step.tracked).toEqual(['m1'])
    const end = read([job('a2', 'bluesky', 'success'), job('m1', 'mastodon', 'success')], step.tracked)
    expect(end.tracked).toEqual(['m1'])
    expect(end.state).toMatchObject({ kind: 'finished', succeeded: [{ id: 'm1' }], failed: [] })
  })
})

describe('rechargement', () => {
  let session: Map<string, string>
  let local: Map<string, string>
  function stubStorage() {
    const fake = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    })
    session = new Map()
    local = new Map()
    vi.stubGlobal('window', { sessionStorage: fake(session), localStorage: fake(local) })
  }
  afterEach(() => vi.unstubAllGlobals())

  it('pendant le suivi : les jobs suivis sont relus, même finis entre-temps', () => {
    stubStorage()
    saveTrackedJobs(['b1'])
    const step = read([job('b1', 'bluesky', 'success')], readTrackedJobs())
    expect(step.state.kind).toBe('finished')
    saveTrackedJobs([])
    expect(session.size).toBe(0)
  })

  it('après la sheet de fin : pas de deuxième sheet pour le même job', () => {
    stubStorage()
    markJobsSeen(['b1'])
    expect(readSeenJobs()).toEqual(['b1'])
    // Rechargement : le job a fini (et même s’il était encore suivi dans l’onglet), il est déjà vu.
    const step = read([job('b1', 'bluesky', 'success')], ['b1'], { seen: readSeenJobs() })
    expect(step.tracked).toEqual([])
    expect(step.state).toEqual({ kind: 'none' })
  })

  it('le marqueur « déjà vue » garde les 50 plus récents', () => {
    stubStorage()
    markJobsSeen(Array.from({ length: 60 }, (_, index) => `j${index}`))
    const seen = readSeenJobs()
    expect(seen).toHaveLength(50)
    expect(seen.at(-1)).toBe('j59')
  })

  it('le marqueur du détour expire au bout de 30 minutes', () => {
    stubStorage()
    markSyncWatch({ provider: 'bluesky', network: 'eurosky', since: NOW - 60_000 }, NOW)
    expect(readSyncWatch(NOW + 1000)).toMatchObject({ provider: 'bluesky', network: 'eurosky' })
    expect(readSyncWatch(NOW + 31 * 60 * 1000)).toBeNull()
  })
})

describe('détour depuis l’app (la page d’import renvoie aussitôt)', () => {
  const watch: SyncWatch = { provider: 'bluesky', network: 'bluesky', since: Date.parse('2026-11-03T11:58:00Z'), at: NOW }

  it('le job de cette connexion est suivi même s’il a fini avant l’arrivée', () => {
    const step = read([job('b1', 'bluesky', 'success', '2026-11-03T11:58:30Z')], [], { watch })
    expect(step.tracked).toEqual(['b1'])
    expect(step.state.kind).toBe('finished')
  })

  it('un vieux job fini du même réseau n’est pas celui du détour : on attend le nouveau, puis on abandonne', () => {
    const old = job('b0', 'bluesky', 'needs_reauth', '2026-10-01T10:00:00Z')
    let step = read([old], [], { watch, graceOver: false })
    expect(step.tracked).toEqual([])
    expect(step.state).toEqual({ kind: 'running', jobs: [], awaiting: 'bluesky' })

    step = read([old], [], { watch, graceOver: true })
    expect(step.state).toEqual({ kind: 'none' })
  })

  it('un job déjà en cours (mise en file dédoublonnée) est celui du détour, même plus ancien', () => {
    const step = read([job('b0', 'bluesky', 'running', '2026-11-03T10:00:00Z')], [], { watch, graceOver: false })
    expect(step.tracked).toEqual(['b0'])
    expect(step.state).toEqual({ kind: 'running', jobs: [job('b0', 'bluesky', 'running', '2026-11-03T10:00:00Z')], awaiting: null })
  })

  it('le délai d’attente du job du détour', () => {
    expect(watchGraceLeft(watch, NOW)).toBe(WATCH_GRACE_MS)
    expect(watchGraceLeft(watch, NOW + WATCH_GRACE_MS + 1)).toBe(0)
    expect(watchGraceLeft(null, NOW)).toBe(0)
  })

  it('le hook de statut attend le job créé depuis le départ de la connexion', () => {
    const since = watch.since - CLOCK_SLACK_MS
    expect(isAwaitedJob({ provider: 'bluesky', done: true, createdAt: '2026-10-01T10:00:00Z' }, 'bluesky', since)).toBe(false)
    expect(isAwaitedJob({ provider: 'bluesky', done: true, createdAt: '2026-11-03T11:58:30Z' }, 'bluesky', since)).toBe(true)
    expect(isAwaitedJob({ provider: 'bluesky', done: false, createdAt: '2026-10-01T10:00:00Z' }, 'bluesky', since)).toBe(true)
    expect(isAwaitedJob({ provider: 'mastodon', done: false, createdAt: '2026-11-03T11:58:30Z' }, 'bluesky', since)).toBe(false)
    // Sans borne (page d'import de l'onboarding) : tout job du réseau, comme avant.
    expect(isAwaitedJob({ provider: 'bluesky', done: true, createdAt: '2026-10-01T10:00:00Z' }, 'bluesky')).toBe(true)
  })

  it('où revient le détour : les Réglages sur la carte, les autres sur leur page', () => {
    expect(syncDetourPath('settings')).toBe('/app')
    expect(syncDetourPath('relations')).toBe('/app/network')
    expect(syncDetourPath('feed')).toBe('/app/feed')
    expect(syncDetourPath('search')).toBe('/app/search')
    expect(syncDetourPath('community')).toBe('/app/communaute')
  })

  it('la cible de retour de l’écran où l’on est (« Reconnecter … » depuis la sheet)', () => {
    expect(appReturnTargetForPath('/app')).toBe('community')
    expect(appReturnTargetForPath('/app/communaute')).toBe('community')
    expect(appReturnTargetForPath('/app/settings/identity')).toBe('settings')
    expect(appReturnTargetForPath('/app/network')).toBe('relations')
    expect(appReturnTargetForPath('/app/feed')).toBe('feed')
    expect(appReturnTargetForPath('/app/search')).toBe('search')
  })
})

describe('Umami : networks', () => {
  it('un réseau, both, Eurosky en Bluesky, les autres joints', () => {
    expect(syncUmamiNetworks(['bluesky'])).toBe('bluesky')
    expect(syncUmamiNetworks(['mastodon', 'bluesky'])).toBe('both')
    expect(syncUmamiNetworks(['eurosky', 'mastodon'])).toBe('both')
    expect(syncUmamiNetworks(['fediverse'])).toBe('fediverse')
    expect(syncUmamiNetworks(['youtube', 'bluesky'])).toBe('bluesky_youtube')
    expect(syncUmamiNetworks(['bluesky', 'eurosky'])).toBe('bluesky')
  })
})
