import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectSqlInjectionPatterns } from '@/lib/security-utils'
import {
  SUPPORT_ERROR_CODES,
  SUPPORT_MESSAGE_MAX,
  buildSupportMessage,
  isPlausibleEmail,
  offersSupport,
  postSupportRequest,
  supportContextFooter,
  supportMessageMaxLength,
} from '@/lib/v3/supportMessage'

describe('supportMessage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('joint le code et le réseau après la saisie', () => {
    expect(buildSupportMessage('  Bonjour, mon compte X est pris.  ', { code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'twitter' })).toBe(
      'Bonjour, mon compte X est pris.\n\nCode : ERR_AUTH_ACCOUNT_ALREADY_LINKED\nRéseau : twitter',
    )
  })

  it('omet ce qui manque, et tout le pied sans contexte', () => {
    expect(buildSupportMessage('Aide', { code: 'ERR_SRV_INTERNAL' })).toBe('Aide\n\nCode : ERR_SRV_INTERNAL')
    expect(buildSupportMessage('Aide', { network: 'bluesky', code: null })).toBe('Aide\n\nRéseau : bluesky')
    expect(buildSupportMessage('Aide', {})).toBe('Aide')
    expect(supportContextFooter({})).toBe('')
  })

  it('réserve la place du pied dans le plafond de la route', () => {
    const context = { code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'linkedin' } as const
    const max = supportMessageMaxLength(context)
    expect(max).toBe(SUPPORT_MESSAGE_MAX - supportContextFooter(context).length)
    expect(buildSupportMessage('a'.repeat(max), context)).toHaveLength(SUPPORT_MESSAGE_MAX)
    expect(supportMessageMaxLength({})).toBe(SUPPORT_MESSAGE_MAX)
  })

  it('le pied ne déclenche pas le filtre anti-injection de la route', () => {
    const message = buildSupportMessage('Mon compte est déjà lié à un autre profil', { code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'twitter' })
    expect(detectSqlInjectionPatterns(message)).toBe(false)
  })

  it('offersSupport : les codes dont le texte renvoie au support, et eux seuls', () => {
    expect(offersSupport('ERR_AUTH_ACCOUNT_ALREADY_LINKED')).toBe(true)
    expect(offersSupport('ERR_SRV_INTERNAL')).toBe(true)
    expect(offersSupport('ERR_JOB_FAILED')).toBe(true)
    expect(offersSupport('ERR_NET_OFFLINE')).toBe(false)
    expect(offersSupport('ERR_AUTH_REAUTH_REQUIRED')).toBe(false)
    expect(offersSupport(null)).toBe(false)
  })

  it('chaque code de SUPPORT_ERROR_CODES a un texte fr et en qui parle du support', async () => {
    const fr = (await import('../../../../../messages/fr.json')).default as { apiErrors: Record<string, { body: string }> }
    const en = (await import('../../../../../messages/en.json')).default as { apiErrors: Record<string, { body: string }> }
    for (const code of SUPPORT_ERROR_CODES) {
      expect(fr.apiErrors[code].body.toLowerCase()).toContain('support')
      expect(en.apiErrors[code].body.toLowerCase()).toContain('support')
    }
  })

  it('isPlausibleEmail', () => {
    expect(isPlausibleEmail('  flora@example.org ')).toBe(true)
    expect(isPlausibleEmail('')).toBe(false)
    expect(isPlausibleEmail('flora@example')).toBe(false)
    expect(isPlausibleEmail('flora example.org')).toBe(false)
  })

  it('postSupportRequest envoie email et message composé, rend le code en cas d’erreur', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await postSupportRequest(' a@b.fr ', 'Aide', { code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'twitter' })
    expect(result.ok).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/support')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'a@b.fr',
      message: 'Aide\n\nCode : ERR_AUTH_ACCOUNT_ALREADY_LINKED\nRéseau : twitter',
    })

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'x', code: 'ERR_SRV_SECURITY_REJECTED' }), { status: 400 })))
    expect(await postSupportRequest('a@b.fr', 'Aide', {})).toEqual({ ok: false, code: 'ERR_SRV_SECURITY_REJECTED' })

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await postSupportRequest('a@b.fr', 'Aide', {})).toEqual({ ok: false, code: 'ERR_NET_OFFLINE' })
  })
})
