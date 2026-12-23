import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** startConnection : la saisie de Mastodon, et le départ Bluesky / Eurosky avec ou sans pseudo. */
const signIn = vi.fn()
vi.mock('next-auth/react', () => ({ signIn }))

const assign = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  signIn.mockResolvedValue({ url: 'https://mastodon.social/oauth/authorize?x=1' })
  vi.stubGlobal('window', {
    location: { assign },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })
})
afterEach(() => vi.unstubAllGlobals())

async function start(...args: Parameters<typeof import('@/lib/onboarding/startConnection').startConnection>) {
  const { startConnection } = await import('@/lib/onboarding/startConnection')
  return startConnection(...args)
}

function depart() {
  const url = new URL(String(assign.mock.calls[0][0]), 'https://app.test')
  return { path: url.pathname, handle: url.searchParams.get('handle'), server: url.searchParams.get('server'), state: JSON.parse(atob(url.searchParams.get('state')!)) }
}

describe('Mastodon', () => {
  it.each(['mastodon.social', '@marie@mastodon.social'])('« %s » : vérifie mastodon.social, puis part', async (input) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ valid: true })))
    vi.stubGlobal('fetch', fetchMock)
    expect(await start('mastodon', { locale: 'fr', input })).toEqual({ status: 'redirecting' })
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ instance: 'mastodon.social' })
    expect(signIn).toHaveBeenCalledWith('mastodon', expect.anything(), { instance: 'mastodon.social' })
  })

  it.each([
    ['', 'empty'],
    ['marie', 'instance_missing'],
    ['marie.bsky.social', 'bluesky_account'],
    ['pas une adresse', 'instance_format'],
  ])('« %s » → %s, sans aucun appel', async (input, error) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await start('mastodon', { locale: 'fr', input })).toEqual({ status: 'error', error })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Bluesky et Eurosky', () => {
  it.each(['bluesky', 'eurosky'] as const)('%s sans pseudo : le nom du serveur, jamais son adresse', async (id) => {
    expect(await start(id, { locale: 'fr', atServer: true })).toEqual({ status: 'redirecting' })
    expect(depart()).toEqual({
      path: '/api/auth/bluesky/oauth',
      handle: null,
      server: id,
      state: { redirect: `/fr/onboarding/upload?network=${id}` },
    })
  })

  it.each([
    ['@marie.fr', 'marie.fr'],
    ['marie', 'marie.bsky.social'],
    ['https://bsky.app/profile/marie.fr', 'marie.fr'],
  ])('« %s » part avec %s', async (input, handle) => {
    await start('bluesky', { locale: 'fr', input })
    expect(depart()).toMatchObject({ handle, server: null })
  })

  it.each([
    ['', 'empty'],
    ['marie@exemple.fr', 'handle_not_bluesky'],
    ['marie dupont.fr', 'handle_invalid'],
  ])('« %s » → %s', async (input, error) => {
    expect(await start('bluesky', { locale: 'fr', input })).toEqual({ status: 'error', error })
    expect(assign).not.toHaveBeenCalled()
  })
})
