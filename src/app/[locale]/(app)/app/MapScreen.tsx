import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { AppHeaderOverMap } from '@/components/v3/AppHeader';
import { CommunitySheet } from '@/components/v3/community/CommunitySheet';
import { HomePanelContent } from '@/components/v3/HomePanel';
import { MobileOnly } from '@/components/v3/MobileOnly';
import { CommunityMap } from '@/components/v3/map/CommunityMap';
import { accountCardTargets } from '@/lib/onboarding/accountCardTargets';
import { graphMapService } from '@/lib/services/graphMapService';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import { searchService } from '@/lib/services/searchService';
import { V3_APP_SEARCH_PATH, V3_FROM_ONBOARDING_PARAM, V3_MAP_ACCOUNT_PARAM, V3_FROM_SEARCH_VALUE } from '@/lib/v3/routes';
import type { GraphMapClustersResponse } from '@/lib/types/graphMap';
import { mapAccountParam } from '@/lib/v3/mapAccount';
import { communityParam, focusSubParam, subCommunityParam } from '@/lib/v3/mapParams';

export { communityParam, focusSubParam, subCommunityParam };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * `?account=<i:… | x:…>` (04/11) : le compte sur lequel centrer la carte, avec sa balise (« Voir sur
 * la carte → » d'une carte de profil) ; ignoré quand une fiche est ouverte. La position vient de la
 * route (118), qui seule décide qui a une place : une clé bien formée ne suffit pas.
 */
export function accountParam(searchParams: SearchParams, community: number | null): string | null {
  return mapAccountParam(searchParams[V3_MAP_ACCOUNT_PARAM], community);
}

/** Les sous-communautés d'une version (C5), en cache par version ; illisibles : aucune. */
async function readClusters(): Promise<GraphMapClustersResponse | null> {
  try {
    return await graphMapService.clusters();
  } catch {
    return null;
  }
}

/**
 * L'écran de la carte des communautés, partagé par `/app` (fin de l'onboarding) et
 * `/app/communaute` (onglet Communautés) — un seul composant carte (ETAT_carte §1).
 *
 * La carte remplit tout l'espace entre le haut de l'écran et la NavTab, l'en-tête posé dessus sur
 * fond transparent, comme la maquette « C — Vue clusters » 93:9757 (14/10) ; derrière le
 * canevas transparent, le fond uni de la page, comme l'écran Cluster 93:9902 (pas de fond galaxie :
 * 14/10). Sur un écran plus large que la colonne de 412px, le canevas prend toute la largeur
 * (`data-map-full-width`, lu par le layout de /app ; 19/10) ; l'en-tête, les contrôles et la
 * liste restent dans la colonne, comme sur les autres onglets.
 *
 * `?community=<id>` ouvre la fiche (`CommunitySheet`) par-dessus la carte, qui se recentre ; la
 * fermer laisse sur la carte, ou ramène à la recherche avec `&from=search` — et, venue de la recherche,
 * la carte la montre à son échelle (17/11 : une sous-communauté à l'échelle Sous-communautés). Un numéro hors de la
 * version en cours (catalogue, C6) n'ouvre rien. `&sub=<C.k>` (C5) : la fiche de la sous-communauté
 * (une clé hors des sous-communautés de la version : la fiche de la communauté). La fiche d'une
 * communauté liste ses sous-communautés (route des sous-communautés, en cache par version).
 * `?focus=<C.k>` (03/11) : la carte glisse vers la bulle de cette sous-communauté (échelle Clusters),
 * sans fiche — « Voir sur la carte → » de la fiche ouverte depuis une carte de profil.
 * `?account=<clé>` (04/11) : la carte à l'échelle Réseau sur ce compte, une balise et son nom —
 * « Voir sur la carte → » d'une carte de profil.
 * Desktop (à partir de 1024px, `docs/etat/ETAT_desktop.md`) : c'est l'accueil. Depuis DK5, la carte
 * vit dans le layout de `/app` (`DesktopMapStage`, gardée d'une page à l'autre) et cette page ne rend
 * que le contenu du panneau (`HomePanelContent` : la fiche de la communauté choisie, le feed), dans
 * `<main>`, la zone qui défile du panneau ; la carte mobile, l'en-tête et la fiche mobile
 * (`CommunitySheet`, une sheet qui bloque la carte) ne se montent que sous le seuil (`MobileOnly`).
 * La communauté choisie (DK2) est lue dans l'adresse par le layout (`DesktopAppProviders`).
 * `overlay` : l'overlay de position de `/app`, qui attend que la carte soit prête (useMapReady) ;
 * son « Découvrir ma position » recentre la carte sur ma position (useMapActions, C2). Sur desktop,
 * il est dans `<main>`, donc dans le panneau : son `position: fixed` couvre tout l'écran (le verre du
 * panneau est posé sur un fond à part, `HomePanelFrame`).
 * Les cibles de la carte de profil (réseaux liés, reconnexion) servent à la fiche ET aux noms
 * de la carte (C2 : tap sur un nom).
 */
export async function MapScreen({ basePath, searchParams, overlay }: { basePath: string; searchParams: SearchParams; overlay?: ReactNode }) {
  const t = await getTranslations('v3App.map');
  const community = communityParam(searchParams);
  const subParam = subCommunityParam(searchParams, community);
  const focusSub = focusSubParam(searchParams, community);
  const focusAccount = accountParam(searchParams, community);
  const fromSearch = searchParams[V3_FROM_ONBOARDING_PARAM] === V3_FROM_SEARCH_VALUE;
  const [version, targets, known, clusters] = await Promise.all([
    graphMapService.currentVersion(),
    accountCardTargets((await getSession())?.user?.social_accounts ?? []),
    community === null ? false : communityCatalogService.has(community),
    community === null ? null : readClusters(),
  ]);
  // Les sous-communautés de la communauté ouverte, les plus grosses d'abord (le bloc de sa fiche).
  const subCommunities = (clusters?.clusters ?? [])
    .filter((c) => c.community === community)
    .sort((a, b) => b.size - a.size)
    .map((c) => ({ key: c.key, size: c.size }));
  const sub = subParam !== null ? subCommunities.find((c) => c.key === subParam) ?? null : null;

  return (
    <>
      <div data-map-full-width className="relative isolate min-h-0 flex-1 overflow-hidden desktop:hidden">
        <h1 className="sr-only">{t('title')}</h1>
        {/* Mobile : la carte de la page. Desktop (DK5) : celle du layout (`DesktopMapStage`), gardée
            d'une page à l'autre ; celle-ci n'est pas montée (une seule carte, un seul canevas). */}
        <MobileOnly>
        <CommunityMap
          version={version}
          basePath={basePath}
          openCommunity={community}
          openSub={sub?.key ?? null}
          focusSub={focusSub}
          focusAccount={focusAccount}
          linked={targets.linked}
          reconnect={targets.reconnect}
          showOpened={fromSearch}
        />
        </MobileOnly>
        <AppHeaderOverMap updatedAt={version?.calculatedAt ?? null} />
      </div>
      {/* Desktop : le contenu du panneau de l'accueil (la fiche, le feed), dans `<main>`. */}
      <h1 className="sr-only hidden desktop:block">{t('title')}</h1>
      <HomePanelContent linked={targets.linked} reconnect={targets.reconnect} fromSearch={fromSearch} />
      {community !== null && known ? (
        <MobileOnly>
        <CommunitySheet
          key={`${community}:${sub?.key ?? ''}`}
          community={community}
          sub={sub?.key ?? null}
          subCommunities={sub ? [] : subCommunities}
          size={sub ? sub.size : await searchService.communitySize(community)}
          basePath={basePath}
          fromSearch={fromSearch}
          linked={targets.linked}
          reconnect={targets.reconnect}
          closeHref={fromSearch ? V3_APP_SEARCH_PATH : basePath}
        />
        </MobileOnly>
      ) : null}
      {overlay}
    </>
  );
}
