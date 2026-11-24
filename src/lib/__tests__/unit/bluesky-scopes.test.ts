import { describe, expect, it } from 'vitest'
import {
  BLUESKY_CLIENT_METADATA_SCOPE,
  BLUESKY_LEGACY_SCOPE,
  BLUESKY_REQUESTED_SCOPE,
} from '@/lib/auth/bluesky-scopes'

/**
 * Le serveur d'autorisation refuse un scope demandé qui n'est pas déclaré dans les métadonnées du
 * client : tout ce que la route de départ peut demander (droits précis, repli) doit y figurer.
 */
describe('scopes Bluesky', () => {
  const declares = BLUESKY_CLIENT_METADATA_SCOPE.split(' ')

  it('les métadonnées déclarent chaque droit demandé et le repli', () => {
    for (const scope of [...BLUESKY_REQUESTED_SCOPE.split(' '), ...BLUESKY_LEGACY_SCOPE.split(' ')]) {
      expect(declares).toContain(scope)
    }
  })

  it('aucun droit sur l’identité, le compte ou les messages privés', () => {
    for (const scope of declares) {
      expect(scope).not.toMatch(/^(identity|account)\b/)
      expect(scope).not.toContain('chat.bsky')
    }
  })

  it('pas de doublon', () => {
    expect(new Set(declares).size).toBe(declares.length)
  })
})
