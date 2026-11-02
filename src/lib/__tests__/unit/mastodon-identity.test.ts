import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/validation/mastodon-host', () => ({
  assertSafeMastodonHost: vi.fn(async (host: string) => {
    if (host === 'internal.example') throw new Error('Mastodon instance resolves to a disallowed address')
    return host.toLowerCase()
  }),
}))

import { verifyMastodonIdentity } from '../../auth/mastodon-identity'

const jsonResponse = (status: number, body: unknown) =>
  ({ status, json: async () => body }) as unknown as Response

describe('verifyMastodonIdentity', () => {
  let fetchImpl: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchImpl = vi.fn(async () => jsonResponse(200, { id: '123' }))
  })

  it('confirms the instance when it accepts the token and returns the same id', async () => {
    const result = await verifyMastodonIdentity({ id: '123', url: 'https://Mastodon.Social/@alice' }, 'tok', fetchImpl as any)
    expect(result).toBe('https://mastodon.social')
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://mastodon.social/api/v1/accounts/verify_credentials')
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(init.redirect).toBe('manual')
  })

  it('refuses a token the claimed instance does not accept (token issued by another server)', async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse(401, { error: 'The access token is invalid' }))
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://mastodon.social/@x' }, 'evil-token', fetchImpl as any)).toBeNull()
  })

  it('refuses when the claimed instance answers for another account id', async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse(200, { id: '999' }))
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://mastodon.social/@x' }, 'tok', fetchImpl as any)).toBeNull()
  })

  it('refuses a redirect instead of following it', async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse(302, null))
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://mastodon.social/@x' }, 'tok', fetchImpl as any)).toBeNull()
  })

  it('refuses a host rejected by the SSRF guard, without fetching', async () => {
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://internal.example/@x' }, 'tok', fetchImpl as any)).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses http, explicit ports, unparsable urls, missing id or token', async () => {
    const cases: Array<[any, string | null]> = [
      [{ id: '123', url: 'http://mastodon.social/@x' }, 'tok'],
      [{ id: '123', url: 'https://mastodon.social:8443/@x' }, 'tok'],
      [{ id: '123', url: 'not a url' }, 'tok'],
      [{ url: 'https://mastodon.social/@x' }, 'tok'],
      [{ id: '123', url: 'https://mastodon.social/@x' }, null],
      [undefined, 'tok'],
    ]
    for (const [profile, token] of cases) {
      expect(await verifyMastodonIdentity(profile, token, fetchImpl as any)).toBeNull()
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses on network error or invalid JSON', async () => {
    fetchImpl.mockRejectedValueOnce(new Error('ECONNRESET'))
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://mastodon.social/@x' }, 'tok', fetchImpl as any)).toBeNull()
    fetchImpl.mockResolvedValueOnce({ status: 200, json: async () => { throw new SyntaxError('bad json') } } as any)
    expect(await verifyMastodonIdentity({ id: '123', url: 'https://mastodon.social/@x' }, 'tok', fetchImpl as any)).toBeNull()
  })
})
