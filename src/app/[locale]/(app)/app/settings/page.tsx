import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { AppHeader } from '@/components/v3/AppHeader';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import { resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds';
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository';
import { pgSupporterRepository } from '@/lib/repositories/network/pg-supporter-repository';
import { pgViewerCommunityRepository } from '@/lib/repositories/graph/pg-viewer-community-repository';
import { graphCacheResetEnabled } from '@/lib/services/graphCacheReset';
import logger from '@/lib/log_utils';
import { memberIdentitiesOf } from '@/lib/services/memberIdentityService';
import { accountHandle, settingsNetworkRows } from '@/lib/v3/settingsNetworks';
import { SettingsScreen } from './SettingsScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings');
  return { title: t('metaTitle') };
}

/**
 * /app/settings — Réglages v3 (voir SettingsScreen). Garde de session dans le layout de l'app.
 * L'en-tête de l'app (logo + loupe) est au-dessus du titre « Réglages » depuis le 13/10 :
 * la recherche s'ouvre de tous les onglets. La maquette ne le dessine pas sur cet écran.
 *
 * Côté serveur : les réseaux liés, chacun sous son nom — un compte `bluesky` en `.eurosky.social`
 * est Eurosky, un compte `mastodon` sur une instance Fediverse (Pixelfed, Misskey…) est Fediverse
 * (resolveSyncNetworkIds, lecture de instances.fediverse_instances) — et le compte affiché. Le
 * bouton de dev « Vider le cache de la carte » n'apparaît qu'avec DEV_CACHE_RESET=on (la beta).
 * Mon nom et ma photo : mon identité (network.member_identity, 102), comme les autres me voient ;
 * sans elle, le nom et la photo de la session.
 */
export default async function AppSettingsPage() {
  const user = (await getSession())?.user;
  const accounts = user?.social_accounts ?? [];

  const syncIds = await resolveSyncNetworkIds(
    accounts,
    null,
    async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
  );
  const [identities, profileTags, supporter] = user?.id
    ? await Promise.all([
        memberIdentitiesOf(user.id, [user.id], 'settings.page'),
        // Les étiquettes de ma carte de profil, sous « Visibilité sur le graphe » (10/11) ;
        // jamais bloquant.
        pgViewerCommunityRepository.ownProfileCommunity(user.id).catch((error: unknown) => {
          logger.logWarning('Page', '/app/settings', 'Profile community unavailable', user.id, {
            reason: error instanceof Error ? error.message : String(error),
          });
          return null;
        }),
        // Le badge « Soutien » de ma carte (133) ; jamais bloquant.
        pgSupporterRepository.userSupporter(user.id).catch((error: unknown) => {
          logger.logWarning('Page', '/app/settings', 'Supporter badge unavailable', user.id, {
            reason: error instanceof Error ? error.message : String(error),
          });
          return false;
        }),
      ])
    : [undefined, null, false];
  const me = user?.id ? identities?.get(user.id) : undefined;
  const linkedIds: OnboardingNetworkId[] = [
    ...Object.values(syncIds),
    ...(['twitter', 'linkedin'] as const).filter((provider) => accounts.some((account) => account.provider === provider)),
  ];

  return (
    <>
      <AppHeader />
      <SettingsScreen
        rows={settingsNetworkRows(linkedIds).map((row) => {
          const account = row.linked ? accounts.find((candidate) => candidate.provider === row.provider) : undefined;
          return { ...row, handle: account ? accountHandle(account) : null };
        })}
        account={{
          userId: user?.id ?? '',
          name: me?.name ?? user?.name ?? user?.twitter_username ?? user?.bluesky_username ?? user?.mastodon_username ?? '',
          image: me ? me.avatarUrl : user?.twitter_image || user?.bluesky_image || user?.mastodon_image || user?.image || null,
        }}
        devCacheReset={graphCacheResetEnabled()}
        profileTags={profileTags}
        supporter={supporter}
  />
    </>
  );
}
