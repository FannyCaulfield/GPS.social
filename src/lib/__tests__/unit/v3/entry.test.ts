import { describe, expect, it } from 'vitest'
import { callbackExit, linkedBeforeConnection, v3EntryTarget } from '@/lib/v3/entry'

describe('v3EntryTarget', () => {
  it.each([null, undefined])('pas de session (%s) → Landing', (user) => {
    expect(v3EntryTarget(user)).toBe('/landing')
  })

  it('has_onboarded → /app', () => {
    expect(v3EntryTarget({ has_onboarded: true })).toBe('/app')
  })

  it.each([false, null, undefined])('has_onboarded = %s → choix du réseau', (has_onboarded) => {
    expect(v3EntryTarget({ has_onboarded })).toBe('/onboarding/network')
  })
})

describe('membre qui revient par la connexion (03/11)', () => {
  const NOW = Date.parse('2026-11-03T12:00:00Z')
  const LONG_AGO = '2026-09-01T10:00:00Z'
  const JUST_NOW = '2026-11-03T11:59:30Z'

  it('le compte de la connexion était-il lié avant elle ?', () => {
    expect(linkedBeforeConnection(LONG_AGO, NOW)).toBe(true)
    expect(linkedBeforeConnection(new Date(LONG_AGO), NOW)).toBe(true)
    // Lié par cette connexion (créé il y a 30 s) : pas avant.
    expect(linkedBeforeConnection(JUST_NOW, NOW)).toBe(false)
    expect(linkedBeforeConnection(null, NOW)).toBe(false)
    expect(linkedBeforeConnection('pas une date', NOW)).toBe(false)
  })

  it.each(['twitter', 'bluesky', 'mastodon'])('un membre qui revient (%s) → /app', () => {
    const user = { has_onboarded: true }
    expect(v3EntryTarget(user, { linkedBefore: linkedBeforeConnection(LONG_AGO, NOW) })).toBe('/app')
  })

  it('un nouveau (réseau jamais lié : nouvel utilisateur) → reste sur la page de retour', () => {
    expect(v3EntryTarget({ has_onboarded: false }, { linkedBefore: linkedBeforeConnection(JUST_NOW, NOW) })).toBe('/onboarding/upload')
  })

  it('un nouveau qui ajoute un réseau pendant l’onboarding (déjà un réseau récupéré) → reste dans l’onboarding', () => {
    expect(v3EntryTarget({ has_onboarded: true }, { linkedBefore: linkedBeforeConnection(JUST_NOW, NOW) })).toBe('/onboarding/upload')
  })

  it('un membre sans has_onboarded (aucun réseau récupéré) → le parcours est gardé', () => {
    expect(v3EntryTarget({ has_onboarded: false }, { linkedBefore: true })).toBe('/onboarding/upload')
  })

  it('sans session → Landing, même au retour d’une connexion', () => {
    expect(v3EntryTarget(null, { linkedBefore: true })).toBe('/landing')
  })
})

describe('callbackExit : la page de retour part-elle sans s’afficher ?', () => {
  it('marqueurs pas encore lus → on attend', () => {
    expect(callbackExit({ returnTarget: undefined, justConnected: true, sync: true, memberReturn: true })).toBeUndefined()
    expect(callbackExit({ returnTarget: null, justConnected: undefined, sync: true, memberReturn: true })).toBeUndefined()
  })

  it('membre qui revient, connexion qui vient de revenir → /app (sans ?from=onboarding)', () => {
    expect(callbackExit({ returnTarget: null, justConnected: true, sync: true, memberReturn: true })).toBe('/app')
    // X : pas de sync, droit sur /app aussi.
    expect(callbackExit({ returnTarget: null, justConnected: true, sync: false, memberReturn: true })).toBe('/app')
  })

  it('rechargement de la page (plus de marqueur de connexion) → on reste', () => {
    expect(callbackExit({ returnTarget: null, justConnected: false, sync: true, memberReturn: true })).toBeNull()
  })

  it('nouveau → on reste (l’onboarding d’aujourd’hui)', () => {
    expect(callbackExit({ returnTarget: null, justConnected: true, sync: true, memberReturn: false })).toBeNull()
  })

  it('détour depuis l’app : un réseau récupéré par API repart aussitôt, une archive reste', () => {
    expect(callbackExit({ returnTarget: 'settings', justConnected: true, sync: true, memberReturn: true })).toBe('/app')
    expect(callbackExit({ returnTarget: 'relations', justConnected: true, sync: true, memberReturn: false })).toBe('/app/network')
    expect(callbackExit({ returnTarget: 'settings', justConnected: true, sync: false, memberReturn: true })).toBeNull()
  })
})
