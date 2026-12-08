import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

import logger from '@/lib/log_utils'
import { Auth } from '@auth/core'
import MastodonProvider from '@auth/core/providers/mastodon'
import { CallbackRouteError, InvalidCheck, OAuthCallbackError } from '@auth/core/errors'
import { authRequestContext, createAuthLogger, mastodonInstanceFromUrl } from '@/lib/auth/authjs-logger'

const logError = vi.mocked(logger.logError)
const logWarning = vi.mocked(logger.logWarning)

beforeEach(() => {
  logError.mockClear()
  logWarning.mockClear()
})

describe('authRequestContext', () => {
  it("lit l'étape et le réseau dans le chemin", () => {
    expect(authRequestContext('https://gps.social/api/auth/callback/mastodon?code=x&state=y'))
      .toEqual({ action: 'callback', provider: 'mastodon' })
    expect(authRequestContext('https://gps.social/api/auth/signin/twitter'))
      .toEqual({ action: 'signin', provider: 'twitter' })
    expect(authRequestContext('https://gps.social/api/auth/session'))
      .toEqual({ action: 'session', provider: null })
  })

  it("garde l'instance Mastodon donnée", () => {
    expect(authRequestContext('https://gps.social/api/auth/callback/mastodon', 'piaille.fr'))
      .toEqual({ action: 'callback', provider: 'mastodon', instance: 'piaille.fr' })
  })

  it('rend des null hors des routes NextAuth ou sans URL', () => {
    expect(authRequestContext('https://gps.social/app')).toEqual({ action: null, provider: null })
    expect(authRequestContext(undefined)).toEqual({ action: null, provider: null })
    expect(authRequestContext('pas une url')).toEqual({ action: null, provider: null })
  })
})

describe('mastodonInstanceFromUrl', () => {
  it("rend l'instance du départ, en minuscules", () => {
    expect(mastodonInstanceFromUrl('https://gps.social/api/auth/signin/mastodon?instance=Piaille.FR')).toBe('piaille.fr')
  })
  it("rend null pour un nom d'hôte invalide ou absent", () => {
    expect(mastodonInstanceFromUrl('https://gps.social/api/auth/signin/mastodon?instance=a%20b')).toBeNull()
    expect(mastodonInstanceFromUrl('https://gps.social/api/auth/signin/mastodon')).toBeNull()
  })
})

describe('createAuthLogger', () => {
  const context = { action: 'callback', provider: 'mastodon', instance: 'piaille.fr' }

  it('InvalidCheck : avertissement, avec la raison du cookie refusé', () => {
    const error = new InvalidCheck('pkceCodeVerifier value could not be parsed', {
      cause: new InvalidCheck('pkceCodeVerifier cookie was missing'),
    })
    createAuthLogger(context).error(error)
    expect(logError).not.toHaveBeenCalled()
    expect(logWarning).toHaveBeenCalledWith('Auth', 'authjs',
      'Connection check failed: pkceCodeVerifier value could not be parsed', undefined, {
        authError: 'InvalidCheck',
        action: 'callback',
        provider: 'mastodon',
        instance: 'piaille.fr',
        reason: 'pkceCodeVerifier cookie was missing',
      })
  })

  it('OAuthCallbackError après le debug : refus de la personne = avertissement', () => {
    const authLogger = createAuthLogger(context)
    authLogger.debug('OAuthCallbackError', {
      providerId: 'mastodon', error: 'access_denied', error_description: 'The resource owner denied the request', state: 'secret',
    })
    authLogger.error(new OAuthCallbackError('OAuth Provider returned an error'))
    expect(logError).not.toHaveBeenCalled()
    const [, , message, , details] = logWarning.mock.calls[0]
    expect(message).toBe('Connection refused on the network')
    expect(details).toMatchObject({
      authError: 'OAuthCallbackError',
      providerError: 'access_denied',
      providerErrorDescription: 'The resource owner denied the request',
    })
    expect(JSON.stringify(details)).not.toContain('secret')
  })

  it('OAuthCallbackError pour une autre raison : erreur, avec la raison du réseau', () => {
    const authLogger = createAuthLogger(context)
    authLogger.debug('OAuthCallbackError', { providerId: 'mastodon', error: 'invalid_scope' })
    authLogger.error(new OAuthCallbackError('OAuth Provider returned an error'))
    expect(logWarning).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('Auth', 'authjs',
      'Network returned an error on callback: OAuth Provider returned an error', undefined,
      expect.objectContaining({ providerError: 'invalid_scope', provider: 'mastodon' }))
  })

  it('le relais ne sert qu’une fois', () => {
    const authLogger = createAuthLogger(context)
    authLogger.debug('OAuthCallbackError', { error: 'access_denied' })
    authLogger.error(new OAuthCallbackError('OAuth Provider returned an error'))
    authLogger.error(new OAuthCallbackError('OAuth Provider returned an error'))
    expect(logWarning).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0][4]).not.toHaveProperty('providerError')
  })

  it("n'écrit rien des autres messages de debug (valeurs de cookies)", () => {
    createAuthLogger(context).debug('PARSE_PKCECODEVERIFIER', { cookie: 'valeur-du-cookie' })
    expect(logError).not.toHaveBeenCalled()
    expect(logWarning).not.toHaveBeenCalled()
  })

  it("autre erreur : erreur, avec la cause et sa pile d'origine", () => {
    const origin = new Error('relation "identity.platform_accounts" does not exist')
    createAuthLogger({ action: 'callback', provider: 'twitter' }).error(new CallbackRouteError(origin as unknown as string))
    const [, , entry, , details] = logError.mock.calls[0]
    expect(entry).toBeInstanceOf(Error)
    expect((entry as Error).message).toBe('CallbackRouteError')
    expect((entry as Error).stack).toBe(origin.stack)
    expect(details).toEqual({
      authError: 'CallbackRouteError',
      action: 'callback',
      provider: 'twitter',
      cause: 'relation "identity.platform_accounts" does not exist',
    })
  })

  it('warn : avertissement avec le code', () => {
    createAuthLogger({ action: 'session', provider: null }).warn('debug-enabled')
    expect(logWarning).toHaveBeenCalledWith('Auth', 'authjs', 'Auth.js warning: debug-enabled', undefined,
      { code: 'debug-enabled', action: 'session', provider: null })
  })
})

describe('avec le vrai @auth/core', () => {
  function config(url: string) {
    return {
      secret: 'test-secret-de-32-caracteres-au-moins!!',
      trustHost: true,
      basePath: '/api/auth',
      providers: [MastodonProvider({ clientId: 'id', clientSecret: 'secret', issuer: 'https://piaille.fr' })],
      logger: createAuthLogger(authRequestContext(url, 'piaille.fr')),
    }
  }

  it('retour Mastodon refusé : la raison du réseau arrive au journal', async () => {
    const url = 'https://gps.social/api/auth/callback/mastodon?error=access_denied&error_description=refus'
    const response = await Auth(new Request(url), config(url))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toContain('error=OAuthCallbackError')
    expect(logWarning).toHaveBeenCalledWith('Auth', 'authjs', 'Connection refused on the network', undefined,
      expect.objectContaining({ provider: 'mastodon', instance: 'piaille.fr', providerError: 'access_denied', providerErrorDescription: 'refus' }))
  })

  it('retour Mastodon sans cookie de contrôle : InvalidCheck, avec la raison', async () => {
    const url = 'https://gps.social/api/auth/callback/mastodon?code=abc'
    const response = await Auth(new Request(url), config(url))
    expect(response.headers.get('location')).toContain('error=Configuration')
    expect(logWarning).toHaveBeenCalledWith('Auth', 'authjs',
      'Connection check failed: pkceCodeVerifier value could not be parsed', undefined,
      expect.objectContaining({ authError: 'InvalidCheck', provider: 'mastodon', reason: 'pkceCodeVerifier cookie was missing' }))
  })
})
