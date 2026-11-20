import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isOnboardingCallbackPath, onboardingCallbackUrl, onboardingConnectionErrorPath } from '@/lib/onboarding/callback'
import {
  authErrorToCode,
  clearPendingConnection,
  markPendingConnection,
  takePendingConnection,
} from '@/lib/onboarding/pendingConnection'

/**
 * Retour d'une connexion de l'onboarding v3 : URL de retour (`?network=`) et renvoi des erreurs
 * NextAuth vers cette page (marqueur en sessionStorage).
 */

function installSessionStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  })
  return store
}

describe('onboardingCallbackUrl / isOnboardingCallbackPath', () => {
  it('pose le réseau en paramètre', () => {
    expect(onboardingCallbackUrl('fr', 'twitter')).toBe('/fr/onboarding/upload?network=twitter')
    expect(onboardingCallbackUrl('en')).toBe('/en/onboarding/upload')
  })

  it.each(['/fr/onboarding/upload', '/fr/onboarding/upload?network=bluesky', '/en/onboarding/upload?network=eurosky'])(
    'accepte %s',
    (path) => expect(isOnboardingCallbackPath(path)).toBe(true),
  )

  it.each([
    '/fr/onboarding/upload?network=bluesky&next=https://evil.example',
    '/fr/onboarding/upload?redirect=x',
    '/fr/onboarding/upload?network=BLUESKY',
    '//evil.example/fr/onboarding/upload',
    'https://evil.example/fr/onboarding/upload',
    '/fr/onboarding/upload/../x',
    // Ancienne cible (avant le 22/09) : plus honorée.
    '/fr/landing/upload?network=bluesky',
    '/fr/reconnect',
    null,
  ])('refuse %s', (path) => expect(isOnboardingCallbackPath(path)).toBe(false))

  it('onboardingConnectionErrorPath : sans locale, réseau facultatif', () => {
    expect(onboardingConnectionErrorPath('ERR_AUTH_DENIED', 'linkedin')).toBe('/onboarding/upload?network=linkedin&error=ERR_AUTH_DENIED')
    expect(onboardingConnectionErrorPath('ERR_SRV_INTERNAL', null)).toBe('/onboarding/upload?error=ERR_SRV_INTERNAL')
  })
})

describe('authErrorToCode', () => {
  it.each([
    ['TwitterAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['LinkedInAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['BlueskyAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['MastodonAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['FediverseAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['YouTubeAccountAlreadyLinked', 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'],
    ['MastodonRateLimit', 'ERR_SRV_RATE_LIMITED'],
    ['MastodonInstanceUnreachable', 'ERR_MASTO_INSTANCE_UNREACHABLE'],
    ['OAuthCallbackError', 'ERR_AUTH_DENIED'],
    ['LinkRequiresAccount', 'ERR_AUTH_REQUIRED'],
    ['RateLimit', 'ERR_SRV_RATE_LIMITED'],
    ['AccessDenied', 'ERR_SRV_INTERNAL'],
    ['Configuration', 'ERR_SRV_INTERNAL'],
    ['n’importe quoi', 'ERR_SRV_INTERNAL'],
    [null, 'ERR_SRV_INTERNAL'],
  ])('%s → %s', (input, code) => expect(authErrorToCode(input)).toBe(code))
})

describe('takePendingConnection', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = installSessionStorage()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('sans connexion v3 en attente : null', () => {
    expect(takePendingConnection()).toBeNull()
  })

  it('rend le réseau de la connexion en attente, puis consomme le marqueur', () => {
    markPendingConnection('linkedin')
    expect(takePendingConnection()).toBe('linkedin')
    expect(store.size).toBe(0)
    expect(takePendingConnection()).toBeNull()
  })

  it('ignore un marqueur de plus de 15 minutes', () => {
    vi.useFakeTimers()
    markPendingConnection('twitter')
    vi.advanceTimersByTime(16 * 60 * 1000)
    expect(takePendingConnection()).toBeNull()
  })

  it('ignore un marqueur au réseau inconnu', () => {
    store.set('op.v3.pendingConnection', JSON.stringify({ network: 'myspace', startedAt: Date.now() }))
    expect(takePendingConnection()).toBeNull()
  })

  it('clearPendingConnection efface le marqueur', () => {
    markPendingConnection('twitter')
    clearPendingConnection()
    expect(takePendingConnection()).toBeNull()
  })

  it('stockage indisponible : aucun renvoi, aucune exception', () => {
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: () => {
          throw new Error('SecurityError')
        },
        setItem: () => {
          throw new Error('SecurityError')
        },
        removeItem: () => {
          throw new Error('SecurityError')
        },
      },
    })
    expect(() => markPendingConnection('twitter')).not.toThrow()
    expect(takePendingConnection()).toBeNull()
  })
})
