import { describe, expect, it } from 'vitest'
import { detectDangerousContent } from '@/lib/security-utils'

/**
 * Les motifs d'injection de gabarit de `detectDangerousContent` (V3-06) : bornés, en temps
 * linéaire, et sans état d'un appel à l'autre.
 */

describe('detectDangerousContent — motifs de gabarit', () => {
  it('détecte toujours ${…}, #{…}, {{…}} et <% … %>', () => {
    for (const valeur of ['a ${x} b', '#{user.name}', '{{ constructor }}', '<% code %>', '<% a % b %>']) {
      expect(detectDangerousContent(valeur)).toBe(true)
    }
  })

  it('laisse passer un texte sans gabarit', () => {
    expect(detectDangerousContent('Bonjour, voici mon message : 100 % d’accord {ou pas}.')).toBe(false)
  })

  it('rend le même verdict à chaque appel (pas de lastIndex partagé)', () => {
    const verdicts = Array.from({ length: 4 }, () => detectDangerousContent('x ${y} z'))
    expect(verdicts).toEqual([true, true, true, true])
  })

  it('traite 2 Mo de `${${${…` en moins de 200 ms', () => {
    const contenu = '${'.repeat(1024 * 1024)
    const debut = performance.now()
    detectDangerousContent(contenu)
    expect(performance.now() - debut).toBeLessThan(200)
  })

  it('traite 2 Mo de `{{{{…`, `#{#{…` et `<%<%…` en moins de 200 ms chacun', () => {
    for (const motif of ['{{', '#{', '<%']) {
      const contenu = motif.repeat(1024 * 1024)
      const debut = performance.now()
      detectDangerousContent(contenu)
      expect(performance.now() - debut).toBeLessThan(200)
    }
  })
})
