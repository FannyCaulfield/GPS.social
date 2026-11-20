import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * F13, règle 3 — la ligne `feed` d'origine `default` semée à la création d'un compte
 * (`seedFeedConsentForNewMember`, appelée par `createUser` de l'adapter). Mocké.
 */

const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }
vi.mock('@/lib/log_utils', () => ({ default: log }))
vi.mock('@/lib/services/userServices', () => ({ UserService: class { updateConsent = vi.fn() } }))

const { seedFeedConsentForNewMember } = await import('@/lib/consent/seedFeedConsent')
const { feedConsentDefaultSince } = await import('@/lib/consent/feedConsentPolicy')

const SINCE = '2026-10-15T08:00:00Z'
const userService = { updateConsent: vi.fn() }

beforeEach(() => {
  userService.updateConsent.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('seedFeedConsentForNewMember', () => {
  it('compte créé après la date : une ligne feed default à true, sans ip, sans have_seen_newsletter', async () => {
    const seeded = await seedFeedConsentForNewMember({ id: 'u-new', created_at: new Date('2026-10-16T00:00:00Z') }, SINCE, userService)
    expect(seeded).toBe(true)
    expect(userService.updateConsent).toHaveBeenCalledTimes(1)
    expect(userService.updateConsent).toHaveBeenCalledWith('u-new', 'feed', true, undefined, { origin: 'default', markNewsletterSeen: false })
  })

  it('compte créé avant la date : rien', async () => {
    expect(await seedFeedConsentForNewMember({ id: 'u-old', created_at: '2026-10-01T00:00:00Z' }, SINCE, userService)).toBe(false)
    expect(userService.updateConsent).not.toHaveBeenCalled()
  })

  it('sans date de déploiement fixée : personne n’est nouveau', async () => {
    expect(await seedFeedConsentForNewMember({ id: 'u-x', created_at: new Date('2099-01-01T00:00:00Z') }, null, userService)).toBe(false)
    expect(userService.updateConsent).not.toHaveBeenCalled()
  })

  it('la date vient de FEED_CONSENT_DEFAULT_SINCE (variable serveur) : absente, vide ou illisible → null', () => {
    expect(feedConsentDefaultSince({})).toBeNull()
    expect(feedConsentDefaultSince({ FEED_CONSENT_DEFAULT_SINCE: '  ' })).toBeNull()
    expect(feedConsentDefaultSince({ FEED_CONSENT_DEFAULT_SINCE: 'demain' })).toBeNull()
    expect(feedConsentDefaultSince({ FEED_CONSENT_DEFAULT_SINCE: ' 2026-10-09T00:00:00+02:00 ' })).toBe('2026-10-09T00:00:00+02:00')
  })

  it('sans paramètre since, la variable d’environnement décide', async () => {
    vi.stubEnv('FEED_CONSENT_DEFAULT_SINCE', '2026-10-09T00:00:00+02:00')
    expect(await seedFeedConsentForNewMember({ id: 'u-env', created_at: new Date('2026-10-10T00:00:00Z') }, undefined, userService)).toBe(true)
    vi.unstubAllEnvs()
    expect(await seedFeedConsentForNewMember({ id: 'u-env2', created_at: new Date('2026-10-10T00:00:00Z') }, undefined, userService)).toBe(false)
  })

  it('l’écriture échoue : avalé, une erreur au journal, le compte est créé quand même', async () => {
    userService.updateConsent.mockRejectedValue(new Error('column consent_origin does not exist'))
    await expect(seedFeedConsentForNewMember({ id: 'u-new', created_at: new Date('2026-10-16T00:00:00Z') }, SINCE, userService)).resolves.toBe(false)
    expect(log.logError).toHaveBeenCalledTimes(1)
    expect(String(log.logError.mock.calls[0][2])).toContain('account created anyway')
  })
})
