import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { PositionLoadingOverlay } from '@/components/v3/PositionLoadingOverlay';
import { memberIdentitiesOf } from '@/lib/services/memberIdentityService';
import { linkedBadgeNetworks } from '@/lib/v3/positionOverlay';
import { V3_APP_PATH, V3_FROM_ONBOARDING_PARAM, V3_FROM_ONBOARDING_VALUE } from '@/lib/v3/routes';
import { MapScreen } from './MapScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.map');
  return { title: t('metaTitle') };
}

/**
 * /app — la carte des communautés (MapScreen), fin de l'onboarding. Garde de session dans le
 * layout.
 *
 * Arrivée depuis l'onboarding (?from=onboarding, posé par finishOnboarding) → overlay « Calcul de
 * votre position » par-dessus la carte ; il attend le premier rendu de la carte (useMapReady) et
 * retire le paramètre de l'URL. Rechargement ou visite directe : pas d'overlay. Mon nom et ma photo :
 * mon identité (102), sinon ceux de la session.
 */
export default async function AppMapPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const fromOnboarding = params[V3_FROM_ONBOARDING_PARAM] === V3_FROM_ONBOARDING_VALUE;

  let overlay = null;
  if (fromOnboarding) {
    const user = (await getSession())?.user;
    const me = user?.id ? (await memberIdentitiesOf(user.id, [user.id], 'app.page')).get(user.id) : undefined;
    overlay = (
      <PositionLoadingOverlay
        accountName={me?.name ?? user?.name ?? user?.twitter_username ?? user?.bluesky_username ?? user?.mastodon_username ?? ''}
        accountImage={me ? me.avatarUrl : user?.twitter_image || user?.bluesky_image || user?.mastodon_image || user?.image || null}
        networks={linkedBadgeNetworks(user?.social_accounts)}
      />
    );
  }

  return <MapScreen basePath={V3_APP_PATH} searchParams={params} overlay={overlay} />;
}
