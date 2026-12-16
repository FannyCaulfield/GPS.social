import { getSession } from '@/lib/auth/session';
import { instanceHost, resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds';
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository';
import type { LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import type { FeedReconnectTargets } from './FeedScreen';

/**
 * Côté serveur, depuis la session : les réseaux liés (Bluesky, Mastodon) et de quoi reconnecter
 * un compte en un clic — le handle Bluesky, l'instance Mastodon, sous le nom de leur réseau
 * (Eurosky, Fediverse : resolveSyncNetworkIds), comme la page Relations. Pour l'écran Feeds.
 */
export async function feedAccounts(): Promise<{ linked: LinkedFeedNetworks; reconnect: FeedReconnectTargets }> {
  const user = (await getSession())?.user;
  const accounts = user?.social_accounts ?? [];

  const syncIds = await resolveSyncNetworkIds(
    accounts,
    null,
    async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
  );

  const reconnect: FeedReconnectTargets = {};
  const bluesky = accounts.find((account) => account.provider === 'bluesky');
  if (bluesky && syncIds.bluesky) reconnect.bluesky = { networkId: syncIds.bluesky, input: bluesky.username ?? '' };
  const mastodon = accounts.find((account) => account.provider === 'mastodon');
  if (mastodon && syncIds.mastodon) reconnect.mastodon = { networkId: syncIds.mastodon, input: instanceHost(mastodon.instance) ?? '' };

  return { linked: { bluesky: Boolean(bluesky), mastodon: Boolean(mastodon) }, reconnect };
}
