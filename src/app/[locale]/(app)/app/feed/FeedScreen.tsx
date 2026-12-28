'use client';

import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppHeader } from '@/components/v3/AppHeader';
import { EndFeedError, EndFeedNoNetworks, EndFeedNoPost, EndFeedNoVerified, EndFeedUpToDate } from '@/components/v3/feed/EndFeed';
import { NetworkFilterSheet } from '@/components/v3/NetworkFilter';
import { useNetworkSelection } from '@/hooks/useNetworkSelection';
import { FEED_FILTER_NETWORKS, FEED_NETWORKS_STORAGE_KEY, networkShown, networksParam, readStoredNetworks, toggleNetwork, type FeedFilterNetwork } from '@/lib/v3/networkFilter';
import { FeedActionSheet } from '@/components/v3/feed/FeedActionSheet';
import { FeedBookmarkSheet } from '@/components/v3/feed/FeedBookmarkSheet';
import { FeedComposeButton } from '@/components/v3/feed/FeedComposeButton';
import { FeedComposeSheet } from '@/components/v3/feed/FeedComposeSheet';
import { FeedSubHeader, FeedTimeCapsule } from '@/components/v3/feed/FeedHeader';
import { FeedPostCard, FeedPostSkeleton, shownMedia } from '@/components/v3/feed/FeedPostCard';
import { useFeedMapLink } from '@/components/v3/feed/useFeedMapLink';
import { FeedQuoteCard } from '@/components/v3/feed/FeedQuoteCard';
import { FeedReportSheet, reportTargetOf, type FeedReportTarget } from '@/components/v3/feed/FeedReportSheet';
import { FeedPostReplies } from '@/components/v3/feed/FeedPostReplies';
import type { FeedReply } from '@/lib/v3/feedReplies';
import { FeedVideoCard } from '@/components/v3/feed/FeedVideoCard';
import { useVideoShare } from '@/components/v3/feed/VideoShareProvider';
import { FeedVideoPlaybackProvider } from '@/components/v3/feed/FeedVideoPlayer';
import { feedTabId, FeedTabs } from '@/components/v3/feed/FeedTabs';
import { FallbackToast, NewPostsToast, StaleToast } from '@/components/v3/feed/FeedToast';
import { AccountCardSheets, useAccountCard } from '@/components/v3/relations/AccountCard';
import { FollowJobSheet } from '@/components/v3/relations/FollowJobSheet';
import { ProfileSheet, type ProfileSheetAction } from '@/components/v3/relations/ProfileSheet';
import { UnfollowSheets, useProfileUnfollow } from '@/components/v3/relations/UnfollowSheets';
import { useFeedCache } from '@/components/v3/FeedCacheProvider';
import { StickyScreenHeader } from '@/components/v3/StickyScreenHeader';
import { useFeed } from '@/hooks/useFeed';
import { useFeedActions } from '@/hooks/useFeedActions';
import { useFeedBookmarks } from '@/hooks/useFeedBookmarks';
import { useReadyTime } from '@/hooks/useReadyTime';
import { markBookmarkResend, sendPendingBookmarks, takeBookmarkResend } from '@/lib/v3/bookmarkResend';
import { useFeedCompose } from '@/hooks/useFeedCompose';
import { useFeedEnd } from '@/hooks/useFeedEnd';
import { useListDepth, useTabTime } from '@/hooks/useScreenVisit';
import { useFeedAuthor } from '@/hooks/useFeedAuthor';
import { useProfileReturn } from '@/hooks/useProfileReturn';
import { rememberProfileOpen } from '@/lib/v3/ficheBack';
import { useFollowJob } from '@/hooks/useFollowJob';
import { useNewPostsToast } from '@/hooks/useNewPostsToast';
import { useScrollChrome } from '@/hooks/useScrollChrome';
import { useTimelineCapsule } from '@/hooks/useTimelineCapsule';
import { useRouter } from '@/i18n/navigation';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import { isNetworkPost, type FeedCommunitiesResponse, type FeedNetworkPost, type FeedPost, type FeedVideoPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { apiRequest } from '@/lib/v3/apiRequest';
import { clearAppReturn, markAppReturn } from '@/lib/v3/appReturn';
import { applyPendingFeedScroll, feedArrival, recordFeedDeparture } from '@/lib/v3/feedCache';
import { authorLastPost, feedProfileAction, followNetworksLabel, provisionalProfile } from '@/lib/v3/feedAuthor';
import {
  GLOBAL_PILL,
  PERSONAL_PILL,
  fallbackNotice,
  feedBody,
  feedPills,
  feedStaleness,
  nextFeed,
  pillKey,
  samePill,
  timelineMarker,
  memberVideoAuthorPost,
  publicAccountPostAccount,
  videoAuthorAccount,
  type FeedPill,
  type LinkedFeedNetworks,
} from '@/lib/v3/feedScreen';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { setUmamiPanelData, setUmamiScreenData, trackUmami } from '@/lib/v3/umami';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * Feeds v3 (/app/feed, F7). Décisions : CLAUDE.md racine, « Front v3 — Feeds » ; contrats :
 * docs/notes/NOTE_feeds_F6_2026-10-06.md (lecture) et docs/notes/NOTE_feeds_F10_2026-10-06.md (♡ ↻).
 * Figma : dark 93:11646, light 93:14358 (75:11123 / 75:13896 avant la renumérotation du fichier).
 *
 * - Bande « N nouveaux posts en 48h » (`meta.windowPosts`, masquée s'il est inconnu) ; elle part
 *   avec le logo au défilement (14/10 et 20/10).
 * - « Mes feeds » n'est plus affiché (16/10 : pour gagner de la hauteur) : un <h1> sr-only,
 *   où le focus revient après « Revenir en haut ».
 * - Bandeau du haut (logo, loupe ; mobile) : collé au-dessus des pastilles, il part et revient AVEC elles
 *   (28/12, remplace le 14/10 pour Feeds : il ne revenait que tout en haut, donc jamais au retour d'un
 *   autre onglet, où l'écran s'ouvre au milieu de la liste).
 * - Pastilles des feeds : collées en haut (StickyScreenHeader) ; elles partent au défilement vers
 *   le bas avec la NavTab et reviennent vers le haut (20/10 ; useScrollChrome).
 * - Par-dessus la liste, sous les pastilles (et en haut de l'écran quand elles sont parties) : le
 *   bandeau « N nouveaux posts » (08/10 : il ne pousse plus la liste ; 28/12 : il part après 5 s et
 *   revient en haut de la liste ou avec plus de posts, `useNewPostsToast`), ou, sans lui, la
 *   capsule de temps, dès que la liste défile et 3 s après (16/10 et 20/10). Le bandeau gagne :
 *   c'est une action, la capsule n'est qu'un repère.
 * - Fin de liste : « Revenir en haut » (16/10).
 * - L'onglet s'ouvre sur « Mes abonnements » (06/10) — sauf au retour d'un autre onglet dans
 *   les 15 min (F12, 05/11 ; `src/lib/v3/feedCache.ts`) : la pastille quittée, sa liste
 *   gardée sans squelette, au même endroit de `<main>`, puis une relecture aussitôt (des posts plus
 *   récents attendent derrière le bandeau). `?community=` l'emporte sur la pastille quittée. Une
 *   liste retrouvée n'est pas une nouvelle liste : son bout et sa profondeur ne sont pas recomptés.
 * - États : `feedBody` (chargement, liste, liste vide, erreur), `fallbackNotice` (« Mes
 *   abonnements » remplacé par le Global, un texte par raison), `feedStaleness` (fil pas à jour),
 *   fin de liste « Vous êtes à jour ».
 * - ♡ ↻ : useFeedActions (sur le post et son jumeau quand les deux réseaux sont liés) ; ce qui n'aboutit pas ouvre FeedActionSheet. « Connecter … » → choix du
 *   réseau ; reconnexion → startConnection avec le handle / l'instance de la session ; retour ici
 *   par le marqueur appReturn `feed`.
 * - Signet (26/11) : useFeedBookmarks, sur les posts et les vidéos ; toujours gardé chez
 *   gps.social. FeedBookmarkSheet dit quand le réseau ne l'a pas eu (« Reconnecter … » : marqueur
 *   bookmarkResend, les signets en attente partent au retour ici) ou quand le geste a échoué.
 * - « Signaler » sur un post (F15 C2a) : FeedReportSheet ; le signalement enregistré, le post et
 *   son jumeau quittent la liste (`feed.removePost`) sans attendre la relecture.
 * - Tap sur l'auteur d'un post (F8) : sa carte de profil — celle de Relations (ProfileSheet) —
 *   avec son dernier post pris dans la liste affichée. Bouton selon `feedProfileAction` :
 *   « Suivre » / « Suivre en retour » → le job de follow de Relations (useFollowJob, entrée
 *   `feedAuthor`) et sa sheet (FollowJobSheet) ; « Connecter … pour suivre » et la reconnexion →
 *   les mêmes détours que ♡ ↻. La sheet du job ne s'ouvre ici que pour un suivi lancé d'ici.
 *   Auteur suivi : « Ne plus suivre » (U3, `useProfileUnfollow`), confirmation puis sheet du retrait.
 * - Une vidéo YouTube d'une personne morale (Y3) : FeedVideoCard, un lien vers YouTube et
 *   « Signaler » (la même sheet, 27/10) ; ni ♡ ↻ ; le tap émet `feed_video_open`. L'initiale
 *   ou le nom ouvre la carte de la personne morale (27/10) : celle de la recherche
 *   (`useAccountCard`, GET /api/search/profile, quota des cartes), Suivre compris si elle a une
 *   identité ; Umami `feed_profile_open` `{network: youtube}` et `feed_follow_click`. Pour le reste de l'écran (capsule, bandeau, relecture, fin de liste), elle
 *   compte comme un post.
 * - Une vidéo YouTube d'un MEMBRE (service, migration 022 ; 28/10) : la même FeedVideoCard, avec
 *   l'avatar et le nom de son compte ; l'en-tête ouvre la carte d'auteur d'un post
 *   (`memberVideoAuthorPost` → `useFeedAuthor`), Umami `feed_profile_open` `{network}` du compte
 *   auteur ; le tap émet `feed_video_open`, comme pour une personne morale.
 */
type ReconnectTarget = { networkId: OnboardingNetworkId; input: string };
export type FeedReconnectTargets = Partial<Record<FeedPlatform, ReconnectTarget>>;

/**
 * Hauteur du bloc collé (les pastilles seules depuis le 20/10) : un post caché dessous n'est pas
 * « visible ». 72px = pt-4 (16) + rangée (py-1 + pastille min-h-9 : 44) + pb-3 (12), voir
 * StickyScreenHeader et FeedTabs. Bloc rentré, la capsule couvre à peu près la même bande.
 */
const STICKY_HEADER_PX = 72;
/** Le bandeau du haut (AppHeader, `h-[55px]`), collé au-dessus des pastilles sur mobile (28/12). */
const APP_HEADER_PX = 55;
/** Relectures de « Mes abonnements » après un suivi lancé d'ici : à 5 s, puis à 30 s si rien n'est venu. */
const FOLLOW_REFRESH_FIRST_MS = 5_000;
const FOLLOW_REFRESH_RETRY_MS = 25_000;

/**
 * L'index du premier post visible sous l'en-tête (IntersectionObserver : de la lecture, pas de la
 * mise en page). Sans observateur : 0, la pastille reste sur l'âge du premier post. `headerPx` : ce qui
 * est collé en haut en ce moment ; quand il change, le post lu reste celui d'avant jusqu'à la relecture.
 */
function useTopVisibleIndex(listRef: React.RefObject<HTMLElement | null>, signature: string, headerPx: number): number {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [signature]);
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const value = Number((entry.target as HTMLElement).dataset.index);
          if (!Number.isInteger(value)) continue;
          if (entry.isIntersecting) visible.add(value);
          else visible.delete(value);
        }
        if (visible.size > 0) setIndex(Math.min(...visible));
      },
      { root: scrollRootOf(list), rootMargin: `-${headerPx}px 0px 0px 0px` },
    );
    list.querySelectorAll('[data-index]').forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [listRef, signature, headerPx]);
  return index;
}

export function FeedScreen({
  linked,
  reconnect,
  initialCommunity = null,
  inPanel = false,
  selectedCommunity,
  onSelectCommunity,
  stickyTop = null,
  stickyTopInFlow = false,
  onCloseCommunity,
}: {
  linked: LinkedFeedNetworks;
  reconnect: FeedReconnectTargets;
  /** `/app/feed?community=<id>` (fiche d'une communauté) : l'écran s'ouvre sur le feed de cette communauté. */
  initialCommunity?: number | null;
  /**
   * Dans le panneau de l'accueil desktop (DK1, `HomePanel`) : la carte est le premier écran de la
   * page (titre de niveau 2, pas 1) et pose son propre `viewing` (le feed pose le sien à part,
   * `setUmamiPanelData`). Le reste est le même écran.
   */
  inPanel?: boolean;
  /**
   * Desktop (DK2) : la communauté choisie sur l'accueil (`?community=`), que le feed du panneau suit.
   * Choisie : pas de pastilles (05/11 : la fiche dit quel feed on lit) ; retirée (✕, Échap, un
   * clic ailleurs sur la carte), le feed revient sur celui d'avant, Mes abonnements ou Global. Sans
   * communauté : seulement Mes abonnements et Global (on choisit une communauté sur la carte).
   * undefined (mobile) : l'écran choisit sa pastille seul, comme avant.
   */
  selectedCommunity?: number | null;
  /** Desktop (DK2) : retirer la communauté (null : « Continuer avec le fil Global », le Global proposé par une communauté sans post). */
  onSelectCommunity?: (community: number | null) => void;
  /** Desktop (DK2) : la fiche réduite, collée en haut du panneau (null : la fiche est à l'écran). */
  stickyTop?: ReactNode;
  /**
   * Desktop (09/11, le feed détaché de la fiche) : la barre est l'en-tête du feed de la communauté —
   * elle prend sa place au-dessus des posts (sinon elle se pose par-dessus le premier), sans fond autour
   * (le panneau est transparent : les posts sont posés sur la carte).
   */
  stickyTopInFlow?: boolean;
  /**
   * Desktop (09/11, « A ») : la communauté choisie est une pastille du feed, avec son ✕ — qui la
   * retire (`community_sheet_close`, le panneau) ; le feed d'avant revient, sur le post lu.
   */
  onCloseCommunity?: () => void;
}) {
  const t = useTranslations('v3Feed');
  // Desktop (DK2) : le feed suit la communauté choisie de l'accueil.
  const controlled = selectedCommunity !== undefined;
  const setHomeFeedView = useHomePanel().setFeedView;
  const locale = useLocale();
  const router = useRouter();
  const panelId = useId();
  const Heading = inPanel ? 'h2' : 'h1';
  const topRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Arrivé ici au retour d'un détour par l'onboarding : le marqueur a servi.
  useEffect(() => clearAppReturn(), []);

  // Horloge de l'écran : âges des posts, pastille « Maintenant », bandeau « pas à jour ».
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  /* ── Retour d'un autre onglet (F12) ──────────────────────────────────── */

  // La mémoire de Feeds (layout de `/app`) : lue une fois, à l'arrivée sur l'écran.
  const cache = useFeedCache();
  const [arrival] = useState(() => {
    // Les plateformes cochées (17/12, retenues sur l'appareil) : la liste gardée est celle de ce filtre.
    const found = feedArrival(cache, Date.now(), controlled ? selectedCommunity : initialCommunity, readStoredNetworks(FEED_NETWORKS_STORAGE_KEY, FEED_FILTER_NETWORKS));
    // Desktop : une communauté laissée la dernière fois, sans communauté choisie aujourd'hui — le feed
    // repart de « Mes abonnements » (la carte et le feed disent la même chose).
    return controlled && selectedCommunity === null && found?.pill.kind === 'community' ? null : found;
  });

  /* ── Pastilles ───────────────────────────────────────────────────────── */

  const [communities, setCommunities] = useState<FeedCommunitiesResponse | null>(() => (arrival ? cache.communities : null));
  useEffect(() => {
    let cancelled = false;
    // En échec : « Mes abonnements » et Global seulement, sans message.
    void apiRequest<FeedCommunitiesResponse>('/api/contents/communities', { cache: 'no-store' }).then((result) => {
      if (cancelled || !result.ok) return;
      cache.communities = result.data;
      setCommunities(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [cache]);
  const listedPills = useMemo(() => feedPills(communities), [communities]);

  // Sans mémoire (rechargement, lien copié) : la communauté de l'adresse — sur desktop, celle choisie dans le
  // panneau (04/12 : `&feed=1` rechargé montrait le feed de la communauté sous la pastille Mes abonnements).
  const startCommunity = controlled ? selectedCommunity : initialCommunity;
  const [pill, setPill] = useState<FeedPill>(
    () => arrival?.pill ?? (startCommunity === null ? PERSONAL_PILL : { kind: 'community', id: startCommunity }),
  );
  // L'interrupteur « Vérifiés » (Fanny, 08/12) : la pastille en cours aux seuls auteurs Certifiés ou
  // Vérifiés, filtrée par le service. Gardé avec la pastille par la mémoire des 15 min (F12) ; un
  // rechargement l'éteint.
  const [verified, setVerified] = useState(() => arrival?.verified ?? false);
  // Filtrer par plateforme (Fanny, 17 et 18/12) : les plateformes cochées, filtrées par le service,
  // retenues sur l'appareil (pas 15 min comme « Vérifiés ») ; les deux filtres se cumulent.
  const [networks, setNetworks] = useNetworkSelection(FEED_NETWORKS_STORAGE_KEY, FEED_FILTER_NETWORKS);
  const [networksOpen, setNetworksOpen] = useState(false);
  // Desktop (DK4) : le feed du panneau reçoit aussi la place de ses auteurs sur la carte.
  const feed = useFeed(pill, arrival?.response ?? null, { positions: inPanel, verified, networks });
  const chrome = useScrollChrome(true);

  // La position quittée : remise dès le montage (la liste gardée est déjà rendue), puis de nouveau
  // par FeedCacheProvider si Next.js a ramené le haut de l'écran en vue ; secours ici, après tous les
  // effets du rendu. La barre et les pastilles restent là (un saut n'est pas un geste), et la capsule
  // de temps ne s'affiche pas (elle lit la position après ce secours).
  useLayoutEffect(() => {
    const main = scrollRootOf(topRef.current);
    if (!main || !arrival || arrival.scrollTop <= 0) return;
    main.scrollTop = arrival.scrollTop;
    cache.pendingScroll = { main, top: arrival.scrollTop };
  }, [arrival, cache]);
  const revealChrome = chrome.reveal;
  useEffect(() => {
    if (applyPendingFeedScroll(cache)) revealChrome();
  }, [cache, revealChrome]);
  const scrollToTop = () => {
    scrollRootOf(topRef.current)?.scrollTo({ top: 0 });
    chrome.reveal();
  };
  // « Revenir en haut » : le focus va au titre de l'écran, pas au bouton resté en bas.
  const backToTop = () => {
    trackUmami('feed_back_to_top_click');
    feedEnd.exit('back_to_top');
    scrollToTop();
    topRef.current?.focus({ preventScroll: true });
  };

  const openPill = (next: FeedPill) => {
    if (samePill(next, pill)) return;
    setPill(next);
    scrollToTop();
  };
  // Umami : la pastille ou le feed visé, et le numéro d'une communauté.
  const pillData = (next: FeedPill) => (next.kind === 'community' ? { feed: next.kind, community: next.id } : { feed: next.kind });
  // Le numéro d'une communauté visée (le nom de l'événement dit déjà le feed).
  const targetData = (next: FeedPill) => (next.kind === 'community' ? { community: next.id } : undefined);
  // Umami : le feed regardé (`viewing`), et `verified: true` pendant que l'interrupteur est allumé (08/12) ;
  // `viewing_networks` (les plateformes cochées, 18/12) pendant qu'une plateforme est décochée.
  const viewingData = (current: FeedPill) => ({
    ...(current.kind === 'community' ? { viewing: current.kind, viewing_community: current.id } : { viewing: current.kind }),
    ...(verified ? { verified: true } : {}),
    ...(networks ? { viewing_networks: networksParam(networks) ?? undefined } : {}),
  });
  /** Allumer ou éteindre « Vérifiés » (aussi « Voir tous les posts ») : la même pastille, relue, en haut. */
  const toggleVerified = (next: boolean) => {
    if (next === verified) return;
    trackUmami(next ? 'feed_filter_verified_on' : 'feed_filter_verified_off');
    feedEnd.exit('tab');
    setVerified(next);
    scrollToTop();
  };
  /** Les plateformes (17/12) : le rond ouvre la sheet ; chaque case s'applique tout de suite, en haut de la liste. */
  const openNetworks = () => {
    trackUmami('feed_filter_networks_open');
    setNetworksOpen(true);
  };
  const toggleFeedNetwork = (network: FeedFilterNetwork) => {
    const next = toggleNetwork(networks, network, FEED_FILTER_NETWORKS);
    if (networksParam(next) === networksParam(networks)) return;
    trackUmami(`feed_filter_network_${network}_${networkShown(next, network) ? 'on' : 'off'}`);
    feedEnd.exit('tab');
    setNetworks(next);
    scrollToTop();
  };
  /** « Voir tous les posts » (liste filtrée vide, erreur) : toutes les plateformes, et « Vérifiés » éteint. */
  const showAllPosts = () => {
    if (networks) {
      trackUmami('feed_filter_networks_reset');
      setNetworks(null);
    }
    if (verified) trackUmami('feed_filter_verified_off');
    feedEnd.exit('tab');
    setVerified(false);
    scrollToTop();
  };
  const clickTab = (next: FeedPill) => {
    if (!samePill(next, pill)) {
      trackUmami(`feed_tab_${next.kind}_click`, targetData(next));
      feedEnd.exit('tab');
    }
    // Desktop : une pastille de communauté choisit la communauté de l'accueil (sa bulle, sa fiche) ;
    // le feed suit (ci-dessous). Mes abonnements ou Global la retire.
    if (controlled && next.kind === 'community') {
      onSelectCommunity?.(next.id);
      return;
    }
    leaveTo(next);
  };
  // Desktop : quitter le feed d'une communauté choisie (Global proposé, « Continuer avec… ») la retire.
  const leaveTo = (next: FeedPill) => {
    openPill(next);
    if (controlled && selectedCommunity !== null && next.kind !== 'community') onSelectCommunity?.(null);
  };
  // Desktop : la communauté choisie change (bulle, ✕, Échap, clic ailleurs, adresse) — le feed la
  // suit ; retirée, le feed revient sur celui d'avant elle (Mes abonnements ou Global).
  const lastOpenPillRef = useRef<FeedPill>(pill.kind === 'community' ? PERSONAL_PILL : pill);
  if (pill.kind !== 'community') lastOpenPillRef.current = pill;
  const followedSelectionRef = useRef(selectedCommunity);
  useEffect(() => {
    if (!controlled || selectedCommunity === followedSelectionRef.current) return;
    followedSelectionRef.current = selectedCommunity;
    const next = selectedCommunity === null ? (pill.kind === 'community' ? lastOpenPillRef.current : null) : ({ kind: 'community', id: selectedCommunity } as const);
    if (next === null || samePill(next, pill)) return;
    feedEnd.exit('tab');
    // Revenir au feed d'avant (05/11) : au même endroit, sur le post qu'on lisait.
    resumeRef.current = next.kind !== 'community' && readingRef.current?.key === pillKey(next) ? readingRef.current : null;
    setPill(next);
    scrollToTop();
  });
  const chosenCommunity = controlled && selectedCommunity !== null ? selectedCommunity : null;
  // Desktop (05/11) : on choisit une communauté sur la carte, pas dans une rangée de pastilles —
  // Mes abonnements et Global ; puis (09/11, « A » : un seul feed, on sait où l'on est) la
  // communauté choisie, en troisième pastille, avec son ✕.
  const pills = useMemo(() => {
    if (!controlled) return listedPills;
    const base = listedPills.filter((item) => item.pill.kind !== 'community');
    if (chosenCommunity === null) return base;
    const chosen = { kind: 'community', id: chosenCommunity } as const;
    return [...base, { pill: chosen, key: pillKey(chosen), mine: false }];
  }, [listedPills, controlled, chosenCommunity]);
  // Les pastilles sont là sans communauté, et avec elle quand elle en est une (desktop, « A ») ; sinon (la
  // barre de la fiche réduite, l'ancien dessin) l'en-tête ne porte que la capsule et la pilule.
  const communityPill = chosenCommunity !== null && onCloseCommunity !== undefined;
  const tabsShown = chosenCommunity === null || communityPill;

  /* ── Ce qui s'affiche ────────────────────────────────────────────────── */

  const posts = feed.response?.posts ?? [];
  // Le tutoriel (10/12) : le premier post qui a ses gestes ♡ ↻ (une vidéo YouTube n'en a pas).
  const firstNetworkPostIndex = posts.findIndex((post) => post.platform !== 'youtube');
  const body = feedBody({ loading: feed.loading, response: feed.response, code: feed.code });
  // Umami (02/12) : le temps d'attente du feed, de l'ouverture de l'écran aux premiers posts (ou au feed
  // vide), `perf_feed_ready_*` avec le feed regardé. Un feed repris de la mémoire (F12) s'affiche sans
  // attente : rien ne part.
  useReadyTime('feed', {
    ready: body.kind === 'list' || body.kind === 'noPost' || body.kind === 'noVerified' || body.kind === 'noNetworks',
    enabled: arrival === null,
    data: viewingData(pill),
  });
  const notice = body.kind === 'list' ? fallbackNotice(feed.response) : null;
  const staleness = body.kind === 'list' ? feedStaleness(feed.response, now, feed.refreshFailed) : { stale: false, since: null };

  // La liste filtrée d'une pastille est une autre liste (Umami : son bout, sa profondeur).
  const listSignature = `${verified ? 'verified:' : ''}${networks ? `net=${networksParam(networks)}:` : ''}${body.kind}:${posts.length}:${posts[0]?.uri ?? ''}`;
  // Mobile : le bandeau du haut est collé avec les pastilles, et part avec elles (28/12).
  const topIndex = useTopVisibleIndex(listRef, listSignature, inPanel || chrome.retracted ? STICKY_HEADER_PX : STICKY_HEADER_PX + APP_HEADER_PX);
  // Desktop (DK4) : l'auteur du post lu et ceux des autres posts à l'écran, allumés sur la carte.
  useFeedMapLink({ enabled: inPanel && body.kind === 'list', listRef, posts, positions: feed.response?.positions });
  // Desktop : le post lu en haut de Mes abonnements ou du Global, gardé tant qu'une communauté est
  // ouverte ; à son retour, la liste relue (squelette, puis la liste fraîche) est remise sur lui,
  // juste sous les pastilles. Le post n'y est plus : le haut de la liste.
  const readingRef = useRef<{ key: string; uri: string } | null>(null);
  const resumeRef = useRef<{ key: string; uri: string } | null>(null);
  const readUri = body.kind === 'list' && topIndex > 0 ? (posts[topIndex]?.uri ?? null) : null;
  if (controlled && pill.kind !== 'community' && body.kind === 'list') readingRef.current = readUri ? { key: pillKey(pill), uri: readUri } : null;
  useLayoutEffect(() => {
    const resume = resumeRef.current;
    if (!resume || body.kind !== 'list' || resume.key !== pillKey(pill)) return;
    resumeRef.current = null;
    const index = posts.findIndex((post) => post.uri === resume.uri);
    const root = scrollRootOf(topRef.current);
    const row = index >= 0 ? listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`) : null;
    if (!root || !row) return;
    root.scrollTop += row.getBoundingClientRect().top - root.getBoundingClientRect().top - STICKY_HEADER_PX;
  });
  const marker = timelineMarker(body.kind === 'list' ? (posts[Math.min(topIndex, posts.length - 1)]?.createdAt ?? null) : null, now);
  const capsuleVisible = useTimelineCapsule(topRef, listSignature);
  const newPostsToast = useNewPostsToast(feed.newCount, topRef);
  // Umami : le feed regardé, joint à tout événement émis sur l'écran (posts, cartes, sheets…).
  useEffect(() => {
    const data = viewingData(pill);
    if (inPanel) setUmamiPanelData(data);
    else setUmamiScreenData(data);
    // Desktop (DK3) : le feed lu, pour le retour d'une carte de profil ouverte dans le panneau.
    if (inPanel) setHomeFeedView(pill.kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `viewingData` ne lit que `pill`, `verified` et `networks`.
  }, [pill, verified, networks, inPanel, setHomeFeedView]);
  useEffect(() => (inPanel ? () => setUmamiPanelData(null) : undefined), [inPanel]);

  // Le bout de la liste (bloc de fin) et la façon d'en sortir.
  const endRef = useRef<HTMLDivElement>(null);
  const feedEnd = useFeedEnd(endRef, `${feedTabId(pill)}:${listSignature}`, pillData(pill), posts.length, arrival?.endReached ?? null);
  // Jusqu'où on défile dans chaque liste, et le temps passé sur chaque pastille.
  const communityData = pill.kind === 'community' ? { community: pill.id } : {};
  const depth = useListDepth({
    listRef,
    listKey: body.kind === 'list' ? `${feedTabId(pill)}:${listSignature}` : null,
    items: posts.length,
    event: `feed_${pill.kind}_depth`,
    data: { ...communityData, posts: posts.length },
    resume: arrival?.depth ?? null,
  });
  useTabTime({ tabKey: feedTabId(pill), event: `feed_${pill.kind}_time`, data: communityData });

  // Le départ de l'écran (F12) : la pastille, la position de `<main>` (suivie au défilement : au
  // démontage, la page peut déjà avoir bougé), l'heure, et ce qu'Umami a déjà compté de cette liste.
  const pillRef = useRef(pill);
  const verifiedRef = useRef(verified);
  useEffect(() => {
    pillRef.current = pill;
    verifiedRef.current = verified;
  }, [pill, verified]);
  const scrollTopRef = useRef(arrival?.scrollTop ?? 0);
  useEffect(() => {
    const main = scrollRootOf(topRef.current);
    if (!main) return;
    const onScroll = () => {
      scrollTopRef.current = main.scrollTop;
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, []);
  const reachedEnd = feedEnd.reached;
  const deepest = depth.deepest;
  useLayoutEffect(
    () => () =>
      recordFeedDeparture(cache, {
        pill: pillRef.current,
        verified: verifiedRef.current,
        leftAt: Date.now(),
        scrollTop: scrollTopRef.current,
        endReached: reachedEnd(),
        depth: deepest(),
      }),
    [cache, reachedEnd, deepest],
  );

  // Le compteur des 48 h vaut pour tous les feeds : on garde le dernier connu pendant un changement
  // de pastille, sinon la bande disparaît puis revient et tout l'écran saute.
  // L'interrupteur « Vérifiés » (08/12) : le compteur des seuls auteurs vérifiés, gardé à part.
  // Les plateformes (17/12) : un compteur par filtre (`verified`, plateformes), gardé à part de même.
  const windowFilterKey = (isVerified: boolean, kept: readonly string[] | null | undefined) =>
    `${isVerified ? 'verified' : 'all'}:${kept && kept.length > 0 ? kept.join(',') : '*'}`;
  const [windowCounts, setWindowCounts] = useState<Record<string, number>>(() => {
    const kept = arrival?.response?.meta.windowPosts ?? null;
    return kept === null ? {} : { [windowFilterKey(arrival?.verified === true, arrival?.response?.meta.networks)]: kept };
  });
  const servedWindowPosts = feed.response?.meta.windowPosts ?? null;
  const servedWindowKey = windowFilterKey(feed.response?.meta.verified === true, feed.response?.meta.networks);
  useEffect(() => {
    if (servedWindowPosts !== null) setWindowCounts((previous) => ({ ...previous, [servedWindowKey]: servedWindowPosts }));
  }, [servedWindowPosts, servedWindowKey]);
  const windowPosts = windowCounts[windowFilterKey(verified, networks)] ?? null;

  const showNewPosts = () => {
    trackUmami('feed_new_posts_click', { count: feed.newCount });
    feedEnd.exit('new_posts');
    feed.showNewPosts();
    setNow(Date.now());
    scrollToTop();
  };

  // Le feed illisible (EndFeedError) : une fois par erreur affichée, pas à chaque rendu.
  const shownError = body.kind === 'error' ? body.code : null;
  useEffect(() => {
    if (shownError) trackUmami('feed_load_error', { code: shownError });
  }, [shownError]);
  // « Vérifiés » sans post sur la pastille (08/12) : une fois par liste vide affichée.
  const emptyVerified = body.kind === 'noVerified' ? pillKey(pill) : null;
  useEffect(() => {
    if (emptyVerified) trackUmami('feed_filter_verified_empty');
  }, [emptyVerified]);
  // Les plateformes cochées sans post sur la pastille (17/12) : de même.
  const emptyNetworks = body.kind === 'noNetworks' ? `${pillKey(pill)}:${networksParam(networks)}:${verified}` : null;
  useEffect(() => {
    if (emptyNetworks) trackUmami('feed_filter_networks_empty');
  }, [emptyNetworks]);

  /* ── ♡ et ↻ ──────────────────────────────────────────────────────────── */

  const actions = useFeedActions({ linked, updatePost: feed.updatePost });
  const bookmarks = useFeedBookmarks({ linked, updatePost: feed.updatePost });
  const [reconnecting, setReconnecting] = useState(false);

  // Retour d'une reconnexion demandée par un signet : ceux qui attendent ce réseau partent (26/11).
  useEffect(() => {
    const network = takeBookmarkResend();
    if (network && linked[network]) void sendPendingBookmarks(network);
    // Une fois, à l'arrivée sur l'écran.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectNetwork = (network: FeedPlatform) => {
    trackUmami('feed_action_connect_click', { network });
    markAppReturn('feed');
    router.push(V3_NETWORK_PATH);
  };

  // `event` null : une reconnexion partie de la sheet de rédaction, sans événement à elle (liste du 04/11 ;
  // son échec est déjà compté en `feed_compose_error`). Le texte, gardé à chaque frappe, revient au prochain +.
  const reconnectNetwork = async (
    network: FeedPlatform,
    event: 'feed_action_reconnect_click' | 'feed_follow_reconnect_click' | 'feed_reply_reconnect_click' | null = 'feed_action_reconnect_click',
  ) => {
    if (event) trackUmami(event, { network });
    markAppReturn('feed');
    setReconnecting(true);
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    // Handle ou instance inconnus ou refusés : le choix du réseau, avec le même retour.
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  /* ── Publier un post (le +, 04/11 ; famille des sheets centrées sur desktop, 10/11) ─────────── */

  const compose = useFeedCompose({ linked });
  const share = useVideoShare();
  const composeNetworks = (['bluesky', 'mastodon'] as const).filter((network) => linked[network]);

  /* ── Les réponses d'un post, sous lui, et y répondre (26/11 ; esquisse « sous le post », cas 16) ── */

  // Les cartes dépliées (chacune garde son état, plusieurs à la fois) ; tout se replie au changement
  // de pastille. Les réponses signalées ici sont cachées aussitôt, leurs réponses avec elles.
  const [openReplies, setOpenReplies] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenReplies, setHiddenReplies] = useState<ReadonlySet<string>>(() => new Set());
  const repliesPill = pillKey(pill);
  useEffect(() => {
    setOpenReplies(new Set());
  }, [repliesPill]);
  const toggleReplies = (post: FeedNetworkPost, via: 'button' | 'teaser' = 'button') => {
    const opening = !openReplies.has(post.uri);
    if (opening) trackUmami(via === 'teaser' ? 'feed_replies_teaser_click' : 'feed_replies_open', { network: post.platform });
    setOpenReplies((current) => {
      const next = new Set(current);
      if (opening) next.add(post.uri);
      else next.delete(post.uri);
      return next;
    });
  };
  // « Connecter … pour répondre » : le choix du réseau, avec le retour au feed (sans événement à
  // lui : la liste du 26/11 n'en a pas).
  const connectForReply = () => {
    markAppReturn('feed');
    router.push(V3_NETWORK_PATH);
  };

  /* ── Signaler un post (F15 C2a) ──────────────────────────────────────── */

  const [reportTarget, setReportTarget] = useState<FeedReportTarget | null>(null);
  const openReplyReport = (reply: FeedReply) => {
    trackUmami('feed_report_open', { network: reply.platform });
    const name = reply.displayName?.trim() || (reply.handle ? `@${reply.handle.replace(/^@/, '')}` : '');
    setReportTarget({ platform: reply.platform, uri: reply.uri, variant: 'reply', preview: { name, avatarUrl: reply.avatarUrl, text: reply.text } });
  };
  const openReport = (post: FeedPost) => {
    trackUmami('feed_report_open', { network: post.platform });
    setReportTarget(reportTargetOf(post));
  };

  /* ── Carte de profil de l'auteur, et le suivre (F8) ──────────────────── */

  const author = useFeedAuthor();
  const [jobSheetOpen, setJobSheetOpen] = useState(false);
  // Un job lancé ailleurs (Relations, reconnexion automatique) ne fait rien apparaître ici.
  const followedHere = useRef<string | null>(null);
  const reloadAuthor = author.reload;
  // Après un suivi lancé d'ici (05/11) : « Mes abonnements » relu post par post, pour que les
  // posts de la personne suivie arrivent derrière le bandeau « N nouveaux posts » même s'ils sont
  // plus anciens que le premier affiché. Le worker prévient le service APRÈS avoir publié la fin du
  // job (jobProcessor.ts) : une première relecture à 5 s, une seconde à 30 s si rien n'est venu.
  const refreshAfterFollowRef = useRef(feed.refreshAfterFollow);
  useEffect(() => {
    refreshAfterFollowRef.current = feed.refreshAfterFollow;
  }, [feed.refreshAfterFollow]);
  const followRefreshTimers = useRef<number[]>([]);
  useEffect(() => () => followRefreshTimers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const refreshFeedAfterFollow = () => {
    followRefreshTimers.current.forEach((timer) => window.clearTimeout(timer));
    followRefreshTimers.current = [
      window.setTimeout(() => {
        void refreshAfterFollowRef.current().then((added) => {
          if (added > 0) return;
          followRefreshTimers.current.push(window.setTimeout(() => void refreshAfterFollowRef.current(), FOLLOW_REFRESH_RETRY_MS));
        });
      }, FOLLOW_REFRESH_FIRST_MS),
    ];
  };
  const followJob = useFollowJob({
    onEnded: (view) => {
      if (!followedHere.current) return;
      trackUmami('relations_follow_job_end', { state: view.state });
      setJobSheetOpen(true);
      reloadAuthor();
      refreshFeedAfterFollow();
    },
  });

  // La carte de la personne morale d'une vidéo (Y3) ou d'un de ses posts (13/11) : la carte de la
  // recherche, retour sur le feed.
  const videoAuthor = useAccountCard({
    linked,
    reconnect,
    returnTo: 'feed',
    source: 'feed',
    onFollowClick: (networks, back) => trackUmami('feed_follow_click', { networks, back }),
  });
  const openVideoAuthor = (post: FeedVideoPost) => {
    const account = videoAuthorAccount(post);
    if (!account) return;
    trackUmami('feed_profile_open', { network: 'youtube' });
    videoAuthor.open(account);
  };

  const openAuthor = (post: FeedNetworkPost) => {
    trackUmami('feed_profile_open', { network: post.platform });
    // Le post d’une personne morale (13/11) : sa carte, comme depuis une de ses vidéos.
    const publicAccount = publicAccountPostAccount(post);
    if (publicAccount) {
      videoAuthor.open(publicAccount);
      return;
    }
    rememberProfileOpen('feed', 'feed-author', post.uri, post);
    author.open(post);
  };
  // Desktop (09/11) : la flèche d'une fiche ouverte depuis l'étiquette de cette carte la rouvre.
  useProfileReturn<FeedNetworkPost>('feed', 'feed-author', (post) => author.open(post));

  // La vidéo d'un MEMBRE (022, 28/10) : la carte d'auteur d'un post, celle de son compte Bluesky
  // ou Mastodon (suivre, ne plus suivre), comme depuis un de ses posts.
  const videoAuthorOpener = (post: FeedVideoPost): (() => void) | undefined => {
    const memberPost = memberVideoAuthorPost(post);
    if (memberPost) return () => openAuthor(memberPost);
    return post.authorKey ? () => openVideoAuthor(post) : undefined;
  };

  const retryFollow = () => {
    if (!followedHere.current) return;
    trackUmami('profile_follow_retry', { source: 'feed' });
    void followAuthor(followedHere.current);
  };

  const followAuthor = async (identityId: string) => {
    followedHere.current = identityId;
    author.close();
    const result = await followJob.startFeedAuthor(identityId);
    if (result === 'started' || result === 'error') setJobSheetOpen(true);
  };

  // « Ne plus suivre » (U3) : sur la carte d'un auteur suivi ; à la fin, la carte se relit. Le feed,
  // lui, change au prochain calcul du service (le worker le prévient en fin de job).
  const unfollow = useProfileUnfollow({
    linked,
    source: 'feed',
    onEnded: () => reloadAuthor(),
    onReconnect: (network) => void reconnectNetwork(network, 'feed_follow_reconnect_click'),
  });

  const authorIdentityId = author.state?.profile?.follow?.identityId ?? null;
  const jobReauth = followJob.job?.state === 'needs_reauth' && followJob.job.reauthProvider ? [followJob.job.reauthProvider] : [];
  const authorAction = feedProfileAction(author.state?.profile ?? null, linked, {
    needsReauth: jobReauth,
    pending: authorIdentityId !== null && followJob.pendingIdentityIds.has(authorIdentityId),
    preferred: author.state?.post.platform,
  });
  const authorButton: ProfileSheetAction | null =
    author.state?.status === 'loading'
      ? { label: t('author.loading'), onClick: () => undefined, loading: true }
      : authorAction.kind === 'follow' && authorIdentityId
      ? {
          label: t(authorAction.back ? 'author.followBack' : 'author.follow'),
          onClick: () => {
            trackUmami('feed_follow_click', { networks: followNetworksLabel(authorAction.networks), back: authorAction.back });
            void followAuthor(authorIdentityId);
          },
        }
      : authorAction.kind === 'pending'
        ? { label: t('author.pending'), onClick: () => undefined, disabled: true }
        : authorAction.kind === 'connect'
          ? {
              label: t('author.connect', { network: t(`networks.${authorAction.network}`) }),
              onClick: () => {
                trackUmami('feed_follow_connect_click', { network: authorAction.network });
                markAppReturn('feed');
                router.push(V3_NETWORK_PATH);
              },
            }
          : authorAction.kind === 'reconnect'
            ? {
                label: t('author.reconnect', { network: t(`networks.${authorAction.network}`) }),
                onClick: () => void reconnectNetwork(authorAction.network, 'feed_follow_reconnect_click'),
              }
            : null;

  /* ── Rendu ───────────────────────────────────────────────────────────── */

  return (
    <div className="flex flex-1 flex-col">
      {/* Le bandeau du haut (mobile ; sur desktop, la barre latérale porte le logo et la recherche). Il monte de
          sa hauteur et de celle des pastilles (55 + 72px) : du même pas qu'elles, comme un seul bloc. */}
      {inPanel ? null : (
        <div
          onFocus={chrome.reveal}
          className={clsx(
            'sticky top-0 z-20 shrink-0 bg-page transition-transform duration-200 ease-out motion-reduce:transition-none desktop:hidden',
            chrome.retracted && '-translate-y-[127px]',
          )}
        >
          <AppHeader />
        </div>
      )}
      <Heading ref={topRef} tabIndex={-1} className="sr-only">
        {t('title')}
      </Heading>
      {chosenCommunity === null ? <FeedSubHeader windowPosts={windowPosts} verified={verified} networks={networks} className="mt-6" /> : null}

      {/* Desktop (D3 v2) : la barre réduite de la fiche, collée en haut du panneau dans un bloc de
          hauteur nulle (elle n'agrandit pas l'en-tête : rien ne saute dessous) ; les pastilles se
          collent juste sous elle (80px : 16 de marge + 64 de barre). */}
      {chosenCommunity !== null && stickyTop ? (
        <div className={clsx('sticky top-0 z-30', !stickyTopInFlow && 'h-0')}>
          <div data-sticky-header className={stickyTopInFlow ? 'px-0.5' : 'bg-page px-0.5 pt-4'}>
            {stickyTop}
          </div>
        </div>
      ) : null}
      <StickyScreenHeader
        // Desktop, une communauté choisie : les pastilles restent collées sous la fiche réduite (D3 v2),
        // elles ne partent pas au défilement.
        retracted={tabsShown && chrome.retracted}
        underAppHeader={!inPanel}
        // Sans pastilles, l'en-tête ne porte que la capsule et la pilule des nouveaux posts.
        padding={tabsShown ? undefined : 'pt-2 pb-0'}
        className={clsx(
          chosenCommunity !== null && stickyTop && (stickyTopInFlow ? 'top-16!' : 'top-20!'),
          // Desktop (09/11) : les feeds du panneau sont posés sur la carte — l'en-tête sans fond.
          inPanel && 'bg-transparent!',
        )}
        onFocus={chrome.reveal}
        overlay={
          <>
            <div role="status" className="flex w-full justify-center">
              {newPostsToast.shown ? (
                <div {...newPostsToast.hold} className="pointer-events-auto flex max-w-full">
                  <NewPostsToast count={feed.newCount} onRefresh={showNewPosts} compact={inPanel} />
                </div>
              ) : null}
            </div>
            {newPostsToast.shown ? null : <FeedTimeCapsule marker={marker} visible={capsuleVisible} />}
          </>
        }
      >
        {tabsShown ? (
          <FeedTabs
            pills={pills}
            active={pill}
            onChange={clickTab}
            panelId={panelId}
            onRemoveCommunity={communityPill ? onCloseCommunity : undefined}
            verified={{ on: verified, onToggle: () => toggleVerified(!verified) }}
            networks={{ selection: networks, onOpen: openNetworks }}
          />
        ) : null}
      </StickyScreenHeader>

      <div
        id={panelId}
        // Desktop, une communauté choisie : pas de pastilles, donc pas d'onglet — la liste est nommée par la fiche.
        role={tabsShown ? 'tabpanel' : undefined}
        aria-labelledby={tabsShown ? feedTabId(pill) : undefined}
        className="flex flex-1 flex-col gap-3 px-5 pb-4"
      >
        {notice ? <FallbackToast reason={notice} /> : null}
        {staleness.stale ? <StaleToast since={staleness.since} now={now} /> : null}

        {body.kind === 'loading' ? (
          <div aria-busy="true" className="flex flex-col gap-3">
            <p className="sr-only" role="status">
              {t('loading')}
            </p>
            {[0, 1, 2].map((index) => (
              <FeedPostSkeleton key={index} withMedia={index === 0} />
            ))}
          </div>
        ) : body.kind === 'error' ? (
          <EndFeedError
            code={body.code}
            onRetry={() => {
              trackUmami('feed_load_retry');
              void feed.reload();
            }}
            onShowAll={verified || networks ? showAllPosts : undefined}
            className="mt-4"
          />
        ) : body.kind === 'noNetworks' ? (
          <EndFeedNoNetworks verified={body.verified} onShowAll={showAllPosts} />
        ) : body.kind === 'noVerified' ? (
          <EndFeedNoVerified onShowAll={() => toggleVerified(false)} />
        ) : body.kind === 'noPost' ? (
          <EndFeedNoPost
            community={body.community}
            onOpenGlobal={
              pill.kind === 'global'
                ? undefined
                : () => {
                    trackUmami('feed_empty_global_click');
                    leaveTo(GLOBAL_PILL);
                  }
            }
          />
        ) : (
          <>
            {/* Les vidéos se lisent ici, une à la fois (17/11) ; recréé à chaque pastille : un
                changement de pastille détruit le lecteur. Seul cet écran le pose (pas l'admin). */}
            <FeedVideoPlaybackProvider key={pillKey(pill)}>
              <ul ref={listRef} className="flex flex-col gap-3">
                {posts.map((post, index) => (
                  <li key={post.uri} data-index={index}>
                    {post.platform === 'youtube' ? (
                      <FeedVideoCard
                        post={post}
                        now={now}
                        onOpenAuthor={videoAuthorOpener(post)}
                        onReport={() => openReport(post)}
                        onBookmark={() => void bookmarks.toggle(post)}
                        bookmarkPending={bookmarks.isPending(post.uri)}
                        onShare={share ? () => share.openShare(post, 'feed') : undefined}
                        playVideos
                      />
                    ) : (
                      <FeedPostCard
                        post={post}
                        now={now}
                        onAction={(action) => void actions.act(post, action)}
                        onOpenAuthor={() => openAuthor(post)}
                        onReport={() => openReport(post)}
                        onReplies={() => toggleReplies(post)}
                        onTeaser={() => toggleReplies(post, 'teaser')}
                        repliesOpen={openReplies.has(post.uri)}
                        replies={
                          openReplies.has(post.uri) ? (
                            <FeedPostReplies
                              post={post}
                              linked={linked}
                              reconnecting={reconnecting}
                              onConnect={connectForReply}
                              onReconnect={(network) => void reconnectNetwork(network, 'feed_reply_reconnect_click')}
                              onReport={openReplyReport}
                              onCollapse={() => toggleReplies(post)}
                              hidden={hiddenReplies}
                              now={now}
                              onCountChange={(update) => feed.updatePost(post.uri, (current) => ({ ...current, replies: update(current.replies) }))}
                            />
                          ) : null
                        }
                        pending={{ like: actions.isPending(post.uri, 'like'), repost: actions.isPending(post.uri, 'repost') }}
                        onBookmark={() => void bookmarks.toggle(post)}
                        bookmarkPending={bookmarks.isPending(post.uri)}
                        quote={post.quote ? <FeedQuoteCard quote={post.quote} compactMedia={shownMedia(post.media).length > 0} openInApp /> : null}
                        playVideos
                        openInApp
                        // Le tutoriel (10/12) : la rangée d'actions du premier post Bluesky ou Mastodon de la liste.
                        tipActions={index === firstNetworkPostIndex}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </FeedVideoPlaybackProvider>
            <div ref={endRef}>
              <EndFeedUpToDate
                next={nextFeed(pill)}
                onOpen={(next) => {
                  trackUmami(`feed_end_to_${next.kind}_click`, targetData(next));
                  feedEnd.exit('next');
                  leaveTo(next);
                }}
                onBackToTop={backToTop}
              />
            </div>
          </>
        )}
      </div>

      <FeedActionSheet
        state={actions.sheet}
        busy={reconnecting}
        onOpenChange={(open) => {
          if (open || reconnecting) return;
          // « Fermer » ou fermeture sans « Connecter », « Reconnecter », « Réessayer ».
          if (actions.sheet) trackUmami('feed_action_cancel', { network: actions.sheet.network });
          actions.closeSheet();
        }}
        onConnect={() => actions.sheet && connectNetwork(actions.sheet.network)}
        onReconnect={() => actions.sheet && void reconnectNetwork(actions.sheet.network)}
        onRetry={() => {
          if (actions.sheet) trackUmami('feed_action_retry', { network: actions.sheet.network });
          actions.retry();
        }}
      />

      <FeedBookmarkSheet
        state={bookmarks.sheet}
        busy={reconnecting}
        onOpenChange={(open) => {
          if (open || reconnecting) return;
          bookmarks.closeSheet();
        }}
        onReconnect={() => {
          const sheet = bookmarks.sheet;
          if (!sheet || sheet.network === 'youtube') return;
          trackUmami('feed_bookmark_reconnect_click', { network: sheet.network });
          markBookmarkResend(sheet.network);
          void reconnectNetwork(sheet.network, null);
        }}
        onRetry={() => {
          if (bookmarks.sheet) trackUmami('feed_bookmark_retry', { network: bookmarks.sheet.network });
          bookmarks.retry();
        }}
      />

      <AccountCardSheets sheets={videoAuthor.sheets} />

      <NetworkFilterSheet
        open={networksOpen}
        onOpenChange={setNetworksOpen}
        networks={FEED_FILTER_NETWORKS}
        selection={networks}
        onToggle={toggleFeedNetwork}
        intro={t('networksIntro')}
      />
      <FeedReportSheet
        post={reportTarget}
        onOpenChange={(open) => {
          if (!open) setReportTarget(null);
        }}
        onReported={(post) => {
          if (post.variant === 'reply') setHiddenReplies((current) => new Set(current).add(post.uri));
          else feed.removePost(post.uri);
        }}
      />

      <ProfileSheet
        item={author.state ? (author.state.profile ?? provisionalProfile(author.state.post)) : null}
        source="feed"
        onOpenChange={(open) => {
          if (!open) author.close();
        }}
        action={authorButton}
        unfollow={
          author.state?.status === 'ready' && author.state.profile && !author.state.profile.self
            ? unfollow.action(author.state.profile, authorIdentityId, author.close, ['follow', 'pending', 'reconnect'].includes(authorAction.kind))
            : null
        }
        showRelation={author.state?.status === 'ready' && (authorAction.kind !== 'follow' || authorAction.back)}
        lastPost={author.state ? authorLastPost(posts.filter(isNetworkPost), author.state.post) : null}
        onLastPostChange={(changed) => feed.updatePost(changed.uri, () => changed)}
        now={now}
      />
      <FollowJobSheet
        open={jobSheetOpen}
        onOpenChange={(open) => {
          setJobSheetOpen(open);
          if (!open) followJob.clearLaunchError();
        }}
        job={followJob.launchError ? null : followJob.job}
        launchError={followJob.launchError}
        retrying={followJob.starting}
        onContinue={() => setJobSheetOpen(false)}
        onClose={() => {
          setJobSheetOpen(false);
          followJob.clearLaunchError();
        }}
        onRetry={retryFollow}
        onReconnect={(network) => void reconnectNetwork(network, 'feed_follow_reconnect_click')}
        mastodonInstance={reconnect.mastodon?.input ?? null}
      />
      <UnfollowSheets sheets={unfollow.sheets} />

      {/* Le bouton + : seulement avec un compte Bluesky ou Mastodon lié (choix de la session, 04/11). */}
      {composeNetworks.length > 0 ? <FeedComposeButton onClick={compose.openCompose} retracted={chrome.retracted} /> : null}
      <FeedComposeSheet
        open={compose.open}
        onDismiss={() => compose.close({ discard: false })}
        available={[...composeNetworks]}
        limits={compose.limits}
        text={compose.text}
        networks={compose.networks}
        published={compose.published}
        images={compose.images}
        imageError={compose.imageError}
        blocker={compose.blocker}
        status={compose.status}
        reconnecting={reconnecting}
        onTextChange={compose.setText}
        onToggleNetwork={compose.toggleNetwork}
        onAddFiles={compose.addFiles}
        onRemoveImage={compose.removeImage}
        onAltChange={compose.setAlt}
        onPublish={compose.publish}
        onCancel={() => compose.close({ discard: true })}
        onRetry={compose.retry}
        onReconnect={(network) => void reconnectNetwork(network, null)}
        onOpenPost={compose.openPost}
        onResultClose={() => (compose.status.kind === 'done' ? compose.close({ discard: true }) : compose.backToForm())}
      />
    </div>
  );
}
