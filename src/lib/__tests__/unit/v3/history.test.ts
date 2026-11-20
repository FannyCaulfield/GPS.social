import { describe, expect, it } from 'vitest'
import {
  HISTORY_FILTERS,
  HISTORY_FILTER_EVENTS,
  appendHistoryPage,
  decodeHistoryCursor,
  decodeHistoryGroupCursor,
  encodeHistoryCursor,
  encodeHistoryGroupCursor,
  followedByApp,
  groupHistoryByDay,
  historyCategories,
  historyHandle,
  localDayKey,
  parseHistoryGroupId,
  relativeDay,
} from '@/lib/v3/history'
import { isUmamiEventName } from '@/lib/v3/umami'

/** « Votre historique » (H1) : les règles pures partagées par la route et l'écran. */

describe('curseurs', () => {
  it('aller-retour, base64url sans padding ni « -- » interdits par les filtres d’URL', () => {
    const cursor = encodeHistoryCursor('2026-11-13T10:42:01.123456Z', 'h:42')
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeHistoryCursor(cursor)).toEqual({ v: 1, at: '2026-11-13T10:42:01.123456Z', k: 'h:42' })
  })

  it('illisible, autre forme, date pas à la microseconde UTC : null', () => {
    expect(decodeHistoryCursor('pas=un=curseur')).toBeNull()
    expect(decodeHistoryCursor(Buffer.from('{"v":2,"at":"x","k":"y"}').toString('base64url'))).toBeNull()
    expect(decodeHistoryCursor(Buffer.from(JSON.stringify({ v: 1, at: '13/11/2026', k: 'h:1' })).toString('base64url'))).toBeNull()
  })

  it('le curseur d’un groupe ne sert que pour ce groupe', () => {
    const cursor = encodeHistoryGroupCursor('job:11111111-1111-4111-8111-111111111111', '42')
    expect(decodeHistoryGroupCursor(cursor, 'job:11111111-1111-4111-8111-111111111111')).toEqual({ v: 1, g: 'job:11111111-1111-4111-8111-111111111111', k: '42' })
    expect(decodeHistoryGroupCursor(cursor, 'legacy:bluesky:2026-06-03')).toBeNull()
  })
})

describe('groupes', () => {
  it('un job ou les suivis d’un jour et d’un réseau', () => {
    expect(parseHistoryGroupId('job:11111111-1111-4111-8111-111111111111')).toEqual({ kind: 'job', jobId: '11111111-1111-4111-8111-111111111111' })
    expect(parseHistoryGroupId('legacy:mastodon:2026-06-03')).toEqual({ kind: 'legacy', network: 'mastodon', day: '2026-06-03' })
  })

  it('le reste est refusé', () => {
    for (const value of ['job:pas-un-uuid', 'legacy:twitter:2026-06-03', 'legacy:bluesky:2026-02-30', 'legacy:bluesky:2026-6-3', 'x:1', '']) {
      expect(parseHistoryGroupId(value)).toBeNull()
    }
  })
})

describe('filtres et suivis', () => {
  it('« Tout » = les cinq catégories ; un filtre = la sienne', () => {
    expect(historyCategories('all')).toEqual(['consents', 'follows', 'posts', 'accounts', 'reports'])
    expect(historyCategories('reports')).toEqual(['reports'])
  })

  it('un nom Umami par filtre, tous dans la liste fermée', () => {
    for (const filter of HISTORY_FILTERS) expect(isUmamiEventName(HISTORY_FILTER_EVENTS[filter])).toBe(true)
    for (const name of ['settings_history_open', 'history_group_open', 'history_post_open_click', 'history_load_retry']) {
      expect(isUmamiEventName(name)).toBe(true)
    }
  })

  it('l’app au nom de la personne : reconnexion automatique et prospective seulement', () => {
    expect(followedByApp('automatic_reconnect')).toBe(true)
    expect(followedByApp('prospective')).toBe(true)
    for (const trigger of ['relations', 'feed', 'search', 'map']) expect(followedByApp(trigger)).toBe(false)
  })

  it('pseudo@instance pour Mastodon', () => {
    expect(historyHandle('alice', 'https://piaille.fr')).toBe('alice@piaille.fr')
    expect(historyHandle('@alice@mamot.fr', 'piaille.fr')).toBe('alice@mamot.fr')
    expect(historyHandle('alice.bsky.social', null)).toBe('alice.bsky.social')
  })
})

describe('l’écran : par jour', () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 0).toISOString()

  it('regroupe par jour local, dans l’ordre reçu', () => {
    const entries = [{ key: 'a', at: at(13, 18) }, { key: 'b', at: at(13, 9) }, { key: 'c', at: at(12, 23) }]
    expect(groupHistoryByDay(entries).map((group) => [group.day, group.entries.map((entry) => entry.key)])).toEqual([
      ['2026-11-13', ['a', 'b']],
      ['2026-11-12', ['c']],
    ])
  })

  it('aujourd’hui, hier, sinon une date', () => {
    const now = new Date(2026, 10, 13, 12)
    expect(relativeDay(localDayKey(now), now)).toBe('today')
    expect(relativeDay('2026-11-12', now)).toBe('yesterday')
    expect(relativeDay('2026-11-10', now)).toBeNull()
  })

  it('une page de plus n’ajoute pas une entrée déjà là', () => {
    expect(appendHistoryPage([{ key: 'a' }, { key: 'b' }], [{ key: 'b' }, { key: 'c' }]).map((entry) => entry.key)).toEqual(['a', 'b', 'c'])
  })
})
