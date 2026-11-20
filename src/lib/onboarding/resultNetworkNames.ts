import { getTranslations } from 'next-intl/server';
import type { OnboardingResultProvider } from '@/lib/types/onboarding';
import { resolveSyncNetworkIds } from './syncNetworkIds';

type LinkedAccount = { provider: string; username?: string | null; instance?: string | null };

/**
 * Nom affiché de chaque source de GET /api/onboarding/results (serveur). La route range Eurosky
 * sous `bluesky` : le handle dit lequel des deux nommer. `mastodon` / `fediverse` sont déjà
 * distingués par la route — pas de recherche d'instance ici.
 */
export async function getResultNetworkNames(
  accounts: readonly LinkedAccount[] | undefined,
): Promise<Record<OnboardingResultProvider, string>> {
  const t = await getTranslations('landingUpload.networks');
  const syncIds = await resolveSyncNetworkIds(accounts, null, async () => null);
  return {
    mastodon: t('mastodon'),
    bluesky: t(syncIds.bluesky ?? 'bluesky'),
    fediverse: t('fediverse'),
    linkedin: t('linkedin'),
    youtube: t('youtube'),
    twitter: t('twitter'),
  };
}
