'use client';

import clsx from 'clsx';
import { useSearchParams } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { MapBetaTag, MapUpdatedAt } from '@/components/v3/AppHeader';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { HomePanelProvider } from '@/components/v3/HomePanelState';
import { RelationsMapProvider } from '@/components/v3/RelationsMapState';
import { CommunityMap } from '@/components/v3/map/CommunityMap';
import { SearchMapLinkProvider } from '@/components/v3/search/SearchMapLink';
import type { AccountCardLinked, AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { MapActionsProvider } from '@/hooks/useMapActions';
import { MapReadyProvider } from '@/hooks/useMapReady';
import { usePathname } from '@/i18n/navigation';
import type { GraphVersion } from '@/lib/types/graphMap';
import { desktopMapMode, isDesktopHomePath, type HomeSelection } from '@/lib/v3/desktop';
import { mapAccountParam } from '@/lib/v3/mapAccount';
import { communityParam, focusSubParam, subCommunityParam } from '@/lib/v3/mapParams';
import { V3_APP_COMMUNITY_PATH, V3_COMMUNITY_FEED_PARAM, V3_FROM_ONBOARDING_PARAM, V3_FROM_ONBOARDING_VALUE, V3_MAP_ACCOUNT_PARAM } from '@/lib/v3/routes';

/**
 * DK5 (06/11 ; `docs/etat/ETAT_desktop.md`) : ce que la carte du layout de `/app` partage avec
 * les pages — l'état de l'accueil (communauté choisie, panneau replié, « @ », carte de profil :
 * `HomePanelProvider`), la carte prête (overlay de position de `/app`), « Découvrir ma position »,
 * l'état de la carte de Relations (`RelationsMapProvider`) et ce que la Recherche allume sur la carte
 * (`SearchMapLinkProvider`, DK7). Posés ici, au-dessus de `<main>` et de
 * la carte, pour toutes les largeurs : sur mobile, la carte de la page s'y inscrit comme avant
 * (l'état de l'accueil n'y sert pas).
 *
 * La communauté choisie de l'accueil se lit dans l'adresse (`?community=`, `&sub=`), validée par le
 * catalogue de la version (une clé de sous-communauté de la communauté, sinon la communauté seule) ;
 * hors de l'accueil, rien de choisi.
 */
export function DesktopAppProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const catalog = useCommunities();
  const home = isDesktopHomePath(pathname);
  const community = home ? communityParam(params) : null;
  const sub = subCommunityParam(params, community);
  const known = community !== null && catalog.has(community);
  const selectionKey = known ? `${community}:${sub ?? ''}` : '';
  // `&feed=1` : la communauté arrive sur son feed (un lien vers `/app/feed`), pas sur sa fiche.
  const feedFromAddress = known && params.get(V3_COMMUNITY_FEED_PARAM) === '1';
  // `feed=1` sans communauté : l'entrée Feed de la barre (13/11), le panneau déplié sur le feed.
  const feedPanel = home && params.get(V3_COMMUNITY_FEED_PARAM) === '1';
  // La fin de l'onboarding (11/12) : le panneau déplié, l'overlay de position sur tout l'écran.
  const fromOnboarding = home && params.get(V3_FROM_ONBOARDING_PARAM) === V3_FROM_ONBOARDING_VALUE;
  const selection = useMemo<HomeSelection>(
    () => (selectionKey ? { community: Number(selectionKey.split(':')[0]), sub: selectionKey.split(':')[1] || null } : null),
    [selectionKey],
  );
  return (
    <MapReadyProvider>
      <MapActionsProvider>
        <HomePanelProvider
          basePath={home ? pathname : V3_APP_COMMUNITY_PATH}
          selection={selection}
          onRelations={desktopMapMode(pathname) === 'relations'}
          onSearch={desktopMapMode(pathname) === 'search'}
          feedFromAddress={feedFromAddress}
          feedPanel={feedPanel}
          fromOnboarding={fromOnboarding}
          pathname={pathname}
        >
          <RelationsMapProvider>
            <SearchMapLinkProvider>{children}</SearchMapLinkProvider>
          </RelationsMapProvider>
        </HomePanelProvider>
      </MapActionsProvider>
    </MapReadyProvider>
  );
}

/**
 * **La carte du layout** (desktop seulement, DK5) : montée une fois au-dessus du seuil, elle reste
 * d'une page à l'autre — l'accueil, Relations et la Recherche s'affichent dans le panneau, par-dessus
 * elle ; passer de l'une à l'autre par la barre latérale ne la recharge pas (elle ne dépend que de
 * `version.id`). Les Réglages et `/app/error` sont des pages à part : la carte y est **cachée, pas
 * démontée** (choix de la session, 06/11 : le retour est instantané, sans relire le fond ni les
 * tuiles ; `visibility: hidden` garde la taille du canevas — `display: none` ferait calculer le
 * cadrage sur 0px —, et `inert` lui retire le clavier et la souris).
 *
 * Sous le seuil, rien n'est monté (`useIsDesktop`, faux au rendu serveur et à l'hydratation) : la
 * carte mobile reste celle de la page (`MapScreen`).
 */
export function DesktopMapStage({
  version,
  linked,
  reconnect,
}: {
  version: GraphVersion | null;
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
}) {
  const isDesktop = useIsDesktop();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!isDesktop) return null;
  const mode = desktopMapMode(pathname);
  const home = mode === 'home' && isDesktopHomePath(pathname);
  // `?focus=` et `?account=` ne valent que sur l'accueil, sans communauté choisie.
  const community = home ? communityParam(params) : null;
  const focusSub = home ? focusSubParam(params, community) : null;
  const focusAccount = home ? mapAccountParam(params.get(V3_MAP_ACCOUNT_PARAM) ?? undefined, community) : null;
  const hidden = mode === 'hidden';
  return (
    <div
      data-desktop-map=""
      inert={hidden}
      aria-hidden={hidden || undefined}
      className={clsx('absolute inset-y-0 right-0 left-[88px] isolate overflow-hidden', hidden && 'invisible')}
    >
      <CommunityMap
        version={version}
        mode={mode === 'hidden' ? 'plain' : mode}
        basePath={home ? pathname : V3_APP_COMMUNITY_PATH}
        openCommunity={null}
        openSub={null}
        focusSub={focusSub}
        focusAccount={focusAccount}
        linked={linked}
        reconnect={reconnect}
        mapStretch="auto"
      />
      {/* L'en-tête mobile est caché : la date passe en haut à gauche de la carte (D2 v2), « Version bêta »
          devant elle, sur la même ligne (10/11) — la pilule de communauté (Clusters) reste dessous. */}
      <div className="pointer-events-none absolute top-4 left-5 z-10 flex items-center gap-2">
        <MapBetaTag />
        <MapUpdatedAt updatedAt={version?.calculatedAt ?? null} />
      </div>
    </div>
  );
}

