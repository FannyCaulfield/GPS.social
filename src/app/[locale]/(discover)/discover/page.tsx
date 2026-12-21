import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { CommunitiesProvider } from '@/components/v3/CommunitiesProvider';
import { DiscoverScreen } from '@/components/v3/discover/DiscoverScreen';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import { graphMapService } from '@/lib/services/graphMapService';
import { mapSettingsService } from '@/lib/services/mapSettingsService';
import { MapSettingsProvider } from '@/components/v3/map/MapSettingsProvider';
import { StatsService } from '@/lib/services/statsServices';
import { pgStatsRepository } from '@/lib/repositories/cache/pg-stats-repository';
import { discoverEntryRedirect } from '@/lib/v3/discover';
import { V3_PUBLIC_MAP_PATH } from '@/lib/v3/routes';
import { publicAlternates } from '@/lib/v3/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Discover');
  return {
    title: t('metaTitle'),
    alternates: publicAlternates(V3_PUBLIC_MAP_PATH, await getLocale()),
  };
}

/**
 * `/discover` — « Explorer incognito » de la Landing : la carte v3 sans compte (13/11 et 16/11 ;
 * `docs/etat/ETAT_discover.md`). Remplace, au même chemin, la page de l'ancien front.
 *
 * Dans son propre groupe, hors des gardes de `/app` et de `(entry)`. L'aiguillage est le seul du v3,
 * `v3EntryTarget` : sans session, la page ; un membre onboardé, sa carte (`/app/communaute`) ; une session
 * pas encore onboardée, son onboarding.
 *
 * Le catalogue (noms, teintes) et la version du graphe sont lus ici, côté serveur, comme le layout de `/app`
 * (`communityCatalogService`, `graphMapService`) : rien n'y dépend d'une session. Les chiffres de la carte
 * de chiffres (16/11, trois) : le nombre de communautés du catalogue ; les relations (abonnés +
 * abonnements des membres, les stats globales en cache : le chiffre de la Landing) ; les comptes sur la
 * carte (la somme des tailles de TOUTES les communautés, masquées comprises : leurs comptes restent des
 * points de la carte ; en cache). Un chiffre
 * illisible : sa ligne est masquée.
 */
export default async function DiscoverPage() {
  const elsewhere = discoverEntryRedirect((await getSession())?.user);
  if (elsewhere) redirect(`/${await getLocale()}${elsewhere}`);
  // Les réglages de la carte de `/admin` (17/12) : la taille et l'échelle des comptes, comme dans l'app.
  const [catalog, version, graph, global, mapSettings] = await Promise.all([
    communityCatalogService.current(),
    graphMapService.currentVersion().catch(() => null),
    graphMapService.allCommunities().catch(() => null),
    new StatsService(pgStatsRepository).getGlobalStats().catch(() => null),
    mapSettingsService.read(),
  ]);
  const accounts = graph ? graph.communities.reduce((sum, c) => sum + (Number.isFinite(c.size) ? c.size : 0), 0) : null;
  // La taille de chaque communauté : le départage de la recherche à longueur de nom égale (26/11).
  const communitySizes = Object.fromEntries((graph?.communities ?? []).filter((c) => Number.isFinite(c.size)).map((c) => [c.id, c.size]));
  const relations = global ? global.connections.followers + global.connections.following : null;
  const stats = {
    communities: catalog?.communities.length ?? graph?.communities.length ?? 0,
    relations: relations || null,
    accounts: accounts || null,
  };

  return (
    <CommunitiesProvider catalog={catalog}>
      <MapSettingsProvider settings={mapSettings}>
        <ThemeRoot className="relative isolate h-svh overflow-hidden bg-page text-on-bg">
          <DiscoverScreen version={version} catalog={catalog} stats={stats} communitySizes={communitySizes} />
        </ThemeRoot>
      </MapSettingsProvider>
    </CommunitiesProvider>
  );
}
