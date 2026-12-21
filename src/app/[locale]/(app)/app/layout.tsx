import { Suspense, type ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { AppEntryNote } from '@/components/v3/AppEntryNote';
import { AppScrollShell } from '@/components/v3/AppScrollShell';
import { AppStatusProvider } from '@/components/v3/AppStatusProvider';
import { AppSyncWatcher } from '@/components/v3/AppSyncBanner';
import { AppViewModePing } from '@/components/v3/AppViewModePing';
import { CommunitiesProvider } from '@/components/v3/CommunitiesProvider';
import { DesktopAppProviders, DesktopMapStage } from '@/components/v3/DesktopMapStage';
import { DesktopRail } from '@/components/v3/DesktopRail';
import { FeedConsentPrompt } from '@/components/v3/feed/FeedConsentPrompt';
import { FeedCacheProvider } from '@/components/v3/FeedCacheProvider';
import { IdentityNotice } from '@/components/v3/IdentityNotice';
import { InviteBanner } from '@/components/v3/invite/InviteEntries';
import { InviteProvider } from '@/components/v3/invite/InviteProvider';
import { VideoShareProvider } from '@/components/v3/feed/VideoShareProvider';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { TipBubble } from '@/components/v3/TipBubble';
import { SurveyBanner } from '@/components/v3/survey/SurveyEntries';
import { ViewerAccountsProvider } from '@/components/v3/ViewerAccountsProvider';
import { accountCardTargets } from '@/lib/onboarding/accountCardTargets';
import { appStatusService, type AppStatusSnapshot } from '@/lib/services/appStatusService';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import { graphMapService } from '@/lib/services/graphMapService';
import { mapSettingsService } from '@/lib/services/mapSettingsService';
import { MapSettingsProvider } from '@/components/v3/map/MapSettingsProvider';
import { identityNoticeFor } from '@/lib/services/memberIdentityService';
import { ZoneIntl } from '@/i18n/ZoneIntl';
import { v3EntryTarget } from '@/lib/v3/entry';
import { V3_APP_PATH } from '@/lib/v3/routes';

export const dynamic = 'force-dynamic';

/**
 * Shell de l'app v3 — /app et ses onglets (Communautés, Relations, Feeds, Réglages).
 *
 * Garde (v3EntryTarget, la même que la home et `(entry)`) : pas de session → Landing ;
 * has_onboarded = false → choix du réseau. Aiguillage, pas protection : un layout n'est pas
 * réexécuté lors d'une navigation client entre onglets.
 *
 * Colonne de 100svh : contenu en flex-1 (défile seul), NavTab en bas avec la safe-area, posée
 * par-dessus le bas du contenu pour pouvoir partir au défilement (AppScrollShell ; `overflow-clip` :
 * la barre rentrée ne dépasse pas, et ne peut pas faire défiler le shell). Au-delà de
 * 412px, colonne centrée, le fond de la NavTab s'étend — sauf la carte des communautés
 * (`data-map-full-width`, MapScreen), dont le canevas prend toute la largeur (19/10).
 * `v3-app-shell` : tant que ce shell est monté, le document lui-même ne défile pas (règle de
 * globals.css) — sinon, sur téléphone, il dépassait le shell et emportait la NavTab.
 * Un seul SSE ici, et seulement pendant une récupération : celui du suivi des syncs
 * (AppSyncWatcher) ; les écrans ouvrent le leur (GraphDataProvider, useFollowJob…).
 * Les communautés de la version en cours du graphe (noms, teintes : C6) sont lues ici, une fois,
 * pour tous les onglets (`CommunitiesProvider`) ; illisibles, les écrans s'affichent sans elles.
 * « Vos posts dans les feeds » (`FeedConsentPrompt`, 131, 10/11) : la sheet d'information du
 * partage des posts par défaut, une fois, à qui n'a jamais répondu — sur toutes les pages, après
 * l'overlay de fin d'onboarding. « Un seul nom pour vos comptes » (`IdentityNotice`, 103) : la
 * sheet due une fois à un membre dont les comptes se rejoignent sous une identité, après la
 * première ; une lecture en base quand elle a déjà été vue.
 * L'état de la personne (`AppStatusProvider`, lot 3 de la charge, 16/12/2026) : syncs, archives, dernier
 * suivi, dernier retrait, sheet des posts vue, lus ici une fois ; les écrans ne relisent leurs routes que
 * tant qu'un job tourne (ou si cette lecture a échoué).
 * La mémoire de Feeds (`FeedCacheProvider`, F12, 05/11) : revenu d'un autre onglet dans les 15 min,
 * on retrouve la pastille quittée au même endroit ; en mémoire seulement, propre à la personne.
 * Les comptes de la personne (`ViewerAccountsProvider`, 03/11) : où mènent les pseudos d'une carte
 * de profil, et les cibles de suivi de la fiche de communauté ouverte depuis une carte.
 * La fin de la récupération des réseaux (`AppSyncWatcher`, 03/11) : un seul suivi des syncs pour
 * tous les onglets, le bandeau du haut « en cours » au retour d'un détour, puis celui de fin quand
 * les syncs en cours à l'arrivée sont finis ; rien n'est lu en continu si rien ne tourne.
 * L'avis des beta testeurs (`SurveyBanner`, 13/11) : le bandeau du haut, à chaque visite tant que la
 * première partie n'est pas envoyée, après l'overlay de position. Les bandeaux du haut (récupération, avis
 * beta, invitation) partagent une colonne : affichés ensemble, ils s'empilent (11/12).
 * Inviter son réseau (`InviteProvider`, 10/12) : une sheet Publier en
 * mode invitation pour toute l'app (`openInvite` : le bandeau `InviteBanner`, une seule fois après
 * Communauté, Feeds et Relations vus ; les Réglages ; la barre desktop ; la carte « Vous êtes ici »).
 * Partager une vidéo YouTube (`VideoShareProvider`, 10/12) : la sheet
 * Publier, la vidéo jointe, ouverte par « Partager » de toute carte vidéo de l'app (`openShare`).
 * Le tutoriel (`TipBubble`, 10/12) : une astuce au premier passage sur la
 * carte, Relations, Feeds et la Recherche — une bulle à côté de l'élément montré, une à la fois, quand ni
 * overlay ni sheet n'occupe l'écran, sous les bandeaux du haut ; retenue sur l'appareil.
 * Desktop (à partir de 1024px, DK1, `docs/etat/ETAT_desktop.md`) : le shell passe en ligne — la
 * barre latérale (`DesktopRail`, cachée sous le seuil) à gauche, `<main>` à droite ; la NavTab et
 * l'en-tête mobile sont cachés en CSS. `AppViewModePing` : `app_view_desktop` / `app_view_mobile`.
 * DK5 (06/11) : **la carte des communautés vit ici au-dessus du seuil** (`DesktopMapStage`,
 * montée une fois, gardée d'une page à l'autre) ; l'accueil, Relations et la Recherche s'affichent
 * dans le panneau, par-dessus elle (`AppScrollShell`, `HomePanelFrame`). L'état partagé de la carte
 * et des pages (`DesktopAppProviders`) est posé ici pour toutes les largeurs. La version du graphe
 * est lue ici (5 min dans Redis) : la carte ne dépend que d'elle.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  const target = v3EntryTarget(session?.user);
  if (target !== V3_APP_PATH) redirect(`/${await getLocale()}${target}`);
  const userId = session?.user?.id ?? null;
  // L'état de la personne pour tout le shell (lot 3 de la charge) : une lecture ici au lieu de six
  // appels des écrans à chaque arrivée. La sheet « Un seul nom » y prend l'état de celle des posts.
  const statusRead = userId ? appStatusService.snapshot(userId, true) : Promise.resolve({} as AppStatusSnapshot);
  // Les réglages de la carte de `/admin` (17/12, Redis, la carte d'avant sans eux) : lus ici avec le reste.
  const [catalog, notice, viewer, version, status, mapSettings] = await Promise.all([
    communityCatalogService.current(),
    userId
      ? identityNoticeFor(
          userId,
          session?.user?.social_accounts ?? [],
          statusRead.then((read) => (read.feedConsent ? read.feedConsent.seenAt !== null : undefined)),
        )
      : null,
    accountCardTargets(session?.user?.social_accounts ?? []),
    graphMapService.currentVersion().catch(() => null),
    statusRead,
    mapSettingsService.read(),
  ]);
  const hasPostingAccount = viewer.linked.bluesky || viewer.linked.mastodon;
  // La sheet du partage des posts (131) n'est montée que si elle est due (ou l'état illisible) : plus
  // de lecture des consentements à chaque arrivée pour qui y a déjà répondu.
  const feedConsentDue = hasPostingAccount && (status.feedConsent === undefined || status.feedConsent.seenAt === null);

  return (
    <ZoneIntl zone="app">
    <CommunitiesProvider catalog={catalog}>
    <MapSettingsProvider settings={mapSettings}>
    <ViewerAccountsProvider linked={viewer.linked} reconnect={viewer.reconnect}>
    <FeedCacheProvider viewerId={session?.user?.id ?? null}>
    <AppStatusProvider snapshot={status}>
    <ThemeRoot className="v3-app-shell relative flex h-svh flex-col overflow-clip bg-page font-body text-on-bg desktop:flex-row">
      <DesktopAppProviders>
      <InviteProvider>
      <VideoShareProvider>
        <DesktopRail />
        <DesktopMapStage version={version} linked={viewer.linked} reconnect={viewer.reconnect} />
        <AppScrollShell>{children}</AppScrollShell>
        {/* La sheet d'information du partage des posts (131) : à la première ouverture de l'app. */}
        {feedConsentDue ? (
          <Suspense fallback={null}>
            <FeedConsentPrompt hasPostingAccount={hasPostingAccount} />
          </Suspense>
        ) : null}
        {notice ? <IdentityNotice notice={notice} /> : null}
        {/* Les bandeaux du haut (11/12) : une seule colonne, l'un sous l'autre, jamais l'un sur l'autre. Par-dessus
            l'en-tête, au-dessus de la colonne ; pas par-dessus une sheet (z-50). */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex flex-col items-center gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] desktop:left-[88px]">
          <AppSyncWatcher />
          {/* L'avis des beta testeurs (13/11, sur la beta seulement) : le bandeau, à chaque visite. */}
          <SurveyBanner />
          {/* Inviter son réseau (10/12) : le bandeau, une seule fois, jamais à une visite où celui de l'avis beta est dû. */}
          <InviteBanner />
        </div>
        {/* Le tutoriel (10/12) : la bulle d'une astuce au premier passage sur un écran, quand l'écran est libre. */}
        <TipBubble />
        <AppViewModePing />
        {/* La page d'entrée dans l'app : « ← » d'une fiche de post n'en sort pas (04/12). */}
        <AppEntryNote />
      </VideoShareProvider>
      </InviteProvider>
      </DesktopAppProviders>
    </ThemeRoot>
    </AppStatusProvider>
    </FeedCacheProvider>
    </ViewerAccountsProvider>
    </MapSettingsProvider>
    </CommunitiesProvider>
    </ZoneIntl>
  );
}
