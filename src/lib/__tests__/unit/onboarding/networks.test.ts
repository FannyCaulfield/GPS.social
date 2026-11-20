import { describe, expect, it } from 'vitest'
import { getUnlinkedNetworks } from '@/lib/onboarding/networks'

/** « Ajouter un autre réseau » : les réseaux encore à lier, dans l'ordre de l'écran 2. */
describe('getUnlinkedNetworks', () => {
  const ids = (accounts: { provider: string }[]) => getUnlinkedNetworks({ social_accounts: accounts }).map((n) => n.id)

  it('rien de lié : toutes les cartes visibles session ouverte (liaison seule comprise)', () => {
    expect(ids([])).toEqual(['mastodon', 'bluesky', 'eurosky', 'fediverse', 'linkedin', 'youtube', 'twitter'])
  })

  it('Mastodon et Bluesky liés : Eurosky sort avec Bluesky, Fediverse avec Mastodon (même provider)', () => {
    expect(ids([{ provider: 'mastodon' }, { provider: 'bluesky' }])).toEqual(['linkedin', 'youtube', 'twitter'])
  })

  it('un compte Fediverse (stocké en mastodon) grise aussi Mastodon : un seul compte de la famille', () => {
    expect(ids([{ provider: 'mastodon' }])).not.toContain('mastodon')
    expect(ids([{ provider: 'mastodon' }])).not.toContain('fediverse')
  })

  it('tout lié : liste vide (pas de carte)', () => {
    const all = ['mastodon', 'bluesky', 'linkedin', 'youtube', 'twitter'].map((provider) => ({ provider }))
    expect(ids(all)).toEqual([])
  })
})
