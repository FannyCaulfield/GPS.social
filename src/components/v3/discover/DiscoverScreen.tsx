'use client';

import clsx from 'clsx';
import Image from 'next/image';
import { ArrowRight, MagnifyingGlass } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapBetaTag, MapUpdatedAt, AppHeaderOverMap } from '@/components/v3/AppHeader';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { useAllSubCommunities } from '@/components/v3/community/CommunitySheet';
import { CommunityMap, type DiscoverMapControls } from '@/components/v3/map/CommunityMap';
import { ThemeToggle } from '@/components/v3/settings/ThemeToggle';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { PublicLinks } from '@/components/v3/about/PublicLinks';
import { useDesktopMapRightInset, useIsDesktop } from '@/hooks/useIsDesktop';
import { Link, useRouter } from '@/i18n/navigation';
import type { CommunityInfluencer } from '@/lib/types/community';
import type { GraphMapName, GraphVersion } from '@/lib/types/graphMap';
import type { CommunityCatalog } from '@/lib/v3/communities';
import type { DiscoverCatalogMatch } from '@/lib/v3/discover';
import { V3_LANDING_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import type { V3Theme } from '@/lib/v3/theme';
import { trackUmami } from '@/lib/v3/umami';
import { DiscoverFiche, type DiscoverFicheTarget } from './DiscoverFiche';
import { DiscoverProfileCard, type DiscoverProfileTarget } from './DiscoverProfile';
import { DiscoverSearch, type DiscoverSearchPick } from './DiscoverSearch';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard.
import logoDark from '@/../public/v3/logo/gps-social-header-dark.svg';
import logoLight from '@/../public/v3/logo/gps-social-header-light.svg';

/** La carte de chiffres (16/11) : les communautés, les relations des membres, les comptes sur la carte. */
type Stats = { communities: number; relations: number | null; accounts: number | null };
type OpenFiche = DiscoverFicheTarget & { from: 'map' | 'search' | 'list' | 'profile' };

/** Le switch clair / sombre de la page (16/11) : un événement par thème choisi. */
const trackTheme = (theme: V3Theme) => trackUmami(theme === 'dark' ? 'discover_theme_dark_click' : 'discover_theme_light_click');

/**
 * « Explorer incognito » — `/discover`, la carte v3 sans compte (13/11 et 16/11 ; maquette « Vue
 * incognito » 93:10083 ; `docs/etat/ETAT_discover.md`). **Un visiteur ne reçoit que ce qu'un membre voit
 * déjà de tout le monde** : le graphe, les communautés, les sous-communautés, les trois échelles, les noms
 * des personnes visibles sur le graphe et des personnes morales (routes publiques) ; ni « Vous », ni ⌖, ni
 * « @ », ni « i » (retirés, pas grisés), ni feed, ni suivi.
 *
 * Mobile (la maquette) : l'en-tête sur la carte (« MÀJ du … », la loupe → la recherche), le switch clair /
 * sombre à côté de la bascule carte / liste, la carte de chiffres dont le champ ouvre la recherche,
 * « Calculer ma position → » en bas, vers le choix du réseau comme le bouton principal de la Landing. Une
 * bulle → la fiche publique (sheet) ; un nom, la balise d'une personne morale, un compte influent, une
 * organisation trouvée → la carte de profil sans compte (16/11 : nom, photo, communauté, icônes des
 * réseaux, « Rejoindre pour découvrir → »).
 *
 * Desktop (≥ 1024 px, non dessiné) : la carte sur toute la
 * largeur et **le panneau de l'app, à droite** (16/11 : flottant, 440 px, verre dépoli, 16 px des
 * bords — `HomePanelFrame`), la colonne de 412 px dedans : le logo, la date, le switch, la carte de
 * chiffres, la recherche, « Calculer ma position → » ; une fiche ou une carte de profil y prend la place de
 * la recherche (fermer la carte de profil rend la fiche d'où elle vient). Pas de barre latérale de l'app.
 *
 * Les pages sans compte (26/11 : Soutenir, Confidentialité, Mentions légales ; `PublicLinks`, dans un
 * nouvel onglet : la carte reste où elle est) : sur mobile, sous « Calculer ma position → », sur une
 * pastille de verre ; sur desktop, sous le même bouton, en bas du panneau.
 *
 * Umami : `discover_*` (règle `v3-umami`, 16/11) ; la carte nomme les siens (`CommunityMap` en mode
 * `public`).
 */
export function DiscoverScreen({
  version,
  catalog,
  stats,
  communitySizes = {},
}: {
  version: GraphVersion | null;
  catalog: CommunityCatalog | null;
  stats: Stats;
  /** La taille de chaque communauté (le graphe) : le départage de la recherche à longueur de nom égale. */
  communitySizes?: Record<number, number>;
}) {
  const t = useTranslations('v3Discover');
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const panelRightInset = useDesktopMapRightInset();
  const communities = useCommunities();
  const subsByCommunity = useAllSubCommunities(true);
  const subSizes = useMemo(() => new Map([...subsByCommunity.values()].flat().map((s) => [s.key, s.size])), [subsByCommunity]);
  const searchSizeOf = useCallback(
    (match: DiscoverCatalogMatch) => (match.kind === 'sub' ? (subSizes.get(match.sub) ?? null) : (communitySizes[match.community] ?? null)),
    [subSizes, communitySizes],
  );

  const [fiche, setFiche] = useState<OpenFiche | null>(null);
  const [profile, setProfile] = useState<DiscoverProfileTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // Mobile : la carte de chiffres cache le haut de la carte ; elle part au premier geste sur la carte
  // (glisser, pincer, toucher une bulle), pour la visite, et n'est pas sur la vue Liste (Fanny, 24/11).
  // Sans champ de recherche : la loupe de l'en-tête le fait déjà (Fanny, 24/11).
  const [statsGone, setStatsGone] = useState(false);
  const [listShown, setListShown] = useState(false);
  const [focusAccount, setFocusAccount] = useState<string | null>(null);
  // La carte montre la communauté ouverte à son échelle, même si c'est déjà elle (CommunityMap, `showToken`).
  const [showToken, setShowToken] = useState(0);

  // La carte centrée sur une personne, à l'échelle Réseau, sa balise (une organisation trouvée, un compte
  // influent d'une fiche) ; la même personne une deuxième fois : la carte n'y retourne que si la clé change.
  const focusOn = useCallback((key: string) => {
    setFocusAccount(null);
    window.requestAnimationFrame(() => setFocusAccount(key));
  }, []);

  const openFiche = useCallback((target: DiscoverFicheTarget, from: OpenFiche['from']) => {
    if (!communities.has(target.community)) return;
    trackUmami('discover_sheet_open', { community: target.community, ...(target.sub ? { sub: target.sub } : {}), from });
    setFocusAccount(null);
    setProfile(null);
    setFiche({ ...target, from });
    // Une recherche, l'étiquette d'une carte de profil (16/11) : depuis l'échelle Réseau, la carte
    // dézoome jusqu'à elle. Un tap sur une bulle : la carte y est déjà.
    if (from !== 'map') setShowToken((value) => value + 1);
  }, [communities]);
  const closeFiche = useCallback(() => {
    setFiche((current) => {
      if (current) trackUmami('discover_sheet_close', { community: current.community, ...(current.sub ? { sub: current.sub } : {}) });
      return null;
    });
  }, []);

  const openProfile = useCallback((target: DiscoverProfileTarget) => {
    trackUmami('discover_profile_open', { from: target.from });
    setProfile(target);
  }, []);
  const closeProfile = useCallback(() => {
    trackUmami('discover_profile_close');
    setProfile(null);
  }, []);

  const join = useCallback(() => router.push(V3_NETWORK_PATH), [router]);
  const computePosition = useCallback(
    (where: 'bottom' | 'sheet' | 'panel') => {
      trackUmami(where === 'bottom' ? 'discover_position_bottom_click' : where === 'sheet' ? 'discover_position_sheet_click' : 'discover_position_panel_click');
      join();
    },
    [join],
  );

  const openSearch = useCallback((from: 'header' | 'stats') => {
    trackUmami('discover_search_open', { from });
    setSearchOpen(true);
  }, []);

  const pick = useCallback(
    (choice: DiscoverSearchPick) => {
      setSearchOpen(false);
      if (choice.kind === 'community') {
        trackUmami('discover_search_community_open');
        openFiche({ community: choice.community, sub: null }, 'search');
        return;
      }
      if (choice.kind === 'sub') {
        trackUmami('discover_search_sub_open');
        openFiche({ community: choice.community, sub: choice.sub }, 'search');
        return;
      }
      // Un compte (personne morale ou membre visible, 166) : la carte centrée sur lui, sa balise, et sa carte de profil.
      trackUmami('discover_search_account_open');
      const { account } = choice;
      setFiche(null);
      openProfile({ key: account.key, name: account.name, avatarUrl: account.avatarUrl, community: account.community, from: 'search' });
      focusOn(account.key);
    },
    [openFiche, openProfile, focusOn],
  );

  // La carte : une bulle ouvre la fiche publique ; un nom ou une balise, la carte de profil (tenues ici).
  const discover = useMemo<DiscoverMapControls>(
    () => ({
      onOpen: (community, sub) => openFiche({ community, sub }, 'map'),
      onOpenProfile: (name: GraphMapName) =>
        openProfile({ key: name.key, name: name.name, avatarUrl: name.avatarUrl ?? null, community: name.community, from: 'map' }),
      showToken,
      onListChange: setListShown,
    }),
    [openFiche, openProfile, showToken],
  );
  // Un compte influent d'une fiche (16/11) : sa carte de profil, et la carte qui zoome sur lui.
  const openInfluencer = useCallback(
    (entry: CommunityInfluencer) => {
      openProfile({
        key: entry.id,
        name: entry.name?.trim() || (entry.handle ? `@${entry.handle.replace(/^@+/, '')}` : entry.id),
        avatarUrl: entry.avatarUrl,
        community: entry.community,
        from: 'sheet',
      });
      focusOn(entry.id);
    },
    [openProfile, focusOn],
  );

  // Échap ferme la carte de profil, puis la fiche, du panneau desktop (sur mobile, les sheets s'en chargent).
  useEffect(() => {
    if (!isDesktop || (!fiche && !profile)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (profile) closeProfile();
      else closeFiche();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isDesktop, fiche, profile, closeFiche, closeProfile]);

  const ficheName = fiche ? (fiche.sub ? (communities.subName(fiche.sub) ?? '') : (communities.name(fiche.community) ?? '')) : '';
  const ficheContent = fiche ? (
    <DiscoverFiche
      key={`${fiche.community}:${fiche.sub ?? ''}`}
      target={fiche}
      size={fiche.sub ? (subSizes.get(fiche.sub) ?? null) : null}
      subCommunities={subsByCommunity.get(fiche.community) ?? []}
      onOpen={(key) => setFiche((current) => (current ? { ...current, sub: key } : current))}
      onClose={closeFiche}
      onComputePosition={() => computePosition('sheet')}
      onOpenInfluencer={openInfluencer}
      panel={isDesktop}
    />
  ) : null;
  const profileContent = profile ? (
    <DiscoverProfileCard
      key={profile.key}
      target={profile}
      onClose={closeProfile}
      onJoin={join}
      onOpenCommunity={(community, sub) => openFiche({ community, sub }, 'profile')}
      tone={isDesktop ? 'panel' : 'sheet'}
    />
  ) : null;

  return (
    <div className="relative isolate h-svh overflow-hidden bg-page font-body text-on-bg">
      <h1 className="sr-only">{t('title')}</h1>
      {/* La carte : tout l'écran. Remontée une fois quand la largeur est connue (l'étirement desktop se
          calcule à l'arrivée des communautés, la place du panneau retirée). */}
      <div data-map-full-width className="absolute inset-0 overflow-hidden" onPointerDownCapture={statsGone ? undefined : () => setStatsGone(true)}>
        <CommunityMap
          key={isDesktop ? 'desktop' : 'mobile'}
          version={version}
          mode="public"
          basePath={V3_LANDING_PATH}
          openCommunity={fiche?.community ?? null}
          openSub={fiche?.sub ?? null}
          focusAccount={focusAccount}
          linked={NO_NETWORKS}
          reconnect={NO_RECONNECT}
          mapStretch={isDesktop ? 'auto' : 1}
          stretchInset={panelRightInset}
          discover={discover}
        />
      </div>

      {/* Mobile : l'en-tête sur la carte, le switch à côté de la bascule carte / liste, la carte de
          chiffres sous eux, « Calculer ma position → » en bas. */}
      <AppHeaderOverMap updatedAt={version?.calculatedAt ?? null} homeHref={V3_LANDING_PATH} onSearchOpen={() => openSearch('header')} />
      <div className="pointer-events-none absolute inset-x-0 top-[89px] z-20 mx-auto max-w-[412px] desktop:hidden">
        <ThemeToggle onThemeChange={trackTheme} className="pointer-events-auto absolute right-[84px]" />
      </div>
      {/* Sans catalogue (base injoignable) : pas de chiffres à montrer ; la loupe reste. */}
      {stats.communities > 0 && !statsGone && !listShown ? (
        <div className="pointer-events-none absolute inset-x-0 top-[146px] z-10 mx-auto max-w-[412px] px-3 desktop:hidden">
          <DiscoverStats stats={stats} className="pointer-events-auto" />
        </div>
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto max-w-[412px] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] desktop:hidden">
        <PrimaryButton fullWidth className="pointer-events-auto" onClick={() => computePosition('bottom')}>
          {t('computePosition')}
          <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
        </PrimaryButton>
        {/* Les pages sans compte (26/11), sur une pastille de verre pour se lire sur la carte. */}
        <div className="flex justify-center pt-2">
          <PublicLinks from="discover" newTab className="pointer-events-auto rounded-pill border border-glass bg-glass px-3 py-0.5 text-on-bg backdrop-blur-glass" />
        </div>
      </div>

      {/* Desktop : le panneau de l'app, à droite, flottant (HomePanelFrame : 440 px, 500 px à partir de 1600 px, 16 px des bords, verre
          dépoli sur un fond à part), la colonne de 412 px dedans. */}
      <aside
        aria-label={t('panel.label')}
        className="absolute top-4 right-4 bottom-4 z-20 hidden w-[440px] wide:w-[500px] flex-col overflow-hidden rounded-panel border border-panel shadow-panel desktop:flex"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-panel backdrop-blur-panel" />
        <div className="mx-auto flex min-h-0 w-full max-w-[412px] wide:max-w-[472px] flex-1 flex-col">
          <div className="flex items-end justify-between gap-3 px-5 pt-5 pb-4">
            <div className="flex min-w-0 items-end gap-3">
              <Link href={V3_LANDING_PATH} aria-label={t('panel.home')} className="shrink-0 rounded-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive">
                <Image src={logoLight.src} alt="" width={120} height={50} className="block [[data-theme=dark]_&]:hidden" />
                <Image src={logoDark.src} alt="" width={120} height={50} className="hidden [[data-theme=dark]_&]:block" />
              </Link>
              <div className="flex min-w-0 flex-col items-start gap-1 pb-1.5">
                <MapBetaTag />
                <MapUpdatedAt updatedAt={version?.calculatedAt ?? null} />
              </div>
            </div>
            <ThemeToggle onThemeChange={trackTheme} className="mb-1" />
          </div>
          <div className="scrollbar-fine flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-4">
            {/* Une fiche ou une carte de profil : posées sur le verre du panneau, à ses couleurs, comme la fiche
                et la carte de profil du panneau de l'accueil connecté. */}
            {isDesktop && profile ? (
              <div className="pt-2">{profileContent}</div>
            ) : isDesktop && fiche ? (
              <section aria-label={fiche.sub ? t('sheet.subLabel', { name: ficheName }) : t('sheet.label', { name: ficheName })}>{ficheContent}</section>
            ) : (
              <>
                <p className="font-body text-caption leading-copy text-on-bg-muted">{t('panel.intro')}</p>
                {stats.communities > 0 ? <DiscoverStats stats={stats} /> : null}
                {isDesktop ? <DiscoverSearch catalog={catalog} sizeOf={searchSizeOf} onPick={pick} tone="panel" /> : null}
              </>
            )}
          </div>
          {fiche || profile ? null : (
            <div className="flex flex-col gap-3 px-5 pt-2 pb-4">
              <PrimaryButton fullWidth onClick={() => computePosition('panel')}>
                {t('computePosition')}
                <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
              </PrimaryButton>
              <PublicLinks from="discover" newTab className="text-on-bg-muted" />
            </div>
          )}
        </div>
      </aside>

      {/* Mobile : la fiche, la carte de profil (par-dessus la fiche quand elle vient d'elle) et la recherche, en sheets. */}
      {!isDesktop ? (
        <>
          <BottomSheet
            open={fiche !== null}
            onOpenChange={(open) => {
              if (!open) closeFiche();
            }}
            label={fiche?.sub ? t('sheet.subLabel', { name: ficheName }) : t('sheet.label', { name: ficheName })}
            // Comme la fiche de la carte connectée (CardCategorySheet 93:6859) : fond blanc, liseré à la couleur.
            className={clsx('rounded-t-card! border-t bg-surface-raised! px-6!', fiche ? communities.style(fiche.community)?.ring : null)}
          >
            {ficheContent}
          </BottomSheet>
          <BottomSheet
            open={profile !== null}
            onOpenChange={(open) => {
              if (!open) closeProfile();
            }}
            label={t('profile.label', { name: profile?.name ?? '' })}
          >
            {profileContent}
          </BottomSheet>
          <BottomSheet open={searchOpen} onOpenChange={setSearchOpen} label={t('search.label')}>
            {searchOpen ? <DiscoverSearch catalog={catalog} sizeOf={searchSizeOf} autoFocus onPick={pick} onClose={() => setSearchOpen(false)} /> : null}
          </BottomSheet>
        </>
      ) : null}
    </div>
  );
}

/** Sans compte : aucun réseau lié, rien à reconnecter (la carte de profil de l'app n'est jamais ouverte). */
const NO_NETWORKS = { bluesky: false, mastodon: false } as const;
const NO_RECONNECT = {} as const;

/**
 * La carte de chiffres de la maquette (« Stats » 93:10151) : « N communautés actives », « N relations » (les
 * abonnés + abonnements des membres, le chiffre de la Landing ; 16/11), « N comptes » (le graphe) et,
 * sur mobile, le champ qui ouvre la recherche (« tapez une communauté → son feed » dans la maquette : sans
 * compte, pas de feed ; le champ cherche les communautés, les sous-communautés et les organisations). Verre
 * translucide (`--color-glass`, le bloc Stats des tokens), chiffres en `text-stat`. Le champ n'est plus posé
 * sur `/discover` (24/11 : la loupe de l'en-tête fait la même chose) ; il reste pour l'aperçu des textes.
 */
export function DiscoverStats({ stats, onSearch, className }: { stats: Stats; onSearch?: () => void; className?: string }) {
  const t = useTranslations('v3Discover.stats');
  const format = useFormatter();
  const searchButton = onSearch ? (
    <button
      type="button"
      onClick={onSearch}
      className="flex w-full max-w-[290px] items-center justify-center gap-2 rounded-pill bg-surface px-4 py-2 font-body text-caption leading-[normal] text-subtle transition-colors duration-150 hover:text-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
    >
      <MagnifyingGlass aria-hidden="true" focusable="false" size={16} className="shrink-0" />
      {t('hint')}
    </button>
  ) : null;
  return (
    // Le bloc Stats de la Landing (LandingStats, Figma 1:3571 / 1:7104) : verre, texte posé sur le fond
    // (`text-on-bg`, blanc en dark), General Sans medium.
    <section aria-label={t('label')} className={clsx('flex flex-col items-center gap-3 rounded-card border border-glass bg-glass px-6 py-4 text-center font-body leading-[normal] font-medium text-on-bg backdrop-blur-glass', className)}>
      <p className="flex flex-col items-center">
        <span className="text-stat">{format.number(stats.communities)}</span>
        <span className="text-body">{t('communities', { count: stats.communities })}</span>
      </p>
      {stats.relations !== null ? (
        <p className="flex flex-col items-center">
          <span className="text-stat">{format.number(stats.relations)}</span>
          <span className="text-body">{t('relations', { count: stats.relations })}</span>
        </p>
      ) : null}
      {stats.accounts !== null ? (
        <p className="flex flex-col items-center">
          <span className="text-stat">{format.number(stats.accounts)}</span>
          <span className="text-body">{t('accounts', { count: stats.accounts })}</span>
        </p>
      ) : null}
      {searchButton}
    </section>
  );
}
