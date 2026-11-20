import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiRequest } from '@/lib/v3/apiRequest'
import { postNewsletterConsents, updateNewsletterConsent } from '@/lib/services/newsletterService'
import { fetchGraphNameVisible, setGraphNameVisible, unlinkAccount } from '@/lib/services/settingsService'
import { accountHandle, settingsConnectsDirectly, settingsNetworkRows } from '@/lib/v3/settingsNetworks'
import { resolveTheme } from '@/lib/v3/theme'
import { appReturnPath, clearAppReturn, markAppReturn, readAppReturn } from '@/lib/v3/appReturn'

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('apiRequest', () => {
  it('succès → data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { success: true })))
    expect(await apiRequest('/x')).toEqual({ ok: true, data: { success: true } })
  })

  it('erreur avec code connu → ce code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(400, { error: 'x', code: 'ERR_AUTH_LAST_ACCOUNT' })))
    expect(await apiRequest('/x')).toEqual({ ok: false, code: 'ERR_AUTH_LAST_ACCOUNT' })
  })

  it('erreur sans code connu → ERR_SRV_INTERNAL', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500, { error: 'boom', code: 'ERR_INVENTED' })))
    expect(await apiRequest('/x')).toEqual({ ok: false, code: 'ERR_SRV_INTERNAL' })
  })

  it('réseau coupé → ERR_NET_OFFLINE', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await apiRequest('/x')).toEqual({ ok: false, code: 'ERR_NET_OFFLINE' })
  })

  it('corps JSON → Content-Type posé', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    await apiRequest('/x', { method: 'POST', body: '{}' })
    expect(fetchMock).toHaveBeenCalledWith('/x', expect.objectContaining({ headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }))
  })
})

describe('newsletterService', () => {
  it('postNewsletterConsents rend le code ; la version booléenne rend false', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(400, { code: 'ERR_USER_EMAIL_INVALID' })))
    expect(await postNewsletterConsents([{ type: 'email_newsletter', value: true }], 'a@b.c')).toEqual({ ok: false, code: 'ERR_USER_EMAIL_INVALID' })
    expect(await updateNewsletterConsent({ type: 'email_newsletter', value: true })).toBe(false)
  })

  it('email ajouté seulement s’il a l’air d’un email', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    await postNewsletterConsents([{ type: 'oep_newsletter', value: true }], 'pas-un-email')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ consents: [{ type: 'oep_newsletter', value: true }] })
    await postNewsletterConsents([{ type: 'oep_newsletter', value: true }], ' a@b.c ')
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).email).toBe('a@b.c')
  })
})

describe('settingsService', () => {
  it('unlink : POST du provider', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    expect((await unlinkAccount('linkedin')).ok).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/unlink')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ provider: 'linkedin' })
  })

  it('nom sur le graphe : seul all_consent vaut visible', async () => {
    for (const [level, visible] of [['all_consent', true], ['no_consent', false], ['only_to_followers_of_followers', false]] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { success: true, consent_level: level })))
      expect(await fetchGraphNameVisible()).toEqual({ ok: true, data: visible })
    }
  })

  it('nom sur le graphe : écrit all_consent / no_consent', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    await setGraphNameVisible(false)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ consent_level: 'no_consent' })
    // Rafraîchissement du cache des labels, sans l'attendre.
    expect(fetchMock.mock.calls[1][0]).toBe('/api/graph/refresh-labels-cache')
  })
})

describe('settingsNetworkRows', () => {
  it('rien de lié : les 7 réseaux, ordre de la maquette, tous à ajouter', () => {
    expect(settingsNetworkRows([]).map((row) => [row.id, row.linked])).toEqual([
      ['twitter', false], ['bluesky', false], ['eurosky', false], ['mastodon', false],
      ['fediverse', false], ['linkedin', false], ['youtube', false],
    ])
  })

  it('Eurosky lié : ligne Eurosky, pas de ligne Bluesky', () => {
    const rows = settingsNetworkRows(['eurosky'])
    expect(rows.find((row) => row.id === 'eurosky')).toEqual({ id: 'eurosky', provider: 'bluesky', linked: true })
    expect(rows.some((row) => row.id === 'bluesky')).toBe(false)
  })

  it('Fediverse lié : délié par le provider mastodon, pas de ligne Mastodon', () => {
    const rows = settingsNetworkRows(['fediverse', 'twitter'])
    expect(rows.find((row) => row.id === 'fediverse')).toEqual({ id: 'fediverse', provider: 'mastodon', linked: true })
    expect(rows.some((row) => row.id === 'mastodon')).toBe(false)
    expect(rows[0]).toEqual({ id: 'twitter', provider: 'twitter', linked: true })
  })
})

describe('accountHandle', () => {
  it('X et Bluesky : @pseudo, sans doubler le @', () => {
    expect(accountHandle({ provider: 'twitter', username: 'flora_fgd' })).toBe('@flora_fgd')
    expect(accountHandle({ provider: 'bluesky', username: '@flora.bsky.social' })).toBe('@flora.bsky.social')
  })

  it('Mastodon / Fediverse : @pseudo@instance, l’origine réduite à l’hôte', () => {
    expect(accountHandle({ provider: 'mastodon', username: 'flora', instance: 'https://Piaille.fr/' })).toBe('@flora@piaille.fr')
    expect(accountHandle({ provider: 'mastodon', username: 'flora', instance: null })).toBe('@flora')
    expect(accountHandle({ provider: 'mastodon', username: 'flora@piaille.fr', instance: 'piaille.fr' })).toBe('@flora@piaille.fr')
  })

  it('YouTube, LinkedIn : le nom tel quel', () => {
    expect(accountHandle({ provider: 'youtube', username: 'Flora F.' })).toBe('Flora F.')
  })

  it('pas de nom → null', () => {
    expect(accountHandle({ provider: 'linkedin', username: null })).toBeNull()
    expect(accountHandle({ provider: 'twitter', username: '  ' })).toBeNull()
  })
})

describe('resolveTheme', () => {
  it('le choix gardé l’emporte sur le système', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
  it('sans choix : le système', () => {
    expect(resolveTheme(null, true)).toBe('dark')
    expect(resolveTheme(null, false)).toBe('light')
  })
})

describe('appReturn (ex-settingsReturn)', () => {
  let store: Map<string, string>
  function stubSessionStorage() {
    store = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
    })
  }

  it('posé → la cible ; effacé → null', () => {
    stubSessionStorage()
    expect(readAppReturn()).toBeNull()
    markAppReturn('settings')
    expect(readAppReturn()).toBe('settings')
    markAppReturn('relations')
    expect(readAppReturn()).toBe('relations')
    markAppReturn('feed')
    expect(readAppReturn()).toBe('feed')
    clearAppReturn()
    expect(readAppReturn()).toBeNull()
  })

  it('chemin de retour de chaque cible', () => {
    expect(appReturnPath('settings')).toBe('/app/settings')
    expect(appReturnPath('relations')).toBe('/app/network')
    expect(appReturnPath('feed')).toBe('/app/feed')
  })

  it('expire après 30 min', () => {
    stubSessionStorage()
    const now = Date.now()
    markAppReturn('relations', now)
    expect(readAppReturn(now + 29 * 60_000)).toBe('relations')
    expect(readAppReturn(now + 31 * 60_000)).toBeNull()
  })

  it('ancien marqueur op.v3.returnToSettings encore lu (détour en cours au déploiement), effacé avec le nouveau', () => {
    stubSessionStorage()
    store.set('op.v3.returnToSettings', String(Date.now()))
    expect(readAppReturn()).toBe('settings')
    clearAppReturn()
    expect(store.size).toBe(0)
  })

  it('marqueur illisible ou cible inconnue → null', () => {
    stubSessionStorage()
    store.set('op.v3.returnTo', 'pas du json')
    expect(readAppReturn()).toBeNull()
    store.set('op.v3.returnTo', JSON.stringify({ target: 'ailleurs', at: Date.now() }))
    expect(readAppReturn()).toBeNull()
  })

  it('stockage bloqué → null, sans exception', () => {
    vi.stubGlobal('window', {})
    expect(() => markAppReturn('settings')).not.toThrow()
    expect(readAppReturn()).toBeNull()
  })
})

describe('« + Connecter » des Réglages (05/11)', () => {
  it('X, LinkedIn, YouTube : directement chez le fournisseur', () => {
    expect(settingsConnectsDirectly('twitter')).toBe(true)
    expect(settingsConnectsDirectly('linkedin')).toBe(true)
    expect(settingsConnectsDirectly('youtube')).toBe(true)
  })

  it('Bluesky, Eurosky, Mastodon, Fediverse : le choix du réseau et sa sheet de saisie', () => {
    expect(settingsConnectsDirectly('bluesky')).toBe(false)
    expect(settingsConnectsDirectly('eurosky')).toBe(false)
    expect(settingsConnectsDirectly('mastodon')).toBe(false)
    expect(settingsConnectsDirectly('fediverse')).toBe(false)
  })
})
