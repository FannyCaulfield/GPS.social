import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { V3_APP_COMMUNITY_PATH } from '@/lib/v3/routes';
import { MapScreen } from '../MapScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.map');
  return { title: t('metaTitle') };
}

/**
 * /app/communaute — l'onglet Communautés de la NavTab (13/10), cible de « explorez la
 * carte → » de la recherche : la carte des communautés (MapScreen). `/app` reste la fin de
 * l'onboarding (overlay de position). Garde de session dans le layout de l'app.
 *
 * `?community=<id>` (tap sur la carte, ou carte de communauté de la recherche avec `&from=search`) :
 * la fiche de la communauté s'ouvre par-dessus (CommunitySheet, Figma Cluster_Sheet 93:11255).
 */
export default async function AppCommunityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <MapScreen basePath={V3_APP_COMMUNITY_PATH} searchParams={await searchParams} />;
}
