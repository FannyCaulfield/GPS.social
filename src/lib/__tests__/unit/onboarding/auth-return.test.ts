import { describe, expect, it } from 'vitest'
import { authReturnTarget, type AuthReturnPage } from '@/lib/onboarding/authReturn'
import { authErrorToCode } from '@/lib/onboarding/pendingConnection'
import { offersRetry } from '@/lib/client-errors'

/**
 * `/auth/error` et `/auth/signin` deviennent des aiguillages v3 (PROMPT_erreurs_connexion_v3, 16/11) :
 * avec ou sans marqueur, avec ou sans session, membre ou non, pour chaque code
 * que NextAuth ou nos callbacks y posent.
 */

const AUTH_ERRORS = [
  'TwitterAccountAlreadyLinked',
  'BlueskyAccountAlreadyLinked',
  'MastodonAccountAlreadyLinked',
  'FediverseAccountAlreadyLinked',
  'YouTubeAccountAlreadyLinked',
  'LinkedInAccountAlreadyLinked',
  'LinkRequiresAccount',
  'OAuthCallbackError',
  'AccessDenied',
  'Configuration',
  'RateLimit',
  'MastodonRateLimit',
  'MastodonInstanceUnreachable',
  null,
] as const

const PAGES: AuthReturnPage[] = ['error', 'signin']
const USERS = {
  'sans session': null,
  'session sans has_onboarded': { has_onboarded: false },
  membre: { has_onboarded: true },
} as const

describe('authReturnTarget', () => {
  describe('1. avec marqueur : la page de retour de la connexion, quel que soit le reste', () => {
    for (const page of PAGES) {
      for (const authError of AUTH_ERRORS) {
        for (const [label, user] of Object.entries(USERS)) {
          it(`${page} · ${authError ?? '(sans error)'} · ${label}`, () => {
            expect(authReturnTarget({ page, authError, pendingNetwork: 'linkedin', user })).toBe(
              `/onboarding/upload?network=linkedin&error=${authErrorToCode(authError)}`,
            )
          })
        }
      }
    }

    it('exemple : refus d’autorisation LinkedIn', () => {
      expect(authReturnTarget({ page: 'signin', authError: 'OAuthCallbackError', pendingNetwork: 'linkedin', user: null }))
        .toBe('/onboarding/upload?network=linkedin&error=ERR_AUTH_DENIED')
    })
  })

  describe('2a. sans marqueur, membre : /app/error, retour aux Réglages', () => {
    for (const page of PAGES) {
      for (const authError of AUTH_ERRORS) {
        if (page === 'signin' && authError === null) continue
        it(`${page} · ${authError ?? '(sans error)'}`, () => {
          expect(authReturnTarget({ page, authError, pendingNetwork: null, user: USERS.membre })).toBe(
            `/app/error?from=settings&error=${authErrorToCode(authError)}`,
          )
        })
      }
    }
  })

  describe('2b. sans marqueur, non membre ou sans session : l’écran d’erreur de l’onboarding, sans réseau', () => {
    for (const page of PAGES) {
      for (const authError of AUTH_ERRORS) {
        if (page === 'signin' && authError === null) continue
        for (const label of ['sans session', 'session sans has_onboarded'] as const) {
          it(`${page} · ${authError ?? '(sans error)'} · ${label}`, () => {
            expect(authReturnTarget({ page, authError, pendingNetwork: null, user: USERS[label] })).toBe(
              `/onboarding/upload?error=${authErrorToCode(authError)}`,
            )
          })
        }
      }
    }

    it('exemple : compte X déjà lié à un autre membre, sans session', () => {
      expect(authReturnTarget({ page: 'error', authError: 'TwitterAccountAlreadyLinked', pendingNetwork: null, user: null }))
        .toBe('/onboarding/upload?error=ERR_AUTH_ACCOUNT_ALREADY_LINKED')
    })
  })

  describe('2c. /auth/signin sans error : v3EntryTarget', () => {
    it.each([
      ['sans session', null, '/landing'],
      ['session sans has_onboarded', { has_onboarded: false }, '/onboarding/network'],
      ['membre', { has_onboarded: true }, '/app'],
    ] as const)('%s → %s', (_label, user, path) => {
      expect(authReturnTarget({ page: 'signin', authError: null, pendingNetwork: null, user })).toBe(path)
    })
  })
})

describe('offersRetry : jamais de « Réessayer » sur ERR_SRV_INTERNAL', () => {
  it.each([
    ['ERR_SRV_INTERNAL', false],
    ['ERR_SRV_RATE_LIMITED', true],
    ['ERR_SRV_UNAVAILABLE', true],
    ['ERR_NET_OFFLINE', true],
    ['ERR_AUTH_DENIED', false],
    ['ERR_AUTH_ACCOUNT_ALREADY_LINKED', false],
  ] as const)('%s → %s', (code, expected) => expect(offersRetry(code)).toBe(expected))
})
