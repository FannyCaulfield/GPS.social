import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { AppHeader } from '@/components/v3/AppHeader';
import { instanceHost, resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds';
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository';
import { MY_NETWORK_TABS } from '@/lib/types/myNetwork';
import { V3_RELATIONS_TAB_PARAM } from '@/lib/v3/routes';
import { RailResetBoundary } from '@/components/v3/RailResetBoundary';
import logger from '@/lib/log_utils';
import { followJobService } from '@/lib/services/followJobService';
import { RelationsScreen, type RelationsReconnectTargets } from './RelationsScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.network');
  return { title: t('metaTitle') };
}

/**
 * /app/network — onglet Relations de l'app v3 (voir RelationsScreen). Garde de session dans le
 * layout de l'app.
 *
 * Côté serveur, depuis la session : `automatic_reconnect` (onglets, onglet d'arrivée) et de quoi
 * reconnecter un réseau en un clic — le handle Bluesky, l'instance Mastodon, sous le nom de leur
 * réseau (Eurosky, Fediverse : resolveSyncNetworkIds), comme `defaultHandle` de l'ancien BlueSkyLogin.
 * La question « on continue ? » de la reconnexion automatique (18/12) : lue en base ici, pour que l'écran le
 * sache dès l'arrivée (`followJobService.automaticConfirmDue`) ; une lecture en échec ne bloque pas la page
 * (le serveur refuse de toute façon de suivre sans clic tant qu'elle est due).
 * `?tab=<onglet>` (05/11) : l'écran s'ouvre sur cet onglet (bandeau de fin de récupération d'un
 * membre qui revient : « Vous suit » ou « Suivi », selon ce qui a changé).
 */
export default async function AppNetworkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawTab = (await searchParams)[V3_RELATIONS_TAB_PARAM];
  const initialTab = MY_NETWORK_TABS.find((tab) => tab === rawTab) ?? null;
  const user = (await getSession())?.user;
  const accounts = user?.social_accounts ?? [];

  const syncIds = await resolveSyncNetworkIds(
    accounts,
    null,
    async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
  );

  let autoConfirmDue = false;
  if (user?.id && user.automatic_reconnect) {
    try {
      autoConfirmDue = await followJobService.automaticConfirmDue(user.id);
    } catch (error) {
      logger.logWarning('Page', '/app/network', 'Automatic follow confirmation not read', user.id, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const reconnect: RelationsReconnectTargets = {};
  const bluesky = accounts.find((account) => account.provider === 'bluesky');
  if (bluesky && syncIds.bluesky) reconnect.bluesky = { networkId: syncIds.bluesky, input: bluesky.username ?? '' };
  const mastodon = accounts.find((account) => account.provider === 'mastodon');
  if (mastodon && syncIds.mastodon) reconnect.mastodon = { networkId: syncIds.mastodon, input: instanceHost(mastodon.instance) ?? '' };
  if (accounts.some((account) => account.provider === 'youtube')) reconnect.youtube = { networkId: 'youtube', input: '' };

  return (
    <>
      <AppHeader />
      {/* Desktop : une entrée de la barre latérale remet l'écran à zéro (13/11). */}
      <RailResetBoundary>
        <RelationsScreen
          autoReconnect={Boolean(user?.automatic_reconnect)}
          autoConfirmDue={autoConfirmDue}
          reconnect={reconnect}
          mastodonInstance={mastodon ? instanceHost(mastodon.instance) : null}
          initialTab={initialTab}
        />
      </RailResetBoundary>
    </>
  );
}
