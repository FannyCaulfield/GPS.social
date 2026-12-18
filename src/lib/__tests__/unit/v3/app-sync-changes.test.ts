import { describe, expect, it } from 'vitest'
import type { SyncChanges } from '@/lib/types/syncChanges'
import {
  changesTab,
  finishedBannerSilent,
  syncDoneBringsContacts,
  relationsTabPath,
  returningChanges,
  runningBarsWanted,
  syncChangesEmpty,
  syncChangesJobIds,
} from '@/lib/v3/appSyncSheet'

/**
 * Bandeau de fin de récupération, membre qui revient (05/11/2026) : un réseau Bluesky ou
 * Mastodon déjà importé n'a pas de barre « en cours » ; à la fin, la différence avec la synchro
 * précédente, abonnements et abonnés à part ; rien de changé → pas de bandeau.
 */

function changes(over: Partial<SyncChanges> = {}): SyncChanges {
  return {
    provider: 'bluesky',
    firstImport: false,
    followings: { added: 0, removed: 0 },
    followers: { added: 0, removed: 0 },
    ...over,
  }
}

describe('les jobs à lire', () => {
  it('les ids des jobs Bluesky et Mastodon, un job suivi pouvant en porter plusieurs', () => {
    expect(syncChangesJobIds([
      { id: '13+12', provider: 'bluesky' },
      { id: '20', provider: 'mastodon' },
      { id: '30', provider: 'youtube' },
      { id: 'import:7', provider: 'twitter' },
    ])).toEqual(['12', '13', '20'])
  })

  it('sans doublon, 10 au plus (borne de la route)', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: String(100 + index), provider: 'bluesky' as const }))
    expect(syncChangesJobIds([...many, { id: '100', provider: 'mastodon' }])).toHaveLength(10)
  })
})

describe('un réseau déjà importé', () => {
  it('un premier import n’est pas une différence : le total, comme avant', () => {
    expect(returningChanges([changes({ firstImport: true })], 'bluesky')).toBeNull()
  })

  it('YouTube, une archive, un réseau absent de la réponse, une réponse pas lue : le total', () => {
    expect(returningChanges([changes()], 'youtube')).toBeNull()
    expect(returningChanges([changes()], 'twitter')).toBeNull()
    expect(returningChanges([changes()], 'mastodon')).toBeNull()
    expect(returningChanges(null, 'bluesky')).toBeNull()
  })

  it('déjà importé : sa différence', () => {
    const row = changes({ followers: { added: 3, removed: 1 } })
    expect(returningChanges([row], 'bluesky')).toBe(row)
  })

  it('rien de changé : zéro partout, un « en moins » inconnu ne compte pas', () => {
    expect(syncChangesEmpty(changes())).toBe(true)
    expect(syncChangesEmpty(changes({ followers: { added: 0, removed: null } }))).toBe(true)
    expect(syncChangesEmpty(changes({ followings: { added: 1, removed: 0 } }))).toBe(false)
    expect(syncChangesEmpty(changes({ followers: { added: 0, removed: 2 } }))).toBe(false)
  })
})

describe('les barres du bandeau « en cours » d’un détour ou d’un membre qui revient', () => {
  it('réseau déjà importé : pas de barre (« Récupération de vos contacts en cours… » seul)', () => {
    expect(runningBarsWanted([{ provider: 'bluesky' }], [changes()])).toBe(false)
  })

  it('premier import : la barre, comme avant', () => {
    expect(runningBarsWanted([{ provider: 'bluesky' }], [changes({ firstImport: true })])).toBe(true)
  })

  it('un réseau déjà importé et un premier import : la barre', () => {
    expect(runningBarsWanted(
      [{ provider: 'bluesky' }, { provider: 'mastodon' }],
      [changes(), changes({ provider: 'mastodon', firstImport: true })],
    )).toBe(true)
  })

  it('YouTube : la barre, comme avant', () => {
    expect(runningBarsWanted([{ provider: 'youtube' }], [])).toBe(true)
  })

  it('pas encore lu, ou le job du détour pas encore visible : pas de barre pour l’instant', () => {
    expect(runningBarsWanted([{ provider: 'bluesky' }], null)).toBe(false)
    expect(runningBarsWanted([], [])).toBe(false)
  })

  it('route illisible : la barre, comme avant', () => {
    expect(runningBarsWanted([{ provider: 'bluesky' }], 'error')).toBe(true)
  })
})

describe('le bandeau de fin qui n’a rien à dire', () => {
  it('réseaux déjà importés, rien de changé : pas de bandeau', () => {
    expect(finishedBannerSilent([{ provider: 'bluesky' }], [], [changes()])).toBe(true)
    expect(finishedBannerSilent(
      [{ provider: 'bluesky' }, { provider: 'mastodon' }],
      [],
      [changes(), changes({ provider: 'mastodon', followers: { added: 0, removed: null } })],
    )).toBe(true)
  })

  it('un changement sur un des réseaux : le bandeau', () => {
    expect(finishedBannerSilent(
      [{ provider: 'bluesky' }, { provider: 'mastodon' }],
      [],
      [changes(), changes({ provider: 'mastodon', followings: { added: 1, removed: 0 } })],
    )).toBe(false)
  })

  it('un échec, un premier import, YouTube, une réponse pas lue : le bandeau', () => {
    expect(finishedBannerSilent([{ provider: 'bluesky' }], [{}], [changes()])).toBe(false)
    expect(finishedBannerSilent([{ provider: 'bluesky' }], [], [changes({ firstImport: true })])).toBe(false)
    expect(finishedBannerSilent([{ provider: 'bluesky' }, { provider: 'youtube' }], [], [changes()])).toBe(false)
    expect(finishedBannerSilent([{ provider: 'bluesky' }], [], null)).toBe(false)
  })
})

describe('l’onglet de Relations où mène le bandeau (05/11)', () => {
  it('des abonnés arrivés ou partis : « Vous suit »', () => {
    expect(changesTab([changes({ followers: { added: 1, removed: 0 } })])).toBe('followers')
    expect(changesTab([changes({ followers: { added: 0, removed: 2 } })])).toBe('followers')
  })

  it('des abonnements seulement : « Suivi »', () => {
    expect(changesTab([changes({ followings: { added: 1, removed: 0 } })])).toBe('following')
  })

  it('les deux, même sur deux réseaux : « Vous suit »', () => {
    expect(changesTab([changes({ followings: { added: 3, removed: 1 }, followers: { added: 1, removed: 0 } })])).toBe('followers')
    expect(changesTab([
      changes({ followings: { added: 3, removed: 0 } }),
      changes({ provider: 'mastodon', followers: { added: 1, removed: 0 } }),
    ])).toBe('followers')
  })

  it('rien de changé, ou pas de différence (premier import) : l’onglet d’arrivée', () => {
    expect(changesTab([changes()])).toBeNull()
    expect(changesTab([null, undefined])).toBeNull()
    expect(changesTab([changes({ followers: { added: 0, removed: null } })])).toBeNull()
  })

  it('l’adresse', () => {
    expect(relationsTabPath('followers')).toBe('/app/network?tab=followers')
    expect(relationsTabPath('following')).toBe('/app/network?tab=following')
    expect(relationsTabPath(null)).toBe('/app/network')
  })
})

describe('syncDoneBringsContacts (17/12 : « tout suivre » relancé en reconnexion automatique)', () => {
  it('une archive X, un premier import, une différence inconnue ou non vide : oui', () => {
    expect(syncDoneBringsContacts([{ provider: 'twitter' }], null)).toBe(true)
    expect(syncDoneBringsContacts([{ provider: 'bluesky' }], [changes({ firstImport: true })])).toBe(true)
    expect(syncDoneBringsContacts([{ provider: 'mastodon' }], null)).toBe(true)
    expect(syncDoneBringsContacts([{ provider: 'bluesky' }], [changes({ followings: { added: 2, removed: 0 } })])).toBe(true)
  })

  it('YouTube, LinkedIn, un sync sans rien de changé, aucun succès : non', () => {
    expect(syncDoneBringsContacts([{ provider: 'youtube' }, { provider: 'linkedin' }], null)).toBe(false)
    expect(syncDoneBringsContacts([{ provider: 'bluesky' }], [changes()])).toBe(false)
    expect(syncDoneBringsContacts([], null)).toBe(false)
  })
})
