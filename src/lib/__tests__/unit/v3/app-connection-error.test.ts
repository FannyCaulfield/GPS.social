import { describe, expect, it } from 'vitest'
import { appConnectionErrorPath, parseAppConnectionError } from '@/lib/v3/appConnectionError'

/** L'échec d'une connexion partie de l'app : `/app/error` plutôt que l'écran de l'onboarding (05/11). */

describe('/app/error', () => {
  it('l’adresse porte l’écran de départ, le code et le réseau', () => {
    expect(appConnectionErrorPath({ code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'twitter', from: 'settings' }))
      .toBe('/app/error?from=settings&error=ERR_AUTH_ACCOUNT_ALREADY_LINKED&network=twitter')
    expect(appConnectionErrorPath({ code: 'ERR_AUTH_DENIED', network: null, from: 'feed' })).toBe('/app/error?from=feed&error=ERR_AUTH_DENIED')
  })

  it('aller-retour : ce qui part revient', () => {
    const failure = { code: 'ERR_SRV_RATE_LIMITED', network: 'bluesky', from: 'relations' } as const
    const query = Object.fromEntries(new URLSearchParams(appConnectionErrorPath(failure).split('?')[1]))
    expect(parseAppConnectionError(query)).toEqual(failure)
  })

  it('paramètres inconnus : ERR_SRV_INTERNAL, aucun réseau, retour aux Réglages', () => {
    expect(parseAppConnectionError({ error: 'ERR_NOPE', network: 'myspace', from: 'ailleurs' }))
      .toEqual({ code: 'ERR_SRV_INTERNAL', network: null, from: 'settings' })
    expect(parseAppConnectionError({})).toEqual({ code: 'ERR_SRV_INTERNAL', network: null, from: 'settings' })
  })

  it('un paramètre répété : le premier', () => {
    expect(parseAppConnectionError({ error: ['ERR_AUTH_DENIED', 'ERR_SRV_INTERNAL'], from: ['search'] }).code).toBe('ERR_AUTH_DENIED')
  })
})
