import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * startConnection('fediverse') : POST /api/auth/fediverse/init, puis départ vers l'instance.
 * `next-auth/react` est remplacé (Twitter, Mastodon… ne sont pas testés ici).
 */
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))

const assign = vi.fn()
const store = new Map<string, string>()

beforeEach(() => {
  assign.mockReset()
  store.clear()
  vi.stubGlobal('window', {
    location: { assign },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  })
})

afterEach(() => vi.unstubAllGlobals())

function initRepond(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe("startConnection('fediverse')", () => {
  it('appelle init avec l’instance et la page de retour, puis part vers l’instance', async () => {
    const fetchMock = initRepond(200, { authorizationUrl: 'https://pixelfed.social/oauth/authorize?x=1', host: 'pixelfed.social' })
    const { startConnection } = await import('@/lib/onboarding/startConnection')

    const result = await startConnection('fediverse', { locale: 'fr', input: 'https://Pixelfed.social/' })

    expect(result).toEqual({ status: 'redirecting' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/auth/fediverse/init')
    expect(JSON.parse(String(init.body))).toEqual({
      handle: 'pixelfed.social',
      redirect: false,
      redirectTo: '/fr/onboarding/upload?network=fediverse',
    })
    expect(assign).toHaveBeenCalledWith('https://pixelfed.social/oauth/authorize?x=1')
    // Le marqueur ramènera une erreur de retour sur la page de l'onboarding.
    expect(JSON.parse(store.get('op.v3.pendingConnection')!).network).toBe('fediverse')
  })

  it('saisie qui n’est pas une instance : erreur sous le champ, aucun appel', async () => {
    const fetchMock = initRepond(200, {})
    const { startConnection } = await import('@/lib/onboarding/startConnection')
    expect(await startConnection('fediverse', { locale: 'fr', input: 'pas une instance' })).toEqual({ status: 'error', error: 'instance_format' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [400, { code: 'ERR_FEDI_HANDLE_INVALID' }, 'instance_format'],
    [502, { code: 'ERR_FEDI_UNREACHABLE' }, 'instance_unreachable'],
    [502, { code: 'ERR_FEDI_UNREACHABLE', known: false }, 'instance_unreachable'],
    // Instance déjà connue : l'adresse est bonne, c'est une panne — texte à part.
    [502, { code: 'ERR_FEDI_UNREACHABLE', known: true }, 'instance_down'],
    [429, { code: 'ERR_SRV_RATE_LIMITED' }, 'rate_limited'],
    [500, { code: 'ERR_SRV_INTERNAL' }, 'unknown'],
  ])('init %i %o → %s', async (status, body, error) => {
    initRepond(status, body)
    const { startConnection } = await import('@/lib/onboarding/startConnection')
    expect(await startConnection('fediverse', { locale: 'fr', input: 'pixelfed.social' })).toEqual({ status: 'error', error })
    expect(assign).not.toHaveBeenCalled()
  })
})
