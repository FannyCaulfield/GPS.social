import { describe, expect, it } from 'vitest'
import type { GraphMapAccountResponse } from '@/lib/types/graphMap'
import type { ApiResult } from '@/lib/v3/apiRequest'
import { mapAccountFrom, mapAccountHref, mapAccountParam, mapAccountUrl, profileMapKey } from '@/lib/v3/mapAccount'

/**
 * « Voir sur la carte → » d'une carte de profil (04/11) : quand la carte de profil demande
 * la position, ce qu'elle fait de la réponse, et `?account=` de la page de la carte. Qui a une
 * place se décide dans la route (integration/graph-map-account-route.test.ts) et dans 118.
 */

const IDENTITY = '22222222-2222-4222-8222-222222222222'
const VISIBLE = { id: `i:${IDENTITY}`, community: 3 }
const LEGAL = { id: 'x:1234567890123456789', community: 0 }
const ok = (data: GraphMapAccountResponse): ApiResult<GraphMapAccountResponse> => ({ ok: true, data })
const placed = (key: string, version = 7): GraphMapAccountResponse => ({
  version: { id: version, calculatedAt: '2026-07-22T00:00:00.000Z' },
  account: { key, name: 'Prof. Martin', x: 0.4, y: 0.6, community: 3 },
})

describe('profileMapKey : la carte de profil demande-t-elle la position ?', () => {
  it('une personne visible sur le graphe, une personne morale : oui, depuis la recherche, Relations, Feeds, une fiche', () => {
    for (const source of ['search', 'relations', 'feed', 'community'] as const) {
      expect(profileMapKey(VISIBLE, source, 7)).toBe(VISIBLE.id)
      expect(profileMapKey(LEGAL, source, 7)).toBe(LEGAL.id)
    }
  })

  it('pas depuis la carte elle-même (on y est déjà), ni dans une vitrine (sans source)', () => {
    expect(profileMapKey(VISIBLE, 'map', 7)).toBeNull()
    expect(profileMapKey(VISIBLE, undefined, 7)).toBeNull()
  })

  it('pas sans communauté : consentement feed seul, « Lié » non visible sur le graphe, hors graphe', () => {
    expect(profileMapKey({ id: `i:${IDENTITY}`, community: null }, 'search', 7)).toBeNull()
    expect(profileMapKey({ id: 'x:42', community: null }, 'relations', 7)).toBeNull()
  })

  it('pas sans catalogue (version inconnue), ni pour une clé qui n’est pas une clé de carte', () => {
    expect(profileMapKey(VISIBLE, 'search', null)).toBeNull()
    for (const id of ['b:did:plc:x', 'm:42', 'i:pas-un-uuid', 'x:99999999999999999999', '']) {
      expect(profileMapKey({ id, community: 1 }, 'search', 7)).toBeNull()
    }
    expect(profileMapKey(null, 'search', 7)).toBeNull()
  })
})

describe('mapAccountFrom : le bouton, seulement sur un oui de la route', () => {
  it('une position de la version en main, pour la clé demandée : le compte', () => {
    expect(mapAccountFrom(ok(placed(VISIBLE.id)), 7, VISIBLE.id)).toMatchObject({ key: VISIBLE.id, x: 0.4 })
  })

  it('404 (pas de place : feed seul, « Lié », sans position, inconnu), une panne, un quota : rien', () => {
    for (const code of ['ERR_GRAPH_NODE_NOT_FOUND', 'ERR_SRV_UNAVAILABLE', 'ERR_SRV_RATE_LIMITED', 'ERR_NET_OFFLINE'] as const) {
      expect(mapAccountFrom({ ok: false, code }, 7, VISIBLE.id)).toBeNull()
    }
  })

  it('une autre version que celle qu’on a en main (la carte a changé entre-temps) : rien', () => {
    expect(mapAccountFrom(ok(placed(VISIBLE.id, 8)), 7, VISIBLE.id)).toBeNull()
  })

  it('une autre clé, une réponse sans compte : rien', () => {
    expect(mapAccountFrom(ok(placed('x:42')), 7, VISIBLE.id)).toBeNull()
    expect(mapAccountFrom(ok({ version: { id: 7, calculatedAt: '' } } as GraphMapAccountResponse), 7, VISIBLE.id)).toBeNull()
  })
})

describe('les adresses', () => {
  it('la route et la page, la clé encodée (ni « = » ni « -- »)', () => {
    expect(mapAccountUrl(7, VISIBLE.id)).toBe(`/api/graph/v3/map/account?v=7&key=i%3A${IDENTITY}`)
    expect(mapAccountHref(LEGAL.id)).toBe('/app/communaute?account=x%3A1234567890123456789')
  })

  it('?account= : une clé de carte, ignorée quand une fiche est ouverte', () => {
    expect(mapAccountParam(VISIBLE.id, null)).toBe(VISIBLE.id)
    expect(mapAccountParam(LEGAL.id, null)).toBe(LEGAL.id)
    expect(mapAccountParam(VISIBLE.id, 3)).toBeNull()
    expect(mapAccountParam([VISIBLE.id, LEGAL.id], null)).toBeNull()
    expect(mapAccountParam('b:did:plc:x', null)).toBeNull()
    expect(mapAccountParam(undefined, null)).toBeNull()
  })
})
