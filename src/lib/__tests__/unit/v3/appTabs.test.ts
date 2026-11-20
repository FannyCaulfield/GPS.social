import { describe, expect, it } from 'vitest'
import { APP_TABS, tabForPath } from '@/lib/v3/appTabs'

describe('tabForPath', () => {
  it.each([
    ['/app', 'map'],
    ['/app/', 'map'],
    ['/fr/app', 'map'],
    ['/app/communaute', 'map'],
    ['/fr/app/communaute', 'map'],
    ['/app/search', 'map'],
    ['/en/app/search/', 'map'],
    ['/app/network', 'network'],
    ['/en/app/feed', 'feed'],
    ['/app/settings', 'settings'],
    ['/app/settings/accounts', 'settings'],
  ] as const)('%s → %s', (pathname, tab) => {
    expect(tabForPath(pathname)).toBe(tab)
  })

  it.each(['/app/unknown', '/app/searching', '/app/communautes', '/settings', '/fr/settings', '/application', '/landing', '/', '', null, undefined])(
    'hors onglet → null : %s',
    (pathname) => {
      expect(tabForPath(pathname)).toBeNull()
    },
  )

  it('ordre de la maquette', () => {
    expect(APP_TABS.map((tab) => tab.href)).toEqual(['/app/communaute', '/app/network', '/app/feed', '/app/settings'])
  })
})
