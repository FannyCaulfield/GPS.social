import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Inviter son réseau (10/12/2026) : `GET /api/invite` et `GET /api/invite/image`. Le middleware (auth,
 * limite, filtres d'URL) est testé ailleurs : ici, le handler seul, la limite lue dans sa table. Le
 * service de données et le dessin sont mockés : ce qui est vérifié, c'est ce que la route décide.
 */

// De vraies réponses (le mock global de `next/server` n'a pas de constructeur) : statut, en-têtes, corps.
vi.mock('next/server', () => ({
  NextRequest: class {},
  NextResponse: class extends Response {
    static json(data: unknown, init?: ResponseInit) {
      return new Response(JSON.stringify(data), { ...init, headers: { 'content-type': 'application/json', ...((init?.headers as Record<string, string>) ?? {}) } })
    }
  },
}))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn() } }))
vi.mock('@/lib/validation/middleware', () => ({ withValidation: (_schema: unknown, handler: unknown) => handler }))
const mockSource = vi.fn()
vi.mock('@/lib/services/inviteService', () => ({
  inviteService: {
    source: (...args: unknown[]) => mockSource(...args),
    data: async (...args: unknown[]) => {
      const { photo: _photo, me: _me, subs, siblings, ...data } = await mockSource(...args)
      const bare = ({ key, size }: { key: string; size: number }) => ({ key, size })
      return { ...data, subs: subs.map(bare), siblings: siblings.map(bare) }
    },
  },
}))
vi.mock('@/lib/services/communityCatalogService', () => ({
  communityCatalogService: {
    current: async () => ({
      version: 1,
      communities: [{ id: 3, name: { fr: 'Écologie', en: 'Ecology' }, hue: 1 }],
      subCommunities: [{ key: '3.1', community: 3, name: { fr: 'Océans', en: 'Oceans' } }],
    }),
  },
}))
const mockRender = vi.fn()
vi.mock('@/lib/services/inviteImageService', () => ({ renderInviteImage: (...args: unknown[]) => mockRender(...args) }))
vi.mock('@/i18n/request', async () => {
  const fr = (await import('../../../../../messages/fr.json')).default
  const en = (await import('../../../../../messages/en.json')).default
  return { messagesOf: async (locale: string) => (locale === 'fr' ? fr : en) }
})

// Le middleware est remplacé par le handler seul : il reçoit la requête, le corps et la session.
type Handler = { GET: (request: unknown, data: unknown, session: unknown) => Promise<Response> }
const invite = (await import('@/app/api/invite/route')) as unknown as Handler
const image = (await import('@/app/api/invite/image/route')) as unknown as Handler
const { RATE_LIMIT_CONFIGS } = await import('@/lib/validation/rate-limit')

const SESSION = { user: { id: '11111111-1111-1111-1111-111111111111', social_accounts: [] } }
const request = (query: string) => ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as any
const PLACED = {
  found: 312,
  community: 3,
  sub: '3.1',
  subs: [{ key: '3.1', size: 2, x: 0.5, y: 0.5, r: 0.02 }],
  siblings: [],
  hasPhoto: true,
  photo: 'https://cdn.example.org/me.jpg',
  me: { x: 0.5, y: 0.5 },
}

beforeEach(() => {
  mockSource.mockReset()
  mockRender.mockReset()
  mockRender.mockResolvedValue(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { 'Content-Type': 'image/png' } }))
})

describe('GET /api/invite', () => {
  it('401 sans session', async () => {
    const response = await invite.GET(request(''), {}, null)
    expect(response.status).toBe(401)
    expect(mockSource).not.toHaveBeenCalled()
  })
  it('les données, jamais l’adresse de la photo, jamais dans un cache', async () => {
    mockSource.mockResolvedValue(PLACED)
    const response = await invite.GET(request(''), {}, SESSION)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await response.json()
    expect(body).toEqual({ found: 312, community: 3, sub: '3.1', subs: [{ key: '3.1', size: 2 }], siblings: [], hasPhoto: true })
    expect(JSON.stringify(body)).not.toContain('cdn.example.org')
    expect(body).not.toHaveProperty('me')
  })
  it('hors de la carte : community null', async () => {
    mockSource.mockResolvedValue({ ...PLACED, community: null, sub: null, subs: [], hasPhoto: false, photo: null, me: null })
    expect((await (await invite.GET(request(''), {}, SESSION)).json()).community).toBeNull()
  })
  it('sa limite : 30 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/invite']).toMatchObject({ maxRequests: 30, windowMs: 5 * 60 * 1000, identifier: 'userId' })
  })
})

describe('GET /api/invite/image', () => {
  it('401 sans session', async () => {
    expect((await image.GET(request('scope=community&lang=fr'), {}, null)).status).toBe(401)
  })
  it('400 sur un paramètre inconnu', async () => {
    expect((await image.GET(request('scope=all&lang=fr'), {}, SESSION)).status).toBe(400)
    expect((await image.GET(request('scope=community&lang=de'), {}, SESSION)).status).toBe(400)
  })
  it('ma communauté : un PNG, jamais gardé', async () => {
    mockSource.mockResolvedValue(PLACED)
    const response = await image.GET(request('scope=community&lang=fr'), {}, SESSION)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    const render = mockRender.mock.calls[0][0]
    expect(render.layout).toMatchObject({ kind: 'community', community: 'Écologie', mine: { key: '3.1', name: 'Océans' } })
    expect(render.texts.within).toBeNull()
    expect(render.layout.me).toEqual(PLACED.me)
    expect(render.photo).toBe(PLACED.photo)
  })
  it('`scope=sub` sans sous-communauté : 400, rien n’est dessiné', async () => {
    mockSource.mockResolvedValue({ ...PLACED, sub: null })
    const response = await image.GET(request('scope=sub&lang=fr'), {}, SESSION)
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('ERR_SRV_VALIDATION')
    expect(mockRender).not.toHaveBeenCalled()
  })
  it('hors de la carte : A3, sans photo', async () => {
    mockSource.mockResolvedValue({ ...PLACED, community: null, sub: null, found: 27 })
    await image.GET(request('scope=community&lang=en'), {}, SESSION)
    const render = mockRender.mock.calls[0][0]
    expect(render.layout.kind).toBe('outside')
    expect(render.photo).toBeNull()
    expect(render.texts.count).toBe('27')
    expect(render.texts.countLabel).toBe('contacts found on Bluesky and Mastodon')
  })
  it('un dessin en échec : 500 ERR_SRV_INTERNAL', async () => {
    mockSource.mockResolvedValue(PLACED)
    mockRender.mockRejectedValue(new Error('satori'))
    const response = await image.GET(request('scope=community&lang=fr'), {}, SESSION)
    expect(response.status).toBe(500)
  })
  it('sa limite : 20 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/invite/image']).toMatchObject({ maxRequests: 20, windowMs: 5 * 60 * 1000, identifier: 'userId' })
  })
})
