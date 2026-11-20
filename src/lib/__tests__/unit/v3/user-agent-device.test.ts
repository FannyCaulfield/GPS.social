import { describe, expect, it } from 'vitest'
import { userAgentDevice, userAgentLabel } from '@/lib/v3/userAgentDevice'

/** « Votre historique » : le navigateur et l'appareil d'un consentement, jamais l'IP (13/11). */

const label = (ua: string | null | undefined) => userAgentLabel(userAgentDevice(ua))

describe('userAgentDevice', () => {
  it('iPhone : Safari, Chrome (CriOS), Firefox (FxiOS)', () => {
    expect(label('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')).toBe('Safari · iPhone')
    expect(label('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1')).toBe('Chrome · iPhone')
    expect(label('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15')).toBe('Firefox · iPhone')
  })

  it('Android : Chrome, Samsung Internet', () => {
    expect(label('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36')).toBe('Chrome · Android')
    expect(label('Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36')).toBe('Samsung Internet · Android')
  })

  it('Mac : Firefox, Chrome, Safari', () => {
    expect(label('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:128.0) Gecko/20100101 Firefox/128.0')).toBe('Firefox · Mac')
    expect(label('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')).toBe('Chrome · Mac')
    expect(label('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15')).toBe('Safari · Mac')
  })

  it('Windows : Firefox, Chrome, Edge', () => {
    expect(label('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0')).toBe('Firefox · Windows')
    expect(label('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')).toBe('Chrome · Windows')
    expect(label('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.68')).toBe('Edge · Windows')
  })

  it('vide, inconnu ou démesuré : rien', () => {
    expect(userAgentDevice(null)).toBeNull()
    expect(userAgentDevice('')).toBeNull()
    expect(userAgentDevice('   ')).toBeNull()
    expect(userAgentDevice('curl/8.4.0')).toBeNull()
    expect(userAgentDevice(`Firefox/1 ${'x'.repeat(2000)}`)).toBeNull()
    expect(userAgentLabel(null)).toBeNull()
  })

  it('un seul des deux connu : celui-là', () => {
    expect(label('SomeBot (Windows NT 10.0)')).toBe('Windows')
    expect(label('Firefox/128.0')).toBe('Firefox')
  })
})
