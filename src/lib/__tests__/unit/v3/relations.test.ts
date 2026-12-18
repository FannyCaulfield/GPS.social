import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MyNetworkFollowTarget, MyNetworkItem } from '@/lib/types/myNetwork'
import { AUTOMATIC_CATCHUP_DELAY_MS, AUTOMATIC_FOLLOW_CONFIRM_SINCE, automaticCatchupDue, automaticFollowConfirmDue, type FollowJobView } from '@/lib/types/followJob'
import {
  arrivalTab,
  autoConfirmVisible,
  catchupWanted,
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

  it('reconnexion automatique, À suivre pas encore lu ou vide : pas d’À suivre, arrivée sur Suivi', () => {
    expect(relationTabs(true, null)).toEqual(['mutual', 'following', 'followers'])
    expect(relationTabs(true, true)).toEqual(['mutual', 'following', 'followers'])
    expect(arrivalTab(true, null)).toBe('following')
    expect(arrivalTab(true, true)).toBe('following')
  })

  it('reconnexion automatique, À suivre non vide (17/12) : l’onglet paraît en tête, l’arrivée reste Suivi', () => {
    expect(relationTabs(true, false)).toEqual(['to_follow', 'mutual', 'following', 'followers'])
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

describe('rattrapage à l’ouverture de Relations (A2, 17/12)', () => {
  const firstPage = (items: MyNetworkItem[], linked = BOTH) => ({ items, linked })

  it('demandé en reconnexion automatique, avec une ligne à suivre sur un réseau lié, sans suivi en cours', () => {
    expect(catchupWanted(true, firstPage([item('1', [target('mastodon', 'available')])]), false)).toBe(true)
    expect(catchupWanted(true, firstPage([item('1', [target('bluesky', 'failed_retry')])]), false)).toBe(true)
  })

  it('pas demandé : sans reconnexion automatique, page pas lue, suivi en cours', () => {
    const page = firstPage([item('1', [target('mastodon', 'available')])])
    expect(catchupWanted(false, page, false)).toBe(false)
    expect(catchupWanted(true, null, false)).toBe(false)
    expect(catchupWanted(true, page, true)).toBe(false)
  })

  it('pas demandé : rien à suivre sur un réseau lié (liste vide, lignes grisées, réseau non lié)', () => {
    expect(catchupWanted(true, firstPage([]), false)).toBe(false)
    expect(catchupWanted(true, firstPage([item('1', [target('mastodon', 'unavailable')]), item('2', [target('bluesky', 'unreachable')])]), false)).toBe(false)
    expect(catchupWanted(true, firstPage([item('1', [target('mastodon', 'available')])], BSKY), false)).toBe(false)
  })

  describe('côté serveur : automaticCatchupDue (le dernier job de la personne)', () => {
    const now = Date.parse('2026-12-17T12:00:00Z')
    const last = (overrides: Partial<FollowJobView>): Pick<FollowJobView, 'state' | 'triggeredBy' | 'finishedAt'> => ({
      state: 'done',
      triggeredBy: 'automatic_reconnect',
      finishedAt: new Date(now - AUTOMATIC_CATCHUP_DELAY_MS).toISOString(),
      ...overrides,
    })

    it('aucun job : dû', () => {
      expect(automaticCatchupDue(null, now)).toBe(true)
    })

    it('un suivi en cours ou en pause, quel qu’il soit : pas dû', () => {
      expect(automaticCatchupDue(last({ state: 'running', finishedAt: null }), now)).toBe(false)
      expect(automaticCatchupDue(last({ state: 'paused', triggeredBy: 'relations', finishedAt: null }), now)).toBe(false)
    })

    it('un suivi automatique fini depuis moins de 24 h : pas dû ; depuis 24 h ou plus : dû', () => {
      expect(automaticCatchupDue(last({ finishedAt: new Date(now - AUTOMATIC_CATCHUP_DELAY_MS + 60_000).toISOString() }), now)).toBe(false)
      expect(automaticCatchupDue(last({ state: 'partial', finishedAt: new Date(now - 60_000).toISOString() }), now)).toBe(false)
      expect(automaticCatchupDue(last({}), now)).toBe(true)
    })

    it('le dernier job lancé d’ailleurs (Relations, feed…) : dû ; un suivi automatique sans date de fin : dû', () => {
      expect(automaticCatchupDue(last({ triggeredBy: 'feed', finishedAt: new Date(now - 60_000).toISOString() }), now)).toBe(true)
      expect(automaticCatchupDue(last({ finishedAt: null }), now)).toBe(true)
    })
  })

  describe('la question « on continue ? » (Fanny, 18/12)', () => {
    const since = Date.parse(AUTOMATIC_FOLLOW_CONFIRM_SINCE)
    const line = (at: number | null, origin = 'settings') => ({ at: at === null ? null : new Date(at).toISOString(), origin })

    it('côté serveur : due pour un réglage allumé sans ligne, d’origine default, ou d’avant la livraison', () => {
      expect(automaticFollowConfirmDue({ enabled: true, line: null })).toBe(true)
      expect(automaticFollowConfirmDue({ enabled: true, line: line(since + 86_400_000, 'default') })).toBe(true)
      expect(automaticFollowConfirmDue({ enabled: true, line: line(since - 1) })).toBe(true)
      expect(automaticFollowConfirmDue({ enabled: true, line: line(Date.parse('2026-10-01T09:00:00Z'), 'sheet') })).toBe(true)
      expect(automaticFollowConfirmDue({ enabled: true, line: line(null) })).toBe(true)
    })

    it('côté serveur : pas due pour un réglage allumé après la livraison, ni « Oui » répondu, ni éteint, ni inconnu', () => {
      expect(automaticFollowConfirmDue({ enabled: true, line: line(since) })).toBe(false)
      // Allumé le jour de la livraison, après elle (sur la beta) : pas de question (Fanny, 18/12).
      expect(automaticFollowConfirmDue({ enabled: true, line: line(Date.parse('2026-12-18T12:30:00+01:00')) })).toBe(false)
      // « Oui, continuer » : une ligne `settings` datée de maintenant.
      expect(automaticFollowConfirmDue({ enabled: true, line: line(since + 3_600_000) })).toBe(false)
      expect(automaticFollowConfirmDue({ enabled: true, line: line(since + 3_600_000, 'transfer') })).toBe(false)
      expect(automaticFollowConfirmDue({ enabled: false, line: null })).toBe(false)
      expect(automaticFollowConfirmDue({ enabled: false, line: line(since - 1) })).toBe(false)
      expect(automaticFollowConfirmDue(null)).toBe(false)
    })

    it('à l’écran : après les astuces de Relations (vues, ou tutoriel éteint), « À suivre » lu non vide', () => {
      const seen = { off: false, seen: ['relations_here', 'relations_to_follow'] as const }
      expect(autoConfirmVisible(true, false, { off: false, seen: [...seen.seen] })).toBe(true)
      expect(autoConfirmVisible(true, false, { off: true, seen: [] })).toBe(true)
      expect(autoConfirmVisible(true, false, { off: false, seen: ['relations_here'] })).toBe(false)
      expect(autoConfirmVisible(true, false, null)).toBe(false)
      // « À suivre » vide ou pas encore lu : elle attend (Fanny, 18/12).
      expect(autoConfirmVisible(true, true, { off: true, seen: [] })).toBe(false)
      expect(autoConfirmVisible(true, null, { off: true, seen: [] })).toBe(false)
      expect(autoConfirmVisible(false, false, { off: true, seen: [] })).toBe(false)
    })
  })
})
