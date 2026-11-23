import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import { readResponseJson } from '@/lib/security/boundedResponse'

/**
 * Confirms that a Mastodon sign-in really belongs to the instance named in its profile.
 *
 * The app derives the account's instance from `profile.url`, and `profile` is returned by the
 * server the person signed in with. A hostile server can claim any `id` together with any `url`
 * (e.g. `https://mastodon.social/@x`): without this check it would be matched to the member who
 * owns that id on that instance, and get their session. So we ask the claimed instance itself:
 * its `verify_credentials` must accept the access token just received and return the same id.
 * A token issued by another server is rejected there.
 *
 * Returns the confirmed instance origin (`https://host`), or null. Never throws: any doubt
 * (bad url, unsafe host, network error, other status, other id) refuses the sign-in.
 */

const VERIFY_TIMEOUT_MS = 10_000

export async function verifyMastodonIdentity(
  profile: { id?: unknown; url?: unknown } | null | undefined,
  accessToken: string | null | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (!profile || !accessToken || typeof profile.url !== 'string') return null
  if (profile.id === undefined || profile.id === null || String(profile.id) === '') return null

  let claimed: URL
  try {
    claimed = new URL(profile.url)
  } catch {
    return null
  }
  if (claimed.protocol !== 'https:' || claimed.port !== '') return null

  let host: string
  try {
    host = await assertSafeMastodonHost(claimed.hostname)
  } catch {
    return null
  }

  try {
    const response = await fetchImpl(`https://${host}/api/v1/accounts/verify_credentials`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    })
    if (response.status !== 200) return null
    const data = await readResponseJson<{ id?: unknown } | null>(response)
    if (data?.id === undefined || data?.id === null || String(data.id) !== String(profile.id)) return null
    return `https://${host}`
  } catch {
    return null
  }
}
