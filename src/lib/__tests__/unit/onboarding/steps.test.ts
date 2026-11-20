import { describe, expect, it } from 'vitest'
import { ONBOARDING_STEPS, ONBOARDING_STEP_TOTAL, stepForRoute } from '@/lib/onboarding/steps'

describe('stepForRoute', () => {
  it.each([
    ['/onboarding/network', 'network'],
    ['/onboarding/upload', 'upload'],
    ['/onboarding/upload-archive', 'upload'],
    ['/onboarding/results', 'upload'],
    ['/onboarding/automatic-reconnect', 'reconnect'],
  ] as const)('%s → %s', (pathname, step) => {
    expect(stepForRoute(pathname)).toBe(step)
  })

  it.each(['/fr/onboarding/network', '/en/onboarding/results', '/kab/onboarding/automatic-reconnect'])(
    'avec préfixe de locale : %s',
    (pathname) => {
      expect(stepForRoute(pathname)).not.toBeNull()
    },
  )

  it('barre finale tolérée', () => {
    expect(stepForRoute('/onboarding/upload/')).toBe('upload')
  })

  it.each(['/landing', '/fr/landing', '/', '/app', '/dashboard', '/onboarding', '/onboarding/network/x', '/onboarding/waiting', '/app/network', '', null, undefined])(
    'hors parcours → null : %s',
    (pathname) => {
      expect(stepForRoute(pathname)).toBeNull()
    },
  )

  it('numéros 1, 2, 3 sur 3', () => {
    expect(ONBOARDING_STEPS).toEqual({ network: 1, upload: 2, reconnect: 3 })
    expect(ONBOARDING_STEP_TOTAL).toBe(3)
  })
})
