import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setUmamiPanelData, setUmamiScreenData, trackUmami, trackUmamiAt } from '@/lib/v3/umami'

// Environnement `node` : un faux `window` avec l'adresse courante et le script Umami.
const track = vi.fn()
let pathname = '/fr/app/feed'

beforeEach(() => {
  pathname = '/fr/app/feed'
  vi.stubGlobal('window', { location: { get pathname() { return pathname } }, umami: { track } })
})

afterEach(() => {
  setUmamiScreenData(null)
  setUmamiPanelData(null)
  track.mockReset()
  vi.unstubAllGlobals()
})

describe('le feed regardé joint aux événements (setUmamiScreenData)', () => {
  it('joint `viewing` à un événement de la page, les données de l’événement l’emportent', () => {
    setUmamiScreenData({ viewing: 'community', viewing_community: 3 })
    trackUmami('feed_post_open', { network: 'bluesky' })
    expect(track).toHaveBeenCalledWith('feed_post_open', { viewing: 'community', viewing_community: 3, network: 'bluesky' })
  })

  it('rien sur une autre page, même si l’écran ne l’a pas encore effacé', () => {
    setUmamiScreenData({ viewing: 'global' })
    pathname = '/fr/app/network'
    trackUmami('relations_profile_open')
    expect(track).toHaveBeenCalledWith('relations_profile_open', undefined)
  })

  it('jamais sur le temps passé, qui couvre toute la visite', () => {
    setUmamiScreenData({ viewing: 'personal' })
    trackUmamiAt('/fr/app/feed', 'feed_page_time', { seconds: 12, range: '2_10-30s' })
    const payload = track.mock.calls[0][0]({ website: 'w' })
    expect(payload).toEqual({ website: 'w', url: '/fr/app/feed', name: 'feed_page_time', data: { seconds: 12, range: '2_10-30s' } })
  })

  it('une sortie rattachée à la page du feed le reçoit, même depuis la page suivante', () => {
    setUmamiScreenData({ viewing: 'global' })
    pathname = '/fr/app/network'
    trackUmamiAt('/fr/app/feed', 'feed_end_exit', { feed: 'global', via: 'leave' })
    expect(track.mock.calls[0][0]({}).data).toEqual({ viewing: 'global', feed: 'global', via: 'leave' })
  })
})

describe('l’accueil desktop : la carte et le feed du panneau sur la même page (DK1)', () => {
  it('les événements `feed_*` reçoivent le feed regardé, les autres ce que montre la carte', () => {
    pathname = '/fr/app/communaute'
    setUmamiScreenData({ viewing: 'map' })
    setUmamiPanelData({ viewing: 'community', viewing_community: 2 })
    trackUmami('feed_post_open', { network: 'bluesky' })
    trackUmami('map_community_open', { community: 4 })
    expect(track).toHaveBeenNthCalledWith(1, 'feed_post_open', { viewing: 'community', viewing_community: 2, network: 'bluesky' })
    expect(track).toHaveBeenNthCalledWith(2, 'map_community_open', { viewing: 'map', community: 4 })
  })

  it('le panneau sur une autre page ne compte pas ; sans panneau, le feed garde ses données', () => {
    pathname = '/fr/app/communaute'
    setUmamiPanelData({ viewing: 'global' })
    pathname = '/fr/app/feed'
    setUmamiScreenData({ viewing: 'personal' })
    trackUmami('feed_post_open', { network: 'mastodon' })
    expect(track).toHaveBeenCalledWith('feed_post_open', { viewing: 'personal', network: 'mastodon' })
  })

  it('jamais sur le temps passé', () => {
    pathname = '/fr/app/communaute'
    setUmamiPanelData({ viewing: 'global' })
    trackUmami('feed_personal_time', { seconds: 3 })
    expect(track).toHaveBeenCalledWith('feed_personal_time', { viewing: 'global', seconds: 3 })
    track.mockReset()
    trackUmami('community_page_time', { seconds: 3, range: '1_0-10s' })
    expect(track).toHaveBeenCalledWith('community_page_time', { seconds: 3, range: '1_0-10s' })
  })
})

describe('error_shown (toute erreur affichée)', () => {
  it('compte une erreur une fois, même montrée deux fois de suite sur la page', async () => {
    const { trackErrorShown } = await import('@/lib/v3/umami')
    pathname = '/fr/app/search'
    trackErrorShown('ERR_SRV_UNAVAILABLE')
    trackErrorShown('ERR_SRV_UNAVAILABLE')
    expect(track.mock.calls.filter(([name]) => name === 'error_shown')).toHaveLength(1)
    expect(track).toHaveBeenCalledWith('error_shown', { code: 'ERR_SRV_UNAVAILABLE' })
    // Une autre erreur, ou la même ailleurs, compte.
    trackErrorShown('ERR_SEARCH_PROFILE_QUOTA')
    pathname = '/fr/app/feed'
    trackErrorShown('ERR_SRV_UNAVAILABLE')
    expect(track.mock.calls.filter(([name]) => name === 'error_shown')).toHaveLength(3)
  })

  it('ne mesure rien sur les vitrines /dev/', async () => {
    const { trackErrorShown } = await import('@/lib/v3/umami')
    pathname = '/fr/dev/components'
    trackErrorShown('ERR_SRV_INTERNAL')
    expect(track).not.toHaveBeenCalled()
  })
})

describe('error_shown : la route de l’API en échec', () => {
  it('garde le chemin seul, jamais la saisie, et masque les identifiants', async () => {
    const { apiRouteOf } = await import('@/lib/v3/umami')
    expect(apiRouteOf('/api/search?list=all&q=marie')).toBe('/api/search')
    expect(apiRouteOf('/api/search/profile?id=i:9b1d8c2e-1111-2222-3333-444455556666')).toBe('/api/search/profile')
    expect(apiRouteOf('/api/follow-jobs/9b1d8c2e-1111-2222-3333-444455556666')).toBe('/api/follow-jobs/:id')
    expect(apiRouteOf('/api/unfollow/12345')).toBe('/api/unfollow/:id')
    expect(apiRouteOf('https://cdn.bsky.app/img/x.jpg')).toBeNull()
  })

  it('joint la route notée par l’appel qui a échoué', async () => {
    const { rememberFailedRoute, trackErrorShown } = await import('@/lib/v3/umami')
    pathname = '/fr/app/network'
    rememberFailedRoute('ERR_JOB_NOT_FOUND', '/api/follow-jobs/9b1d8c2e-1111-2222-3333-444455556666')
    trackErrorShown('ERR_JOB_NOT_FOUND')
    expect(track).toHaveBeenCalledWith('error_shown', { code: 'ERR_JOB_NOT_FOUND', route: '/api/follow-jobs/:id' })
  })
})
