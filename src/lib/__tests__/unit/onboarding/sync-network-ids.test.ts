import { describe, expect, it, vi } from 'vitest'
import { instanceHost, resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds'

/** Nom de chaque ligne de sync : Fediverse et Eurosky, pas le provider stocké (mastodon, bluesky). */
describe('resolveSyncNetworkIds', () => {
  const types: Record<string, string> = { 'pixelfed.social': 'pixelfed', 'mastodon.social': 'mastodon' }
  const lookup = vi.fn(async (host: string) => types[host] ?? null)

  it('compte mastodon sur une instance Pixelfed (fediverse_instances) → Fediverse', async () => {
    expect(await resolveSyncNetworkIds([{ provider: 'mastodon', instance: 'https://pixelfed.social' }], null, lookup)).toEqual({
      mastodon: 'fediverse',
    })
  })

  it('serveur Mastodon, même connecté par la carte Fediverse, ou instance inconnue → Mastodon', async () => {
    expect(await resolveSyncNetworkIds([{ provider: 'mastodon', instance: 'https://mastodon.social' }], null, lookup)).toEqual({ mastodon: 'mastodon' })
    expect(await resolveSyncNetworkIds([{ provider: 'mastodon', instance: 'https://piaille.fr' }], null, lookup)).toEqual({ mastodon: 'mastodon' })
  })

  it('recherche d’instance en échec : Mastodon, sans lever', async () => {
    const enPanne = vi.fn(async () => {
      throw new Error('permission denied')
    })
    expect(await resolveSyncNetworkIds([{ provider: 'mastodon', instance: 'https://pixelfed.social' }], null, enPanne)).toEqual({ mastodon: 'mastodon' })
  })

  it('handle en .eurosky.social → Eurosky ; sinon Bluesky', async () => {
    expect(await resolveSyncNetworkIds([{ provider: 'bluesky', username: 'Ada.Eurosky.Social' }], null, lookup)).toEqual({ bluesky: 'eurosky' })
    expect(await resolveSyncNetworkIds([{ provider: 'bluesky', username: 'ada.bsky.social' }], null, lookup)).toEqual({ bluesky: 'bluesky' })
  })

  it('le réseau qui vient d’être connecté l’emporte', async () => {
    const ids = await resolveSyncNetworkIds(
      [{ provider: 'bluesky', username: 'ada.custom.fr' }, { provider: 'youtube' }],
      { id: 'eurosky', provider: 'bluesky' },
      lookup,
    )
    expect(ids).toEqual({ bluesky: 'eurosky', youtube: 'youtube' })
  })
})

describe('instanceHost', () => {
  it.each([
    ['https://Pixelfed.social/', 'pixelfed.social'],
    ['pixelfed.social', 'pixelfed.social'],
    [null, null],
    ['', null],
  ])('%s → %s', (input, host) => expect(instanceHost(input)).toBe(host))
})
