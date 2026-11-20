import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

/**
 * `withValidation` — les erreurs que le middleware partagé pose lui-même, avant le handler.
 * C'est lui qui porte les 401, la validation, la sécurité, le 429 et le filet 500/503 de
 * toutes les routes : un `code` ici vaut pour les 45 routes.
 *
 * Entièrement mocké : ni base, ni Redis. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockAuth = vi.fn()

vi.mock('@/app/auth', () => ({
  auth: (...args: unknown[]) => mockAuth(...args),
  signIn: vi.fn(),
  signOut: vi.fn(),
  handlers: {},
}))

vi.mock('@/lib/services/providerAccountSyncService', () => ({
  touchUserPresence: vi.fn(async () => {}),
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }

function requete(path: string, init: RequestInit & { json?: unknown } = {}) {
  const { json, ...rest } = init
  return new Request(`https://app.test${path}`, {
    method: json !== undefined ? 'POST' : 'GET',
    headers: json !== undefined ? { 'content-type': 'application/json' } : {},
    body: json !== undefined ? JSON.stringify(json) : undefined,
    ...rest,
  })
}

async function monter(options: Record<string, unknown> = {}, schema: z.ZodTypeAny = z.object({}).passthrough()) {
  const { withValidation } = await import('@/lib/validation/middleware')
  const handler = vi.fn(async () => ({ data: { ok: true }, status: 200 }))
  const route = withValidation(schema, handler as any, options)
  return { route, handler }
}

describe('withValidation — erreurs posées par le middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockAuth.mockResolvedValue(SESSION)
  })

  it('laisse passer la réponse du handler telle quelle', async () => {
    const { route, handler } = await monter()
    const res: any = await route(requete('/api/nominal') as any)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.data).toEqual({ ok: true })
  })

  it('401 ERR_AUTH_REQUIRED sans session', async () => {
    mockAuth.mockResolvedValue(null)
    const { route, handler } = await monter({ requireAuth: true })
    const res: any = await route(requete('/api/prive') as any)
    expect(res.status).toBe(401)
    expect(res.data).toEqual({ error: 'Unauthorized', code: 'ERR_AUTH_REQUIRED' })
    expect(handler).not.toHaveBeenCalled()
  })

  describe('adminOnly (routes de /admin, relevé du 13/11)', () => {
    const ADMIN = { user: { id: 'admin-1', mastodon_id: '109', mastodon_instance: 'mastodon.social', mastodon_auth_at: Math.floor(Date.now() / 1000) - 60 } }
    beforeEach(() => {
      vi.stubEnv('ADMIN_MASTODON_INSTANCE', 'mastodon.social')
      vi.stubEnv('ADMIN_MASTODON_ID', '109')
    })

    it('un autre compte : 404 sans corps, avant la validation (pas de 400 ni de détails du schéma)', async () => {
      const { route, handler } = await monter({ adminOnly: true }, z.object({ name: z.string() }).strict())
      const res: any = await route(requete('/api/admin/x', { json: { autre: 1 } }) as any)
      expect(handler).not.toHaveBeenCalled()
      expect(res.data).toBeUndefined()
      expect(res.code).toBeUndefined()
    })

    it('sans session : 404 sans corps aussi (pas de 401)', async () => {
      mockAuth.mockResolvedValue(null)
      const { route, handler } = await monter({ adminOnly: true })
      const res: any = await route(requete('/api/admin/x') as any)
      expect(handler).not.toHaveBeenCalled()
      expect(res.data).toBeUndefined()
    })

    it('le compte admin passe jusqu’au gestionnaire', async () => {
      mockAuth.mockResolvedValue(ADMIN)
      const { route, handler } = await monter({ adminOnly: true })
      await route(requete('/api/admin/x') as any)
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it('le compte admin, connexion Mastodon de plus de 12 h : 401 ERR_AUTH_REAUTH_REQUIRED, sans aller au gestionnaire', async () => {
      mockAuth.mockResolvedValue({ user: { ...ADMIN.user, mastodon_auth_at: Math.floor(Date.now() / 1000) - 13 * 3600 } })
      const { route, handler } = await monter({ adminOnly: true })
      const res: any = await route(requete('/api/admin/x') as any)
      expect(handler).not.toHaveBeenCalled()
      expect(res.status).toBe(401)
      expect(res.data?.code ?? res.code).toBe('ERR_AUTH_REAUTH_REQUIRED')
    })
  })

  it('lightweight : ni présence ni journal pour une session absente (la porte de /umami)', async () => {
    const { touchUserPresence } = await import('@/lib/services/providerAccountSyncService')
    const logger = (await import('@/lib/log_utils')).default
    const { route } = await monter({ lightweight: true })
    await route(requete('/api/admin/check') as any)
    expect(touchUserPresence).not.toHaveBeenCalled()
    mockAuth.mockResolvedValue(null)
    const res: any = await route(requete('/api/admin/check') as any)
    expect(res.data?.code ?? res.code).toBe('ERR_AUTH_REQUIRED')
    expect(logger.logError).not.toHaveBeenCalled()
  })

  it('400 ERR_SRV_VALIDATION quand le corps ne respecte pas le schéma', async () => {
    const { route } = await monter({}, z.object({ n: z.number() }).strict())
    const res: any = await route(requete('/api/schema', { json: { n: 'pas un nombre' } }) as any)
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    expect(res.data.error).toBe('Validation failed')
  })

  it('400 ERR_SRV_VALIDATION quand le JSON est illisible', async () => {
    const { route } = await monter()
    const res: any = await route(
      new Request('https://app.test/api/json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{ pas du json',
      }) as any,
    )
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_VALIDATION')
  })

  it('400 ERR_SRV_VALIDATION quand un paramètre d’URL ne respecte pas son schéma', async () => {
    const { route } = await monter({ queryParamsSchema: z.object({ page: z.coerce.number().int() }) })
    const res: any = await route(requete('/api/liste?page=abc') as any)
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_VALIDATION')
  })

  it('400 ERR_SRV_CONTENT_TYPE quand le Content-Type n’est pas celui attendu', async () => {
    const { route } = await monter({ expectedContentType: 'application/json' })
    const res: any = await route(
      new Request('https://app.test/api/ct', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }) as any,
    )
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_CONTENT_TYPE')
  })

  it('400 ERR_SRV_SECURITY_REJECTED sur une pollution de prototype', async () => {
    const { route } = await monter()
    const res: any = await route(
      new Request('https://app.test/api/proto', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"__proto__": {"admin": true}}',
      }) as any,
    )
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
  })

  it('400 ERR_SRV_SECURITY_REJECTED sur un motif XSS dans le corps', async () => {
    const { route } = await monter({ applySecurityChecks: true })
    const res: any = await route(requete('/api/xss', { json: { q: '<script>alert(1)</script>' } }) as any)
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
  })

  describe('archive LinkedIn : texte libre qui ressemble à du SQL pour les motifs regex', () => {
    // Valeurs réelles d'une archive (logs du 21/09/2026), refusées à tort par le motif « SQL Example ».
    const records = [
      { firstName: 'Nadia', lastName: 'SAYEGH ...', company: null },
      { firstName: 'Paul', lastName: 'Martin', company: '"Un peu en retrait...."' },
    ]

    it('sans exclusion : toute l’archive est refusée (le faux positif constaté)', async () => {
      const { route, handler } = await monter({ applySecurityChecks: true })
      const res: any = await route(requete('/api/upload/linkedin-archive', { json: { records } }) as any)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
      expect(handler).not.toHaveBeenCalled()
    })

    it('excludeFromSecurityChecks: [records] : le tableau entier est exclu, l’archive passe', async () => {
      const { route, handler } = await monter({ applySecurityChecks: true, excludeFromSecurityChecks: ['records'] })
      const res: any = await route(requete('/api/upload/linkedin-archive', { json: { records } }) as any)
      expect(res.status).toBe(200)
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it('l’exclusion ne couvre que `records` : un autre champ reste contrôlé', async () => {
      const { route } = await monter({ applySecurityChecks: true, excludeFromSecurityChecks: ['records'] })
      const res: any = await route(requete('/api/upload/linkedin-archive', { json: { records, note: '<script>alert(1)</script>' } }) as any)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
    })
  })

  it('400 ERR_SRV_SECURITY_REJECTED sur un motif dangereux dans l’URL', async () => {
    const { route } = await monter()
    const res: any = await route(requete('/api/url?q=%3Cscript%3Ealert(1)%3C/script%3E') as any)
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_SRV_SECURITY_REJECTED')
  })

  it('429 ERR_SRV_RATE_LIMITED avec retryAfter une fois le quota consommé', async () => {
    const { route, handler } = await monter({ customRateLimit: { maxRequests: 2, windowMs: 60_000, identifier: 'userId' } })
    const appel = () => route(requete('/api/quota') as any)
    await appel()
    await appel()
    const res: any = await appel()
    expect(handler).toHaveBeenCalledTimes(2)
    expect(res.status).toBe(429)
    expect(res.data.code).toBe('ERR_SRV_RATE_LIMITED')
    expect(typeof res.data.retryAfter).toBe('number')
    expect(res.data.retryAfter).toBeGreaterThan(0)
    expect(res.headers['Retry-After']).toBeDefined()
  })

  it('500 ERR_SRV_INTERNAL quand le handler lève une exception non prévue', async () => {
    const { withValidation } = await import('@/lib/validation/middleware')
    const route = withValidation(z.object({}).passthrough(), async () => {
      throw new Error('undefined is not a function')
    })
    const res: any = await route(requete('/api/bug') as any)
    expect(res.status).toBe(500)
    expect(res.data).toEqual({ error: 'Internal server error', code: 'ERR_SRV_INTERNAL' })
  })

  it('503 ERR_SRV_UNAVAILABLE quand le handler échoue sur une base injoignable', async () => {
    const { withValidation } = await import('@/lib/validation/middleware')
    const route = withValidation(z.object({}).passthrough(), async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.2:6432'), { code: 'ECONNREFUSED' })
    })
    const res: any = await route(requete('/api/base-morte') as any)
    expect(res.status).toBe(503)
    expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    // le détail réseau reste dans les journaux
    expect(JSON.stringify(res.data)).not.toContain('10.0.0.2')
  })

  it('laisse remonter une redirection Next.js (NEXT_REDIRECT) au lieu de la transformer en 500', async () => {
    const { withValidation } = await import('@/lib/validation/middleware')
    const route = withValidation(z.object({}).passthrough(), async () => {
      throw Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/dashboard;307;' })
    })
    await expect(route(requete('/api/redir') as any)).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') })
  })
})

describe('withValidation — maxUploadBytes (taille du corps avant lecture)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockAuth.mockResolvedValue(SESSION)
  })

  function envoi(longueur: string | null) {
    const corps = JSON.stringify({ records: [] })
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (longueur !== null) headers['content-length'] = longueur
    const request = new Request('https://app.test/api/upload/test', { method: 'POST', headers, body: corps })
    const text = vi.spyOn(request, 'text')
    return { request, text }
  }

  it('400 ERR_UPLOAD_TOO_LARGE au-dessus du plafond, sans lire le corps', async () => {
    const { route, handler } = await monter({ maxUploadBytes: 1000 })
    const { request, text } = envoi('1001')
    const res: any = await route(request as any)
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_UPLOAD_TOO_LARGE')
    expect(text).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('400 ERR_UPLOAD_INVALID_FORMAT sans Content-Length, ou avec une valeur illisible', async () => {
    const { route } = await monter({ maxUploadBytes: 1000 })
    for (const longueur of [null, 'abc', '-1', '1e3']) {
      const { request, text } = envoi(longueur)
      const res: any = await route(request as any)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
      expect(text).not.toHaveBeenCalled()
    }
  })

  it('laisse passer un corps sous le plafond', async () => {
    const { route, handler } = await monter({ maxUploadBytes: 1000 })
    const { request } = envoi('17')
    await route(request as any)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('sans l’option, aucune exigence de Content-Length', async () => {
    const { route, handler } = await monter()
    const { request } = envoi(null)
    await route(request as any)
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
