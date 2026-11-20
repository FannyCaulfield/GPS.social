import { describe, expect, it } from 'vitest'
import { legacyFrontPath } from '@/lib/v3/routes'

/** Les adresses de l'ancien front, retiré : le middleware les renvoie sur l'app. */
const LOCALES = ['fr', 'en', 'es', 'it', 'de', 'sv', 'pt']

describe('legacyFrontPath', () => {
  it.each([
    ['/fr/dashboard', '/dashboard'],
    ['/en/reconnect', '/reconnect'],
    ['/reconnect', '/reconnect'],
    ['/fr/settings/', '/settings'],
    ['/fr/upload', '/upload'],
    ['/de/upload/large-files', '/upload/large-files'],
  ])('%s → %s', (pathname, expected) => expect(legacyFrontPath(pathname, LOCALES)).toBe(expected))

  it.each([
    '/fr/app/settings',
    '/fr/onboarding/upload',
    '/fr/onboarding/upload-archive',
    '/fr/app/settings/archive',
    '/fr/auth/signin',
    '/fr/discover',
    '/fr',
    '/',
    '/fr/settingsx',
  ])('%s : pas une ancienne adresse', (pathname) => expect(legacyFrontPath(pathname, LOCALES)).toBeNull())
})
