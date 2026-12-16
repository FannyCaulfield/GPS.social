import { cache } from 'react'
import type { AccountCardLinked, AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard'
import { instanceHost, resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds'
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository'

type SessionAccount = { provider: string; username?: string | null; instance?: string | null }

/**
 * Côté serveur, depuis la session : les réseaux liés (sur lesquels on peut suivre quelqu'un) et de
 * quoi reconnecter un compte en un clic — le handle Bluesky, l'instance Mastodon, sous le nom de
 * leur réseau (Eurosky, Fediverse : resolveSyncNetworkIds). Le calcul des pages Feeds et
 * Relations, partagé par les pages Recherche et Communauté (carte de profil, `useAccountCard`).
 */
async function readAccountCardTargets(
  accounts: readonly SessionAccount[],
): Promise<{ linked: AccountCardLinked; reconnect: AccountCardReconnectTargets }> {
  const syncIds = await resolveSyncNetworkIds(
    accounts as Parameters<typeof resolveSyncNetworkIds>[0],
    null,
    async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
  )

  const reconnect: AccountCardReconnectTargets = {}
  const bluesky = accounts.find((account) => account.provider === 'bluesky')
  if (bluesky && syncIds.bluesky) reconnect.bluesky = { networkId: syncIds.bluesky, input: bluesky.username ?? '' }
  const mastodon = accounts.find((account) => account.provider === 'mastodon')
  if (mastodon && syncIds.mastodon) reconnect.mastodon = { networkId: syncIds.mastodon, input: instanceHost(mastodon.instance) ?? '' }

  return { linked: { bluesky: Boolean(bluesky), mastodon: Boolean(mastodon) }, reconnect }
}

/**
 * Une lecture par rendu (charge, piste 15) : le layout de `/app` et la page de la carte la demandent avec
 * les comptes de la même session (`getSession`, même tableau) ; `cache` de React la partage. Hors d'un
 * rendu serveur (route, test), chaque appel lit.
 */
export const accountCardTargets = cache(readAccountCardTargets)
