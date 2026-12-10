import { describe, expect, it, vi } from 'vitest'

/** La photo de l'image de l'invitation (10/12/2026) : https seulement, adresses internes refusées à la connexion. */

const lookupMock = vi.fn()
vi.mock('dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('dns')>()
  return { ...actual, lookup: (...args: unknown[]) => lookupMock(...args), default: { ...actual, lookup: (...args: unknown[]) => lookupMock(...args) } }
})

const { fetchSafeImage, isSafeImageUrl, safeLookup, sniffSafeImage } = await import('@/lib/security/safeImageFetch')

describe('l’adresse de la photo', () => {
  it('https et un nom de domaine, rien d’autre', () => {
    expect(isSafeImageUrl('https://cdn.bsky.app/img/avatar/plain/did/abc@jpeg')?.hostname).toBe('cdn.bsky.app')
    for (const bad of [
      null,
      '',
      'http://cdn.bsky.app/a.jpg',
      'ftp://x.org/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://[::1]/a.jpg',
      'https://localhost/a.jpg',
      'https://metadata.google.internal/a',
      'https://printer.local/a',
      'https://user:pass@cdn.bsky.app/a.jpg',
      'https://cdn.bsky.app:8443/a.jpg',
      'https://intranet/a.jpg',
      'javascript:alert(1)',
    ]) {
      expect(isSafeImageUrl(bad), String(bad)).toBeNull()
    }
  })

  it('le type se lit dans les octets', () => {
    expect(sniffSafeImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffSafeImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png')
    expect(sniffSafeImage(new TextEncoder().encode('RIFF0000WEBPVP8 '))).toBe('image/webp')
    expect(sniffSafeImage(new TextEncoder().encode('<svg xmlns='))).toBeNull()
  })
})

describe('la résolution à la connexion', () => {
  const resolve = (addresses: { address: string; family: number }[]) =>
    new Promise<{ error: unknown; address: unknown }>((done) => {
      lookupMock.mockImplementationOnce((_host: string, _options: unknown, callback: (e: unknown, a: unknown) => void) => callback(null, addresses))
      safeLookup('cdn.example.org', {}, (error, address) => done({ error, address }))
    })

  it('une adresse publique passe', async () => {
    expect(await resolve([{ address: '93.184.216.34', family: 4 }])).toEqual({ error: null, address: '93.184.216.34' })
  })
  it('une seule adresse interne parmi d’autres fait échouer la connexion', async () => {
    for (const address of ['127.0.0.1', '10.0.0.3', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '100.64.0.1']) {
      const result = await resolve([{ address: '93.184.216.34', family: 4 }, { address, family: address.includes(':') ? 6 : 4 }])
      expect((result.error as { code?: string } | null)?.code, address).toBe('EBLOCKED')
    }
  })
  it('une adresse refusée d’avance ne lance aucun appel', async () => {
    lookupMock.mockClear()
    expect(await fetchSafeImage('http://cdn.example.org/a.jpg')).toBeNull()
    expect(await fetchSafeImage('https://10.0.0.1/a.jpg')).toBeNull()
    expect(lookupMock).not.toHaveBeenCalled()
  })
})
