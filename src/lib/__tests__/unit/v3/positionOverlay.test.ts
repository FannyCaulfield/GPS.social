import { describe, expect, it } from 'vitest'
import {
  POSITION_OVERLAY_MAX_MS,
  POSITION_OVERLAY_MIN_MS,
  calculatingProgress,
  linkedBadgeNetworks,
  positionOverlayStep,
  totalContacts,
  totalMatched,
} from '@/lib/v3/positionOverlay'

describe('positionOverlayStep', () => {
  const ready = { mapReady: true, resultsSettled: true }

  it('bornes : 5 s et 15 s', () => {
    expect(POSITION_OVERLAY_MIN_MS).toBe(5000)
    expect(POSITION_OVERLAY_MAX_MS).toBe(15000)
  })

  it('tout est prêt avant 5 s : le calcul reste affiché', () => {
    expect(positionOverlayStep({ ...ready, elapsedMs: 0 })).toEqual({ step: 'calculating', timedOut: false })
    expect(positionOverlayStep({ ...ready, elapsedMs: 4999 })).toEqual({ step: 'calculating', timedOut: false })
  })

  it('carte prête, résultats lus et 5 s écoulées : écran « trouvé »', () => {
    expect(positionOverlayStep({ ...ready, elapsedMs: 5000 })).toEqual({ step: 'found', timedOut: false })
  })

  it('attend la carte ET les résultats', () => {
    expect(positionOverlayStep({ mapReady: false, resultsSettled: true, elapsedMs: 8000 }).step).toBe('calculating')
    expect(positionOverlayStep({ mapReady: true, resultsSettled: false, elapsedMs: 8000 }).step).toBe('calculating')
  })

  it('15 s : passe à la suite quoi qu’il arrive, en le signalant', () => {
    expect(positionOverlayStep({ mapReady: false, resultsSettled: false, elapsedMs: 14999 }).step).toBe('calculating')
    expect(positionOverlayStep({ mapReady: false, resultsSettled: false, elapsedMs: 15000 })).toEqual({ step: 'found', timedOut: true })
    expect(positionOverlayStep({ ...ready, elapsedMs: 15000 })).toEqual({ step: 'found', timedOut: false })
  })
})

describe('calculatingProgress', () => {
  it('barre de 0 à 95 % sur 5 s, jamais au-delà', () => {
    expect(calculatingProgress(0).percent).toBe(0)
    expect(calculatingProgress(2500).percent).toBe(48)
    expect(calculatingProgress(5000).percent).toBe(95)
    expect(calculatingProgress(60000).percent).toBe(95)
    expect(calculatingProgress(-10).percent).toBe(0)
  })

  it('analyse puis cartographie, à 60 % de la durée', () => {
    expect(calculatingProgress(0)).toMatchObject({ analysing: 'active', mapping: 'pending' })
    expect(calculatingProgress(2999)).toMatchObject({ analysing: 'active', mapping: 'pending' })
    expect(calculatingProgress(3000)).toMatchObject({ analysing: 'done', mapping: 'active' })
  })

  it('fini : 100 % et tout coché, quel que soit le temps', () => {
    expect(calculatingProgress(0, true)).toEqual({ percent: 100, analysing: 'done', mapping: 'done' })
    expect(calculatingProgress(15000, true)).toEqual({ percent: 100, analysing: 'done', mapping: 'done' })
  })
})

describe('totalMatched', () => {
  it('route pas encore lue ou en erreur → null (ligne masquée)', () => {
    expect(totalMatched(null)).toBeNull()
  })

  it('somme de toutes les sources, échecs compris (0)', () => {
    expect(totalMatched([{ matched: 2000 }, { matched: 847 }, { matched: 0 }])).toBe(2847)
  })

  it('aucune source → 0', () => {
    expect(totalMatched([])).toBe(0)
  })

  it('valeur absente ou négative ignorée', () => {
    expect(totalMatched([{ matched: Number.NaN }, { matched: -3 }, { matched: 5 }])).toBe(5)
  })
})

describe('totalContacts', () => {
  it('route pas encore lue ou en erreur → null', () => {
    expect(totalContacts(null)).toBeNull()
  })

  it('somme des contacts, pas des matched', () => {
    expect(totalContacts([{ contacts: 3000 }, { contacts: 812 }, { contacts: 0 }])).toBe(3812)
  })
})

describe('linkedBadgeNetworks', () => {
  it('ordre de networks.ts, dédoublonné', () => {
    expect(
      linkedBadgeNetworks([
        { provider: 'twitter' },
        { provider: 'bluesky', username: 'flora.bsky.social' },
        { provider: 'mastodon', username: 'flora' },
        { provider: 'twitter' },
      ]),
    ).toEqual(['mastodon', 'bluesky', 'twitter'])
  })

  it('handle Eurosky → eurosky', () => {
    expect(linkedBadgeNetworks([{ provider: 'bluesky', username: 'Flora.Eurosky.Social' }])).toEqual(['eurosky'])
  })

  it('LinkedIn et YouTube', () => {
    expect(linkedBadgeNetworks([{ provider: 'youtube' }, { provider: 'linkedin' }])).toEqual(['linkedin', 'youtube'])
  })

  it('provider inconnu ou session vide → rien', () => {
    expect(linkedBadgeNetworks([{ provider: 'github' }])).toEqual([])
    expect(linkedBadgeNetworks(undefined)).toEqual([])
  })
})
