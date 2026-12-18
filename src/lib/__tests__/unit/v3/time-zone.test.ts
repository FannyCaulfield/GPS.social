import { describe, expect, it } from 'vitest'
import { DEFAULT_TIME_ZONE, requestTimeZone, validTimeZone } from '@/lib/v3/timeZone'

describe('fuseau horaire de l’affichage (cookie du navigateur, sinon Paris)', () => {
  it('accepte les noms IANA connus du moteur', () => {
    expect(validTimeZone('Europe/Paris')).toBe('Europe/Paris')
    expect(validTimeZone('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos_Aires')
    expect(validTimeZone('UTC')).toBe('UTC')
    expect(validTimeZone('Etc/GMT+1')).toBe('Etc/GMT+1')
  })

  it('refuse le vide, l’inconnu et toute forme douteuse', () => {
    expect(validTimeZone(undefined)).toBeNull()
    expect(validTimeZone('')).toBeNull()
    expect(validTimeZone('Mars/Olympus_Mons')).toBeNull()
    expect(validTimeZone('Europe/Paris; path=/')).toBeNull()
    expect(validTimeZone('../../etc/passwd')).toBeNull()
    expect(validTimeZone('<script>')).toBeNull()
  })

  it('sans cookie valide, l’heure de Paris (les serveurs sont en UTC)', () => {
    expect(DEFAULT_TIME_ZONE).toBe('Europe/Paris')
    expect(requestTimeZone(undefined)).toBe('Europe/Paris')
    expect(requestTimeZone('n’importe quoi')).toBe('Europe/Paris')
    expect(requestTimeZone('America/Montreal')).toBe('America/Montreal')
  })
})
