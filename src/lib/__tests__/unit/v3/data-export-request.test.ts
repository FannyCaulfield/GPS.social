import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectSqlInjectionPatterns } from '@/lib/security-utils'
import { DATA_EXPORT_REQUEST_MESSAGE, postDataExportRequest } from '@/lib/v3/dataExportRequest'
import { SUPPORT_MESSAGE_MAX } from '@/lib/v3/supportMessage'

/**
 * « Demander mes données » des Réglages (F15 C3) : un message fixe au support, que le filtre de
 * `POST /api/support` ne doit jamais rejeter, et un email toujours joint.
 */
describe('demande de copie de ses données', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('le message passe le filtre anti-injection de la route et tient dans son plafond', () => {
    expect(detectSqlInjectionPatterns(DATA_EXPORT_REQUEST_MESSAGE)).toBe(false)
    expect(DATA_EXPORT_REQUEST_MESSAGE).not.toMatch(/--|#|;|['"’«»]/)
    expect(DATA_EXPORT_REQUEST_MESSAGE.length).toBeLessThanOrEqual(SUPPORT_MESSAGE_MAX)
    expect(DATA_EXPORT_REQUEST_MESSAGE.startsWith('[DEMANDE DE DONNEES]')).toBe(true)
  })

  it('envoie l’email et le message à /api/support, rend le code en cas d’erreur', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect((await postDataExportRequest(' a@b.fr ')).ok).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/support')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'a@b.fr', message: DATA_EXPORT_REQUEST_MESSAGE })

    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await postDataExportRequest('a@b.fr')).toEqual({ ok: false, code: 'ERR_NET_OFFLINE' })
  })

  it('fr et en ont les mêmes textes', async () => {
    type Messages = { v3Settings: { dataExport: Record<string, string> } }
    const fr = ((await import('../../../../../messages/fr.json')).default as unknown as Messages).v3Settings.dataExport
    const en = ((await import('../../../../../messages/en.json')).default as unknown as Messages).v3Settings.dataExport
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort())
    expect(fr.sentBody).toContain('{email}')
    expect(en.sentBody).toContain('{email}')
  })
})
