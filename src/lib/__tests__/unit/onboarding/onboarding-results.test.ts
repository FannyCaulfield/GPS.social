import { describe, expect, it } from 'vitest'
import { orderSources, sourceResultKind, sourceResultPercent, xArchiveReconnectCount } from '@/lib/v3/onboardingResults'
import type { OnboardingResultSource } from '@/lib/types/onboarding'

const source = (over: Partial<OnboardingResultSource>): OnboardingResultSource => ({
  provider: 'twitter',
  status: 'success',
  contacts: 100,
  matched: 16,
  jobFinishedAt: '2026-09-22T10:00:00Z',
  ...over,
})

/** Écran Résultat : le pourcentage se calcule côté front, et ne doit jamais afficher NaN. */
describe('sourceResultPercent', () => {
  it('arrondi à l’entier', () => {
    expect(sourceResultPercent(16, 100)).toBe(16)
    expect(sourceResultPercent(1, 3)).toBe(33)
    expect(sourceResultPercent(2, 3)).toBe(67)
  })

  it('aucun contact : 0, pas NaN ni Infinity', () => {
    expect(sourceResultPercent(0, 0)).toBe(0)
    expect(sourceResultPercent(5, 0)).toBe(0)
    expect(sourceResultPercent(Number.NaN, 10)).toBe(0)
  })

  it('matched > contacts (ne doit pas arriver) : plafonné à 100', () => {
    expect(sourceResultPercent(12, 10)).toBe(100)
  })

  it('1 sur 1 000 : 0 à l’arrondi, comme l’impose la règle round()', () => {
    expect(sourceResultPercent(1, 1000)).toBe(0)
  })
})

describe('sourceResultKind', () => {
  it('failed et needs_reauth → ligne d’erreur, quels que soient les compteurs', () => {
    expect(sourceResultKind(source({ status: 'failed', contacts: 0, matched: 0 }))).toBe('failed')
    expect(sourceResultKind(source({ status: 'needs_reauth' }))).toBe('failed')
  })

  it('réussi sans contact → empty (compte comme réussi)', () => {
    expect(sourceResultKind(source({ contacts: 0, matched: 0 }))).toBe('empty')
  })

  it('des contacts, aucun déjà là → hidden (pas de ligne à 0 %)', () => {
    expect(sourceResultKind(source({ matched: 0 }))).toBe('hidden')
  })

  it('0 % à l’arrondi (1 sur 1 000) → hidden aussi', () => {
    expect(sourceResultKind(source({ contacts: 1000, matched: 1 }))).toBe('hidden')
    expect(sourceResultKind(source({ contacts: 200, matched: 1 }))).toBe('matched')
  })

  it('partial avec des contacts retrouvés → matched (le badge est à part)', () => {
    expect(sourceResultKind(source({ status: 'partial' }))).toBe('matched')
  })
})

describe('orderSources', () => {
  it('ordre de networks.ts, quel que soit l’ordre de la réponse', () => {
    const sources = (['twitter', 'youtube', 'bluesky', 'linkedin', 'fediverse', 'mastodon'] as const).map((provider) =>
      source({ provider }),
    )
    expect(orderSources(sources).map((s) => s.provider)).toEqual(['mastodon', 'bluesky', 'fediverse', 'linkedin', 'youtube', 'twitter'])
  })

  it('ne modifie pas le tableau reçu', () => {
    const sources = [source({ provider: 'twitter' }), source({ provider: 'mastodon' })]
    orderSources(sources)
    expect(sources[0].provider).toBe('twitter')
  })
})

describe('xArchiveReconnectCount', () => {
  it('le matched de la source X réussie (success ou partial), les autres sources ignorées', () => {
    expect(xArchiveReconnectCount([source({ provider: 'twitter', matched: 544 }), source({ provider: 'bluesky', matched: 10 })])).toBe(544)
    expect(xArchiveReconnectCount([source({ provider: 'twitter', status: 'partial', matched: 12 })])).toBe(12)
  })

  it('sans archive X : 0, même avec des contacts retrouvés ailleurs', () => {
    expect(xArchiveReconnectCount([source({ provider: 'mastodon', matched: 276 })])).toBe(0)
    expect(xArchiveReconnectCount([])).toBe(0)
  })

  it('archive X en échec ou sans contact retrouvé : 0', () => {
    expect(xArchiveReconnectCount([source({ provider: 'twitter', status: 'failed', matched: 5 })])).toBe(0)
    expect(xArchiveReconnectCount([source({ provider: 'twitter', matched: 0 })])).toBe(0)
  })
})
