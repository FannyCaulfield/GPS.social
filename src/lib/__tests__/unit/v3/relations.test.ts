import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MyNetworkFollowTarget, MyNetworkItem } from '@/lib/types/myNetwork'
import {
  arrivalTab,
  hasDisplayName,
  isFollowJobActive,
  isToFollowEmpty,
  loadFollowRequest,
  loadSelection,
  reauthProviders,
  relationTabs,
  rowFollowState,
  saveFollowRequest,
  saveSelection,
  selectableIdentityIds,
  FOLLOW_BATCH_SIZE,
  selectAllLoaded,
  STOPPED_JOB_SETTLE_MS,
  stoppedJobSettleDelay,
  toggleIdentityId,
  targetInstanceWithStatus,
  countsRefreshDelay,
  toFollowHeadingAt,
  nextCommunityFilter,
} from '@/lib/v3/relations'

const BOTH = { bluesky: true, mastodon: true }
const BSKY = { bluesky: true, mastodon: false }

function target(network: 'bluesky' | 'mastodon', status: MyNetworkFollowTarget['status']): MyNetworkFollowTarget {
  return { network, accountId: null, handle: 'h', instance: null, status }
}

function item(id: string, targets: MyNetworkFollowTarget[] = [], becameFollowableAt: string | null = null): MyNetworkItem {
  return {
    id,
    name: id,
    avatarUrl: null,
    community: null,
    relation: 'following',
    accounts: [],
    follow: targets.length ? { identityId: id, nodeId: null, targets } : null,
    becameFollowableAt,
    commonRelations: null,
  }
}

function stubStorage() {
  const session = new Map<string, string>()
  const local = new Map<string, string>()
  const storage = (store: Map<string, string>) => ({
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  vi.stubGlobal('window', { sessionStorage: storage(session), localStorage: storage(local) })
  return { session, local }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('onglets', () => {
  it('sans reconnexion automatique : À suivre en tête, arrivée sur À suivre', () => {
    expect(relationTabs(false, false)).toEqual(['to_follow', 'mutual', 'following', 'followers'])
    expect(arrivalTab(false, false)).toBe('to_follow')
  })

  it('première page d’À suivre pas encore lue : l’onglet reste, arrivée sur À suivre', () => {
    expect(relationTabs(false, null)).toContain('to_follow')
    expect(arrivalTab(false, null)).toBe('to_follow')
  })

  it('À suivre vide : l’onglet disparaît, arrivée sur Suivi', () => {
    expect(relationTabs(false, true)).toEqual(['mutual', 'following', 'followers'])
    expect(arrivalTab(false, true)).toBe('following')
  })

  it('reconnexion automatique : pas d’À suivre, arrivée sur Suivi', () => {
    expect(relationTabs(true, null)).toEqual(['mutual', 'following', 'followers'])
    expect(arrivalTab(true, false)).toBe('following')
  })

  it('À suivre vide = ni items ni blocs « Connectez-vous »', () => {
    expect(isToFollowEmpty({ items: [], unlinked: [] })).toBe(true)
    expect(isToFollowEmpty({ items: [] })).toBe(true)
    expect(isToFollowEmpty({ items: [], unlinked: [{ network: 'mastodon', count: 2, preview: [] }] })).toBe(false)
    expect(isToFollowEmpty({ items: [item('1')] })).toBe(false)
  })
})

describe('état d’une ligne d’À suivre (réseaux liés seulement)', () => {
  it('une cible disponible l’emporte', () => {
    expect(rowFollowState(item('1', [target('bluesky', 'failed_retry'), target('mastodon', 'available')]), BOTH)).toBe('available')
  })
  it('échec passager sans rien de neuf → Réessayer', () => {
    expect(rowFollowState(item('1', [target('bluesky', 'failed_retry'), target('mastodon', 'unavailable')]), BOTH)).toBe('failed_retry')
  })
  it('suivi (liste pas encore relue)', () => {
    expect(rowFollowState(item('1', [target('bluesky', 'followed'), target('mastodon', 'unavailable')]), BOTH)).toBe('followed')
  })
  it('introuvable partout, ou rien sur un réseau lié → grisée', () => {
    expect(rowFollowState(item('1', [target('bluesky', 'unavailable')]), BOTH)).toBe('unavailable')
    expect(rowFollowState(item('1', [target('mastodon', 'available')]), BSKY)).toBe('unavailable')
    expect(rowFollowState(item('1'), BOTH)).toBe('unavailable')
  })
  it('injoignable depuis l’instance de la personne (050) : grisée à part, jamais devant une cible suivable', () => {
    expect(rowFollowState(item('1', [target('mastodon', 'unreachable')]), BOTH)).toBe('unreachable')
    expect(rowFollowState(item('1', [target('bluesky', 'unavailable'), target('mastodon', 'unreachable')]), BOTH)).toBe('unreachable')
    expect(rowFollowState(item('1', [target('bluesky', 'available'), target('mastodon', 'unreachable')]), BOTH)).toBe('available')
    expect(rowFollowState(item('1', [target('bluesky', 'failed_retry'), target('mastodon', 'unreachable')]), BOTH)).toBe('failed_retry')
    expect(rowFollowState(item('1', [target('bluesky', 'followed'), target('mastodon', 'unreachable')]), BOTH)).toBe('followed')
    // Mastodon non lié : sa cible ne compte pas
    expect(rowFollowState(item('1', [target('mastodon', 'unreachable')]), BSKY)).toBe('unavailable')
  })
  it('explication : l’instance de la cible dans l’état demandé, sinon null', () => {
    const unreachable = { ...target('mastodon', 'unreachable'), instance: 'social.sciences.re' }
    expect(targetInstanceWithStatus(item('1', [target('bluesky', 'unavailable'), unreachable]), 'unreachable')).toBe('social.sciences.re')
    expect(targetInstanceWithStatus(item('1', [unreachable]), 'instance_down')).toBeNull()
    expect(targetInstanceWithStatus(item('1', [{ ...target('mastodon', 'instance_down'), instance: 'mastouille.fr' }]), 'instance_down')).toBe('mastouille.fr')
    expect(targetInstanceWithStatus(item('1', [target('mastodon', 'unreachable')]), 'unreachable')).toBeNull()
    expect(targetInstanceWithStatus(item('1', [{ ...target('mastodon', 'failed_retry'), instance: 'a.example' }]), 'unreachable')).toBeNull()
    expect(targetInstanceWithStatus(item('1'), 'unreachable')).toBeNull()
  })
  it('instance qui ne répond pas : grisée à part, après « injoignable », jamais devant une cible suivable', () => {
    expect(rowFollowState(item('1', [target('mastodon', 'instance_down')]), BOTH)).toBe('instance_down')
    expect(rowFollowState(item('1', [target('bluesky', 'unavailable'), target('mastodon', 'instance_down')]), BOTH)).toBe('instance_down')
    expect(rowFollowState(item('1', [target('bluesky', 'available'), target('mastodon', 'instance_down')]), BOTH)).toBe('available')
    expect(rowFollowState(item('1', [target('bluesky', 'failed_retry'), target('mastodon', 'instance_down')]), BOTH)).toBe('failed_retry')
    expect(selectableIdentityIds([item('9', [target('mastodon', 'instance_down')])], BOTH)).toEqual([])
  })
  it('une ligne injoignable ne se coche pas', () => {
    expect(selectableIdentityIds([item('9', [target('mastodon', 'unreachable')])], BOTH)).toEqual([])
  })
})

describe('intertitres d’À suivre (052)', () => {
  it('« Nouveaux » avant la 1re ligne, « Déjà dans votre liste » avant la ligne newCount ; rien sans nouveau', () => {
    expect([0, 1, 2, 3, 4].map((i) => toFollowHeadingAt(i, 3))).toEqual(['new', null, null, 'already', null])
    expect(toFollowHeadingAt(0, 0)).toBeNull()
    // tous nouveaux : pas de « Déjà dans votre liste » tant que la ligne newCount n'est pas chargée
    expect([0, 1].map((i) => toFollowHeadingAt(i, 5))).toEqual(['new', null])
  })
})

describe('« Mes relations » pendant un job', () => {
  it('relu tout de suite la première fois, puis au plus toutes les 15 s', () => {
    expect(countsRefreshDelay(0, 1_000_000)).toBe(0)
    expect(countsRefreshDelay(1_000_000, 1_004_000)).toBe(11_000)
    expect(countsRefreshDelay(1_000_000, 1_015_000)).toBe(0)
    expect(countsRefreshDelay(1_000_000, 1_020_000)).toBe(0)
  })
})

describe('une ligne n’est affichée que si on sait la nommer', () => {
  const account = (handle: string | null) => ({ network: 'bluesky' as const, accountId: null, handle, instance: null, followedViaGps: false })

  it('un nom non vide, sinon un pseudo', () => {
    expect(hasDisplayName({ name: 'Lise', accounts: [] })).toBe(true)
    expect(hasDisplayName({ name: null, accounts: [account('lise.bsky.social')] })).toBe(true)
    expect(hasDisplayName({ name: '   ', accounts: [account('lise.bsky.social')] })).toBe(true)
  })

  it('ni nom ni pseudo (ou seulement des espaces) → masquée', () => {
    expect(hasDisplayName({ name: null, accounts: [] })).toBe(false)
    expect(hasDisplayName({ name: '  ', accounts: [account(null), account(' ')] })).toBe(false)
  })
})

describe('sélection', () => {
  const rows = [
    item('1', [target('bluesky', 'available')]),
    item('2', [target('bluesky', 'failed_retry')]),
    item('3', [target('bluesky', 'unavailable')]),
    item('4', [target('bluesky', 'followed')]),
    item('5', [target('mastodon', 'available')]),
  ]

  it('cochables : à suivre ou à réessayer sur un réseau lié, hors job en cours', () => {
    expect(selectableIdentityIds(rows, BSKY)).toEqual(['1', '2'])
    expect(selectableIdentityIds(rows, BOTH)).toEqual(['1', '2', '5'])
    expect(selectableIdentityIds(rows, BOTH, new Set(['2']))).toEqual(['1', '5'])
  })

  it('cocher / décocher ; tout sélectionner = lignes chargées, en plus de l’existant, sans doublon', () => {
    expect(toggleIdentityId(['1'], '2')).toEqual(['1', '2'])
    expect(toggleIdentityId(['1', '2'], '1')).toEqual(['2'])
    expect(selectAllLoaded(['9', '1'], ['1', '2'])).toEqual(['9', '1', '2'])
  })

  it('tout sélectionner = un lot de 100 au plus (FOLLOW_BATCH_SIZE), dans l’ordre de la liste', () => {
    const loaded = Array.from({ length: 250 }, (_, i) => `id${i}`)
    expect(FOLLOW_BATCH_SIZE).toBe(100)
    expect(selectAllLoaded([], loaded)).toEqual(loaded.slice(0, 100))
    // Déjà coché compte dans le lot ; une sélection pleine ne bouge pas.
    expect(selectAllLoaded(['x', 'id5'], loaded)).toEqual(['x', 'id5', ...loaded.slice(0, 100).filter((id) => id !== 'id5')].slice(0, 100))
    expect(selectAllLoaded(loaded.slice(0, 100), loaded)).toEqual(loaded.slice(0, 100))
    expect(selectAllLoaded([], ['a', 'b', 'c'], 2)).toEqual(['a', 'b'])
  })

  it('gardée en sessionStorage, expire après 30 min, null = pas en sélection', () => {
    stubStorage()
    expect(loadSelection()).toBeNull()
    const now = Date.now()
    saveSelection(['1', '2'], now)
    expect(loadSelection(now + 29 * 60_000)).toEqual(['1', '2'])
    expect(loadSelection(now + 31 * 60_000)).toBeNull()
    saveSelection([], now)
    expect(loadSelection(now)).toEqual([])
    saveSelection(null)
    expect(loadSelection()).toBeNull()
  })
})

describe('job de follow', () => {
  it('actif = en cours ou en pause', () => {
    expect(isFollowJobActive('running')).toBe(true)
    expect(isFollowJobActive('paused')).toBe(true)
    for (const state of ['done', 'partial', 'failed', 'needs_reauth'] as const) expect(isFollowJobActive(state)).toBe(false)
  })

  it('demande gardée avec son job ; une demande de plus sur le même job s’y ajoute, un autre job la remplace', () => {
    stubStorage()
    const now = Date.now()
    saveFollowRequest({ jobId: 'a', identityIds: ['1', '2'] }, now)
    saveFollowRequest({ jobId: 'a', identityIds: ['2', '3'] }, now)
    expect(loadFollowRequest(now)).toEqual({ jobId: 'a', identityIds: ['1', '2', '3'] })
    saveFollowRequest({ jobId: 'b', identityIds: ['9'] }, now)
    expect(loadFollowRequest(now)).toEqual({ jobId: 'b', identityIds: ['9'] })
    expect(loadFollowRequest(now + 31 * 60_000)).toBeNull()
  })
})

describe('job arrêté : relecture quand le worker a fini son lot', () => {
  const stoppedAt = '2026-10-01T08:36:00.000Z'
  const at = (seconds: number) => Date.parse(stoppedAt) + seconds * 1000

  it('une minute après l’arrêt ; rien si la minute est passée', () => {
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: stoppedAt }, at(0))).toBe(STOPPED_JOB_SETTLE_MS)
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: stoppedAt }, at(45))).toBe(15_000)
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: stoppedAt }, at(60))).toBeNull()
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: stoppedAt }, at(3600))).toBeNull()
  })

  it('horloge du navigateur en retard : jamais plus d’une minute d’attente', () => {
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: stoppedAt }, at(-600))).toBe(STOPPED_JOB_SETTLE_MS)
  })

  it('seulement un job arrêté dont l’heure est connue', () => {
    for (const state of ['running', 'paused', 'done', 'partial', 'failed', 'needs_reauth'] as const) {
      expect(stoppedJobSettleDelay({ state, finishedAt: stoppedAt }, at(0))).toBeNull()
    }
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: null }, at(0))).toBeNull()
    expect(stoppedJobSettleDelay({ state: 'cancelled', finishedAt: 'pas une date' }, at(0))).toBeNull()
    expect(stoppedJobSettleDelay(null)).toBeNull()
  })
})

describe('sources à reconnecter', () => {
  it('needs_reauth seulement, une fois par provider, Bluesky puis Mastodon puis YouTube', () => {
    expect(
      reauthProviders([
        { provider: 'youtube', status: 'needs_reauth' },
        { provider: 'mastodon', status: 'success' },
        { provider: 'bluesky', status: 'needs_reauth' },
        { provider: 'bluesky', status: 'needs_reauth' },
      ]),
    ).toEqual(['bluesky', 'youtube'])
    expect(reauthProviders([])).toEqual([])
  })
})

describe('filtre de Vous suit par communauté (090)', () => {
  it('cocher, décocher, changer : une seule communauté à la fois', () => {
    expect(nextCommunityFilter(null, 3)).toBe(3)
    expect(nextCommunityFilter(3, 3)).toBeNull()
    expect(nextCommunityFilter(3, 7)).toBe(7)
  })

  it('la communauté 0 se coche et se décoche comme les autres', () => {
    expect(nextCommunityFilter(null, 0)).toBe(0)
    expect(nextCommunityFilter(0, 0)).toBeNull()
    expect(nextCommunityFilter(0, 1)).toBe(1)
  })
})
