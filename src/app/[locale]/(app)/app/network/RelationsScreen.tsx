'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { NetworkFilterButton, NetworkFilterSheet } from '@/components/v3/NetworkFilter';
import { useNetworkSelection } from '@/hooks/useNetworkSelection';
import { useRelationsMap } from '@/components/v3/RelationsMapState';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { relationsMapTab } from '@/lib/v3/relationsMap';
import { UnreachableSheet, type UnreachableSheetContentProps } from '@/components/v3/relations/UnreachableSheet';
import { SettingsErrorMessage, SettingsErrorModal, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { ConnectNetworkBlock } from '@/components/v3/relations/ConnectNetworkBlock';
import { ContactRow, contactDisplayName, type ContactRowFollowState } from '@/components/v3/relations/ContactRow';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { FollowersCommunities, type FollowersCommunityStat } from '@/components/v3/relations/FollowersCommunities';
import { FollowJobSheet } from '@/components/v3/relations/FollowJobSheet';
import { ProfileSheet } from '@/components/v3/relations/ProfileSheet';
import { useProfileReturn } from '@/hooks/useProfileReturn';
import { rememberProfileOpen } from '@/lib/v3/ficheBack';
import { UnfollowSheets, useProfileUnfollow } from '@/components/v3/relations/UnfollowSheets';
import { useAuthorLastPost } from '@/hooks/useFeedAuthor';
import { ArchiveImportBanner, AutoFollowConfirm, AutoFollowNote, FollowJobBanner, ReauthBanner } from '@/components/v3/relations/RelationsBanners';
import { RelationsEmptyState } from '@/components/v3/relations/RelationsEmptyState';
import { RelationsSectionTitle, RelationsShowMore } from '@/components/v3/relations/RelationsSections';
import { RelationsSubHeader } from '@/components/v3/relations/RelationsSubHeader';
import { RelationsTitle } from '@/components/v3/relations/RelationsTitle';
import { relationTabId, RelationTabs } from '@/components/v3/relations/RelationTabs';
import { FollowSelectionBar, SelectionToolbar } from '@/components/v3/relations/Selection';
import { StickyScreenHeader } from '@/components/v3/StickyScreenHeader';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { LoadMoreSentinel } from '@/components/v3/relations/LoadMoreSentinel';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useFollowJob } from '@/hooks/useFollowJob';
import { useMyNetworkList } from '@/hooks/useMyNetworkList';
import { useRecentFollows } from '@/hooks/useRecentFollows';
import { useListDepth, useTabTime } from '@/hooks/useScreenVisit';
import { useScrollChrome } from '@/hooks/useScrollChrome';
import { useRouter } from '@/i18n/navigation';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { FollowJobView } from '@/lib/types/followJob';
import type { MyNetworkItem, MyNetworkTab } from '@/lib/types/myNetwork';
import type { GlobalStats, RelationsCounts } from '@/lib/types/stats';
import { apiRequest } from '@/lib/v3/apiRequest';
import { confirmAutomaticFollow, isSilentFollowJob, startAutomaticFollow } from '@/lib/v3/automaticFollow';
import { setAutomaticReconnect } from '@/lib/services/settingsService';
import { readTipsState, TIPS_CHANGE_EVENT, type TipsState } from '@/lib/v3/tips';
import { clearAppReturn, markAppReturn } from '@/lib/v3/appReturn';
import { archivePagePath, archivesToOffer, dismissArchiveBanner, readArchiveBannerDismissed } from '@/lib/v3/archiveImport';
import { useAppStatus } from '@/hooks/useAppStatus';
import { useArchiveImportProgress } from '@/hooks/useArchiveImportProgress';
import {
  arrivalTab,
  autoConfirmVisible,
  catchupWanted,
  isToFollowEmpty,
  loadSelection,
  reauthProviders,
  relationTabs,
  rowFollowState,
  saveSelection,
  selectableIdentityIds,
  selectAllLoaded,
  stoppedJobSettleDelay,
  toggleIdentityId,
  countsRefreshDelay,
  nextCommunityFilter,
  targetInstanceWithStatus,
  toFollowHeadingAt,
  type ReauthProvider,
} from '@/lib/v3/relations';
import { V3_NETWORK_PATH, V3_RELATIONS_TAB_PARAM } from '@/lib/v3/routes';
import { settingsSectionLink } from '@/lib/v3/settingsDesktop';
import { setUmamiScreenData, trackErrorShown, trackUmami } from '@/lib/v3/umami';
import { identityIdFromKey } from '@/lib/v3/unfollow';
import {
  RELATIONS_FILTER_NETWORKS,
  RELATIONS_NETWORKS_STORAGE_KEY,
  TO_FOLLOW_FILTER_NETWORKS,
  networksParam,
  restrictNetworks,
  toggleNetwork,
  toggleNetworkInSubset,
  type RelationsFilterNetwork,
} from '@/lib/v3/networkFilter';

/**
 * Relations v3 (/app/network). Décisions : CLAUDE.md racine, « Front v3 — Relations ».
 *
 * - En-tête : GET /api/stats/total (57,7 M, + N en 24 h) ; en échec, les chiffres disparaissent.
 *   La prise = `automatic_reconnect`, elle mène aux Réglages.
 * - Onglets (relationTabs) : À suivre · Lien mutuel · Suivi · Vous suit ; arrivée sur À suivre sans
 *   reconnexion automatique, sur Suivi avec. À suivre disparaît quand sa première page n'a ni `items` ni
 *   `unlinked` (elle est lue dès l'arrivée, quel que soit l'onglet) ; en reconnexion automatique, il ne
 *   paraît qu'une fois lu non vide (17/12), avec une ligne en tête (AutoFollowNote).
 * - Reconnexion automatique (17/12) : rattrapage à l'arrivée (catchupWanted → POST /api/follow-jobs
 *   { automatic: 'catchup' }, le serveur décide) ; le job lancé sans clic n'ouvre pas sa sheet, le bandeau
 *   suffit.
 * - La question « on continue ? » (18/12, `autoConfirmDue`, lue côté serveur) : tant qu'elle attend, l'écran
 *   est celui du mode manuel (onglets, arrivée sur À suivre, aucun rattrapage) ; elle se montre en tête d'À
 *   suivre, à la place d'AutoFollowNote, après les astuces de l'écran (`autoConfirmVisible`). « Oui » → POST
 *   /api/users/automatic-reconnect/confirm puis le rattrapage ; « Non » → le réglage éteint (la route des
 *   Réglages). L'onglet ouvert ne bouge pas à la réponse.
 * - Listes : GET /api/my_network, keyset, la suite au défilement ; pas de cache (v1). Vous suit :
 *   « Communautés de vos followers » (GET /api/graph/followers-community-stats) au-dessus ; un clic
 *   sur une pastille réduit la liste à sa communauté (`community`, 090), un second l'enlève ; le
 *   filtre n'est pas gardé en changeant d'onglet (ni dans l'URL).
 * - Suivre (ligne, carte de profil, sélection) : POST /api/follow-jobs { identityIds } → sheet du job ;
 *   fermée pendant le job, un bandeau et le cercle du titre la rouvrent. Fin du job (SSE, ou
 *   relecture de secours) : la sheet se rouvre sur le résultat, À suivre et Suivi sont relus.
 *   « Continuer » → Suivi. File fermée (503), 429, réseau : l'erreur dans la sheet, « Réessayer ».
 * - Ne plus suivre (U3) : sur la carte d'un contact suivi, quel que soit l'onglet
 *   (`useProfileUnfollow`) → confirmation → POST /api/unfollow → sheet du retrait ; à la fin, les
 *   listes et « Mes relations (x/y) » sont relues. Pas de sélection multiple (21/10).
 * - Reconnexion : bandeau par source en needs_reauth (GET /api/network-sync/status) ou job de follow
 *   en needs_reauth ; un clic = startConnection avec le handle / l'instance de la session, retour
 *   par /onboarding/upload puis ici (marqueur appReturn `relations`). « Connectez-vous sur … » :
 *   le choix du réseau de l'onboarding, même retour.
 * - Sélection gardée en sessionStorage (rechargement, retour de reconnexion).
 * - Défilement (08/10 et 20/10 : le même effet que Feeds) : la bande des chiffres part avec
 *   le logo ; le titre, les onglets et, sur À suivre, la barre de sélection restent collés
 *   (StickyScreenHeader), et partent avec la NavTab au défilement vers le bas — sauf en mode
 *   sélection, où rien ne bouge (« Tout sélectionner » et « Suivre (n) » restent à portée).
 */
type ReconnectTarget = { networkId: OnboardingNetworkId; input: string };
export type RelationsReconnectTargets = Partial<Record<ReauthProvider, ReconnectTarget>>;

type HeaderStats = { accounts: number | null; newLast24h?: number };

function useHeaderStats(): HeaderStats {
  const [stats, setStats] = useState<HeaderStats>({ accounts: null });
  useEffect(() => {
    let cancelled = false;
    void apiRequest<GlobalStats>('/api/stats/total', { cache: 'no-store' }).then((result) => {
      if (cancelled || !result.ok || !result.data.connections) return;
      const { followers, following, newLast24h } = result.data.connections;
      setStats({ accounts: followers + following, newLast24h });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return stats;
}

export function RelationsScreen({
  autoReconnect,
  autoConfirmDue = false,
  reconnect,
  mastodonInstance = null,
  initialTab = null,
}: {
  autoReconnect: boolean;
  /** La question « on continue ? » attend la réponse de la personne (`followJobService.automaticConfirmDue`, 18/12). */
  autoConfirmDue?: boolean;
  reconnect: RelationsReconnectTargets;
  /** Hôte de l'instance Mastodon liée : « Injoignable depuis … » (050). */
  mastodonInstance?: string | null;
  /** `?tab=` (05/11) : l'onglet d'arrivée demandé, s'il fait partie des onglets montrés. */
  initialTab?: MyNetworkTab | null;
}) {
  const t = useTranslations('v3Relations');
  const tSections = useTranslations('v3Relations.sections');
  const tNetworks = useTranslations('v3NetworkFilter');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const panelId = useId();
  const stats = useHeaderStats();

  // Arrivé ici au retour d'un détour par l'onboarding : le marqueur a servi.
  useEffect(() => clearAppReturn(), []);

  /* ── La question « on continue ? » (Fanny, 18/12) ───────────────────────── */

  // La réponse donnée sur cet écran ; oubliée quand la page relue (router.refresh) change le réglage ou la question.
  const [confirmAnswer, setConfirmAnswer] = useState<'yes' | 'no' | null>(null);
  useEffect(() => setConfirmAnswer(null), [autoReconnect, autoConfirmDue]);
  const confirmPending = autoReconnect && autoConfirmDue && confirmAnswer === null;
  // Tant que la question attend (ou après « Non »), rien ne part sans clic : l'écran est celui du mode manuel.
  const followsAutomatically = autoReconnect && !confirmPending && confirmAnswer !== 'no';
  // Les astuces vues sur l'appareil : la question passe après celles de Relations.
  const [tipsState, setTipsState] = useState<TipsState | null>(null);
  useEffect(() => {
    const sync = () => setTipsState(readTipsState());
    sync();
    window.addEventListener(TIPS_CHANGE_EVENT, sync);
    return () => window.removeEventListener(TIPS_CHANGE_EVENT, sync);
  }, []);

  /* ── Onglets ─────────────────────────────────────────────────────────── */

  // Filtrer par plateforme (Fanny, 18/12) : X, Bluesky, Mastodon, retenus sur l'appareil, les mêmes dans les
  // quatre onglets ; « À suivre » n'en garde que Bluesky et Mastodon (on n'y suit pas sur X).
  const [networks, setNetworks] = useNetworkSelection(RELATIONS_NETWORKS_STORAGE_KEY, RELATIONS_FILTER_NETWORKS);
  const toFollowNetworks = restrictNetworks(networks, TO_FOLLOW_FILTER_NETWORKS);
  const [networksOpen, setNetworksOpen] = useState(false);

  // Lu dans les deux modes (17/12) : en reconnexion automatique aussi, « À suivre » paraît s'il n'est pas vide.
  const toFollow = useMyNetworkList('to_follow', null, null, networks);
  // Filtré, « À suivre » ne disparaît pas quand il est vide : c'est de là qu'on enlève le filtre.
  const toFollowEmpty =
    toFollow.status === 'ready' && toFollow.firstPage ? toFollowNetworks === null && isToFollowEmpty(toFollow.firstPage) : null;
  const tabs = relationTabs(followsAutomatically, toFollowEmpty);
  const [chosenTab, setChosenTab] = useState<MyNetworkTab | null>(initialTab);
  // `?tab=` a servi : retiré de l'adresse (un rechargement repartirait sur l'onglet d'arrivée).
  useEffect(() => {
    if (!initialTab) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(V3_RELATIONS_TAB_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [initialTab]);
  // Vous suit réduit à une communauté du bloc (090) ; null = tous les followers.
  const [communityFilter, setCommunityFilter] = useState<number | null>(null);
  // Desktop, DK5 (06/11) : ou une sous-communauté de cette communauté (122), posée par
  // « Voir les N dans le panneau → » de la modale de la carte.
  const [subFilter, setSubFilter] = useState<string | null>(null);
  const activeTab = chosenTab && tabs.includes(chosenTab) ? chosenTab : arrivalTab(followsAutomatically, toFollowEmpty);
  const other = useMyNetworkList(
    activeTab === 'to_follow' ? null : activeTab,
    activeTab === 'followers' ? communityFilter : null,
    activeTab === 'followers' ? subFilter : null,
    networks,
  );
  // 052 : « Nouveaux depuis votre dernière visite » (À suivre) et « Suivis ces 7 derniers jours » (Suivi).
  const toFollowNewCount = toFollow.firstPage?.newCount ?? 0;
  const recentFollows = useRecentFollows(activeTab === 'following' ? (other.firstPage?.recent ?? null) : null);
  const recentListId = useId();
  const list = activeTab === 'to_follow' ? toFollow : other;

  // Pas de point sur l'onglet À suivre (retiré le 01/10) : il n'apparaissait jamais à l'arrivée
  // (l'onglet marquait tout comme vu aussitôt), et la section « Nouveaux depuis votre dernière
  // visite » (052) dit la même chose, dans la liste.

  const changeTab = (tab: MyNetworkTab) => {
    if (tab === activeTab) return;
    trackUmami(`relations_tab_${tab}_click`);
    setChosenTab(tab);
    setCommunityFilter(null);
    setSubFilter(null);
    // Pas de cache en v1 : À suivre se relit à l'ouverture (les autres onglets se lisent au montage de leur liste).
    if (tab === 'to_follow') void toFollow.reload();
  };

  /* ── Communautés des followers, sources à reconnecter ───────────────── */

  const [communities, setCommunities] = useState<FollowersCommunityStat[] | null>(null);
  useEffect(() => {
    if (activeTab !== 'followers' || communities !== null) return;
    void apiRequest<{ communities?: FollowersCommunityStat[] }>('/api/graph/followers-community-stats', { cache: 'no-store' }).then((result) => {
      setCommunities(result.ok ? (result.data.communities ?? []) : []);
    });
  }, [activeTab, communities]);
  const catalog = useCommunities();
  // Desktop, DK5 (esquisse D8) : une pastille ouvre la modale « Vos relations dans <nom> » sur la
  // carte (sa pastille allumée, la liste pas encore filtrée) ; « Voir les N dans le panneau → » de la
  // modale pose le filtre. Un second clic sur la pastille de la modale ouverte la ferme. Mobile : le
  // filtre, comme avant.
  const isDesktop = useIsDesktop();
  const relationsMap = useRelationsMap();
  const modalCommunity = isDesktop && relationsMap.modal && relationsMap.modal.sub === null ? relationsMap.modal.community : null;
  const selectCommunity = (community: number) => {
    if (isDesktop) {
      if (modalCommunity === community) {
        trackUmami('relations_modal_close');
        relationsMap.closeModal();
        return;
      }
      trackUmami('relations_followers_community_open', { community });
      relationsMap.openModal({ community, sub: null, anchor: null });
      return;
    }
    const next = nextCommunityFilter(communityFilter, community);
    if (next !== null) trackUmami('relations_followers_community_filter', { community: next });
    else trackUmami('relations_followers_community_clear');
    setCommunityFilter(next);
  };
  // « ✕ Toutes » sous les pastilles, « Voir tous vos followers » de la liste filtrée vide.
  const clearCommunityFilter = () => {
    trackUmami('relations_followers_community_clear');
    setCommunityFilter(null);
    setSubFilter(null);
  };
  // Le rond « Plateformes » et sa sheet (18/12). Dans « À suivre », les cases sont Bluesky et Mastodon ; X garde
  // son état pour les autres onglets.
  const shownNetworks = activeTab === 'to_follow' ? toFollowNetworks : networks;
  const openNetworks = () => {
    trackUmami('relations_filter_networks_open');
    setNetworksOpen(true);
  };
  const toggleRelationsNetwork = (network: RelationsFilterNetwork) => {
    const next =
      activeTab === 'to_follow'
        ? toggleNetworkInSubset(networks, network as (typeof TO_FOLLOW_FILTER_NETWORKS)[number], TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)
        : toggleNetwork(networks, network, RELATIONS_FILTER_NETWORKS);
    if (next === networks) return;
    const wasShown = shownNetworks === null || shownNetworks.includes(network as never);
    trackUmami(`relations_filter_network_${network === 'twitter' ? 'x' : network}_${wasShown ? 'off' : 'on'}`);
    setNetworks(next);
  };
  // « Voir tout le monde » de la liste filtrée vide.
  const clearNetworks = () => {
    trackUmami('relations_filter_networks_reset');
    setNetworks(null);
  };
  const shownNetworkNames =
    shownNetworks !== null ? format.list(shownNetworks.map((network) => tNetworks(`networks.${network}`)), { type: 'disjunction' }) : null;
  const filterName = communityFilter !== null ? ((subFilter ? catalog.subName(subFilter) : null) ?? catalog.name(communityFilter)) : null;
  // L'onglet ouvert : la carte du layout allume ses personnes (06/11 ; desktop seulement).
  const { setTab: setMapTab } = relationsMap;
  useEffect(() => {
    setMapTab(isDesktop ? relationsMapTab(activeTab) : null);
  }, [isDesktop, activeTab, setMapTab]);
  useEffect(() => () => setMapTab(null), [setMapTab]);
  // « Voir les N dans le panneau → » : Vous suit, filtré sur la communauté ou la sous-communauté.
  const { filterRequest, clearFilterRequest } = relationsMap;
  useEffect(() => {
    if (!filterRequest) return;
    setChosenTab('followers');
    setCommunityFilter(filterRequest.community);
    setSubFilter(filterRequest.sub);
    clearFilterRequest();
  }, [filterRequest, clearFilterRequest]);

  // Archives X et LinkedIn à importer (04/11) : le bandeau d'« À suivre », sauf s'il a été
  // masqué sur cet appareil ; lu après le montage (localStorage).
  const { archives, loaded: archivesLoaded } = useArchiveImportProgress();
  const [archiveBannerDismissed, setArchiveBannerDismissed] = useState(true);
  useEffect(() => setArchiveBannerDismissed(readArchiveBannerDismissed()), []);
  const archivesOffered = archivesLoaded && !archiveBannerDismissed ? archivesToOffer(archives) : [];

  const [syncReauth, setSyncReauth] = useState<ReauthProvider[]>([]);
  // Les syncs lus par le layout (lot 3 de la charge, 16/12) : relus ici seulement s'ils sont inconnus.
  const appStatus = useAppStatus();
  useEffect(() => {
    const known = appStatus?.store.syncJobs;
    if (known !== undefined) {
      setSyncReauth(reauthProviders(known));
      return;
    }
    void apiRequest<{ jobs?: { provider: string; status: string }[] }>('/api/network-sync/status', { cache: 'no-store' }).then((result) => {
      if (result.ok) setSyncReauth(reauthProviders(result.data.jobs ?? []));
    });
  }, [appStatus]);

  /* ── « Mes relations (133/332) » ─────────────────────────────────────── */

  // En échec : on garde les derniers chiffres connus (null au premier chargement → pas de chiffres).
  const [relationsCounts, setRelationsCounts] = useState<RelationsCounts | null>(null);
  const loadRelationsCounts = useCallback(() => {
    void apiRequest<RelationsCounts>('/api/stats/relations', { cache: 'no-store' }).then((result) => {
      if (result.ok) setRelationsCounts(result.data);
    });
  }, []);
  useEffect(() => loadRelationsCounts(), [loadRelationsCounts]);

  /* ── Job de follow ───────────────────────────────────────────────────── */

  const [sheetOpen, setSheetOpen] = useState(false);
  const onJobEnded = useCallback(
    (view: FollowJobView) => {
      trackUmami('relations_follow_job_end', { state: view.state });
      // Un job sans aucune cible (« tout suivre » lancé par le réglage, rien à suivre) n'a rien à
      // annoncer : la sheet ne s'ouvre pas d'elle-même (01/10). Déjà ouverte, elle dit « Rien de
      // nouveau à suivre ».
      // Un « tout suivre » lancé sans clic (17/12 : rattrapage, fin d'une récupération) non plus : le
      // bandeau a suffi, les listes relues disent le reste.
      if (view.total > 0 && !isSilentFollowJob(view.jobId)) setSheetOpen(true);
      void toFollow.reload();
      if (activeTab !== 'to_follow') void other.reload();
      // La fin du job change l'empreinte du cache côté serveur : chiffres recalculés.
      loadRelationsCounts();
    },
    [toFollow, other, activeTab, loadRelationsCounts],
  );
  const followJob = useFollowJob({ onEnded: onJobEnded });

  // Rattrapage (A2, Fanny, 17/12) : reconnexion automatique et des contacts à suivre dans À suivre → « tout
  // suivre », une fois par ouverture de l'écran. Le serveur relit le réglage, le suivi en cours et le dernier
  // suivi automatique (24 h) ; le job, s'il part, arrive par useFollowJob (bandeau, sans sheet).
  const catchupAsked = useRef(false);
  const toFollowFirstPage = toFollow.status === 'ready' ? toFollow.firstPage : null;
  useEffect(() => {
    if (catchupAsked.current || !catchupWanted(followsAutomatically, toFollowFirstPage, followJob.active)) return;
    catchupAsked.current = true;
    void startAutomaticFollow('catchup', appStatus?.store);
  }, [followsAutomatically, toFollowFirstPage, followJob.active, appStatus]);

  // La question « on continue ? » : vue une fois par ouverture ; « Oui » l'enregistre puis le rattrapage part
  // (l'effet ci-dessus), « Non » éteint le réglage. L'onglet ouvert est gardé (sinon l'arrivée passerait à Suivi).
  const [confirmBusy, setConfirmBusy] = useState<'yes' | 'no' | null>(null);
  const [confirmFailure, setConfirmFailure] = useState<SettingsFailure | null>(null);
  const answerConfirm = async (answer: 'yes' | 'no', retried = false) => {
    if (confirmBusy) return;
    if (retried) trackUmami('relations_auto_confirm_retry');
    setConfirmBusy(answer);
    const result = answer === 'yes' ? await confirmAutomaticFollow() : await setAutomaticReconnect(false);
    setConfirmBusy(null);
    if (!result.ok) {
      trackUmami('relations_auto_confirm_error', { code: result.code });
      setConfirmFailure({ code: result.code, retry: () => void answerConfirm(answer, true) });
      return;
    }
    trackUmami(answer === 'yes' ? 'relations_auto_confirm_yes' : 'relations_auto_confirm_no');
    setChosenTab(activeTab);
    // « Oui » sur un réglage éteint entre-temps (autre onglet) : rien d'écrit, l'écran repasse en mode manuel.
    setConfirmAnswer(answer === 'yes' && result.data === true ? 'yes' : 'no');
    // Le réglage et la question sont lus côté serveur : la page relue (et le cache de 30 s du navigateur vidé).
    router.refresh();
  };

  // Job arrêté (reconnexion automatique désactivée) : le worker finit son lot après l'arrêt. Une
  // relecture des listes et du compteur, une minute après l'arrêt — seulement dans ce cas (01/10).
  const settleRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    settleRef.current = () => {
      void toFollow.reload();
      if (activeTab !== 'to_follow') void other.reload();
      loadRelationsCounts();
    };
  });
  const stoppedJob = followJob.job?.state === 'cancelled' ? followJob.job : null;
  const stoppedJobId = stoppedJob?.jobId ?? null;
  const stoppedAt = stoppedJob?.finishedAt ?? null;
  useEffect(() => {
    const delay = stoppedJobSettleDelay(stoppedJobId && stoppedAt ? { state: 'cancelled', finishedAt: stoppedAt } : null);
    if (delay === null) return;
    const timeout = window.setTimeout(() => settleRef.current(), delay);
    return () => window.clearTimeout(timeout);
  }, [stoppedJobId, stoppedAt]);

  // Pendant le job, « Mes relations (x/y) » suit l'avancement : relu à chaque progrès (SSE), au
  // plus toutes les 15 s (la dernière relecture en attente part à l'échéance, pas plus tôt).
  const countsRefreshedAt = useRef(0);
  const jobDone = followJob.active ? (followJob.job?.done ?? null) : null;
  useEffect(() => {
    if (jobDone === null) return;
    const timer = window.setTimeout(() => {
      countsRefreshedAt.current = Date.now();
      loadRelationsCounts();
    }, countsRefreshDelay(countsRefreshedAt.current, Date.now()));
    return () => window.clearTimeout(timer);
  }, [jobDone, loadRelationsCounts]);
  const lastAttemptRef = useRef<string[]>([]);

  const reauth = useMemo(() => {
    const providers = new Set<ReauthProvider>(syncReauth);
    if (followJob.job?.state === 'needs_reauth' && followJob.job.reauthProvider) providers.add(followJob.job.reauthProvider);
    return [...providers];
  }, [syncReauth, followJob.job]);

  /* ── Sélection ───────────────────────────────────────────────────────── */

  const [selection, setSelection] = useState<string[] | null>(null);
  useEffect(() => setSelection(loadSelection()), []);
  // Premier passage (montage) : la sélection gardée n'est pas encore relue, on n'écrase rien.
  const selectionSaved = useRef(false);
  useEffect(() => {
    if (!selectionSaved.current) {
      selectionSaved.current = true;
      return;
    }
    saveSelection(selection);
  }, [selection]);
  const selecting = activeTab === 'to_follow' && selection !== null;

  // La question « on continue ? » à l'écran : en tête d'À suivre, hors sélection (`autoConfirmVisible`).
  const confirmVisible = activeTab === 'to_follow' && !selecting && autoConfirmVisible(confirmPending, toFollowEmpty, tipsState);
  const confirmShown = useRef(false);
  useEffect(() => {
    if (!confirmVisible || confirmShown.current) return;
    confirmShown.current = true;
    trackUmami('relations_auto_confirm_shown');
  }, [confirmVisible]);
  // La barre ne revient en bas qu'à la vraie fin : pas pendant que la suite se charge.
  const chrome = useScrollChrome(!selecting, !list.nextCursor || list.moreCode !== null);
  const selectable = useMemo(
    () => (activeTab === 'to_follow' ? selectableIdentityIds(toFollow.items, toFollow.linked, followJob.pendingIdentityIds) : []),
    [activeTab, toFollow.items, toFollow.linked, followJob.pendingIdentityIds],
  );

  /* ── Actions ─────────────────────────────────────────────────────────── */

  const follow = async (identityIds: string[], source: 'row' | 'profile' | 'selection') => {
    if (identityIds.length === 0) return;
    trackUmami('relations_follow_click', { contacts: identityIds.length, source });
    lastAttemptRef.current = identityIds;
    const result = await followJob.start(identityIds);
    if (result === 'started' || result === 'error') setSheetOpen(true);
    if (result === 'started' && source === 'selection') setSelection(null);
    // Rien à suivre (déjà suivi ailleurs, introuvable) : la liste relue le dit ligne par ligne.
    if (result === 'nothing') void toFollow.reload();
  };

  const retry = () => {
    trackUmami('relations_follow_retry_click');
    const identityIds = followJob.launchError ? lastAttemptRef.current : (followJob.lastIdentityIds ?? []);
    if (identityIds.length > 0) {
      void follow(identityIds, 'row');
      return;
    }
    // Demande inconnue (job repris après un rechargement sans trace) : chaque ligne a son « Réessayer ».
    setSheetOpen(false);
    setChosenTab('to_follow');
    void toFollow.reload();
  };

  const connectNetwork = (network: 'bluesky' | 'mastodon') => {
    trackUmami('relations_connect_network_click', { network });
    markAppReturn('relations');
    router.push(V3_NETWORK_PATH);
  };

  const reconnectNetwork = async (provider: ReauthProvider) => {
    trackUmami('relations_reconnect_click', { network: provider });
    markAppReturn('relations');
    const target = reconnect[provider];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    // Handle ou instance inconnus ou refusés : le choix du réseau, avec le même retour.
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const [profile, setProfile] = useState<MyNetworkItem | null>(null);
  // « Injoignable depuis … » expliqué (UnreachableSheet) ; null = fermée.
  const [unreachable, setUnreachable] = useState<Omit<UnreachableSheetContentProps, 'onClose'> | null>(null);
  // Dernier post du contact ouvert (F8) : seulement s'il a une identité ; sans réponse, pas de bloc.
  const profileLastPost = useAuthorLastPost(profile?.id.startsWith('i:') ? profile.id.slice(2) : null);
  const openProfile = (item: MyNetworkItem) => {
    trackUmami('relations_profile_open');
    rememberProfileOpen('relations', 'relations', item.id, item);
    setProfile(item);
  };
  // Desktop (09/11) : la flèche d'une fiche ouverte depuis l'étiquette de cette carte la rouvre.
  useProfileReturn<MyNetworkItem>('relations', 'relations', (item) => setProfile(item));
  // Desktop, DK5 : une ligne de la modale de la carte ouvre la même carte de profil que les lignes.
  const openProfileRef = useRef(openProfile);
  openProfileRef.current = openProfile;
  const { setProfileOpener } = relationsMap;
  useEffect(() => {
    setProfileOpener((item) => openProfileRef.current(item));
    return () => setProfileOpener(null);
  }, [setProfileOpener]);

  const followStateOf = (item: MyNetworkItem): ContactRowFollowState => {
    const state = rowFollowState(item, toFollow.linked);
    const identityId = item.follow?.identityId;
    return identityId && followJob.pendingIdentityIds.has(identityId) && (state === 'available' || state === 'failed_retry') ? 'pending' : state;
  };
  const profileFollowable = profile !== null && activeTab === 'to_follow' && ['available', 'failed_retry'].includes(followStateOf(profile));

  // « Ne plus suivre » (U3) sur la carte d'un contact suivi, quel que soit l'onglet. La marque posée à
  // la demande change déjà Suivi, À suivre et les compteurs : tout se relit à la fin, comme après un suivi.
  const unfollow = useProfileUnfollow({
    linked: toFollow.linked,
    source: 'relations',
    onEnded: () => {
      void toFollow.reload();
      if (activeTab !== 'to_follow') void other.reload();
      loadRelationsCounts();
    },
    onReconnect: (network) => void reconnectNetwork(network),
  });

  /* ── Mesure (Umami) ──────────────────────────────────────────────────── */

  // L'onglet regardé, joint à tout événement émis sur l'écran (cartes, sheets…).
  useEffect(() => {
    setUmamiScreenData({ viewing: activeTab, viewing_networks: networksParam(shownNetworks) ?? undefined });
  }, [activeTab, shownNetworks]);
  // Une liste filtrée par plateforme qui reste vide (18/12).
  const networksEmpty = shownNetworks !== null && list.status === 'ready' && !list.loadingMore && list.items.length === 0;
  useEffect(() => {
    if (networksEmpty) trackUmami('relations_filter_networks_empty', { tab: activeTab });
  }, [networksEmpty, activeTab]);
  // Le temps par onglet, et jusqu'où on défile dans sa liste (la suite chargée en fait partie).
  const listRef = useRef<HTMLUListElement>(null);
  useTabTime({ tabKey: activeTab, event: `relations_${activeTab}_time` });
  useListDepth({
    listRef,
    listKey:
      list.status === 'ready' && list.items.length > 0
        ? `${activeTab}:${communityFilter ?? 'all'}:${subFilter ?? ''}:${networksParam(shownNetworks) ?? ''}`
        : null,
    items: list.items.length,
    event: `relations_${activeTab}_depth`,
    data: activeTab === 'followers' && communityFilter !== null ? { community: communityFilter } : undefined,
  });
  // Une liste illisible, ou sa suite : une fois par erreur affichée.
  const listError = list.status === 'error' ? list.code : null;
  useEffect(() => {
    if (listError) trackUmami('relations_load_error', { code: listError });
  }, [listError]);
  const moreError = list.moreCode ?? null;
  useEffect(() => {
    if (!moreError) return;
    trackUmami('relations_load_more_error', { code: moreError });
    // Affichée sans ErrorReference (un texte et « Réessayer ») : comptée ici.
    trackErrorShown(moreError);
  }, [moreError]);

  const openJobSheet = (from: 'title' | 'banner') => {
    trackUmami('relations_job_open', { from });
    setSheetOpen(true);
  };
  // « Fermer », ou la sheet fermée sans « Continuer ».
  const closeJobSheet = () => {
    trackUmami('relations_job_close', followJob.job && !followJob.launchError ? { state: followJob.job.state } : undefined);
    setSheetOpen(false);
    followJob.clearLaunchError();
  };

  /* ── Rendu ───────────────────────────────────────────────────────────── */

  const emptyTab = activeTab === 'to_follow' ? null : activeTab;
  const loading = list.status === 'loading' || list.status === 'idle';
  const showSelectionToolbar = activeTab === 'to_follow' && list.status === 'ready' && list.items.length > 0;

  return (
    <div className="flex flex-1 flex-col">
      <RelationsSubHeader
        accounts={stats.accounts}
        newLast24h={stats.newLast24h}
        autoReconnect={autoReconnect}
        settingsHref={settingsSectionLink('data')}
        onSettingsClick={() => trackUmami('relations_settings_click')}
        className="mt-6"
      />
      <StickyScreenHeader retracted={chrome.retracted} onFocus={chrome.reveal}>
        <RelationsTitle
          counts={relationsCounts}
          jobRunning={followJob.active}
          onOpenJob={() => openJobSheet('title')}
          action={<NetworkFilterButton selection={shownNetworks} onOpen={openNetworks} />}
        />
        <RelationTabs
          // Le tutoriel (10/12) : l'astuce « Vos contacts, retrouvés » montre « À suivre », pas quand la liste est vide.
          // En reconnexion automatique, son texte dit que GPS.social les suit (17/12).
          tabs={tabs.map((id) =>
            id === 'to_follow' && toFollowEmpty === false ? { id, tip: 'relations_to_follow', tipVariant: autoReconnect ? 'auto' : undefined } : { id },
          )}
          active={activeTab}
          onChange={(tab) => {
            changeTab(tab);
            chrome.reveal();
          }}
          panelId={panelId}
          className="mt-3"
        />
        {showSelectionToolbar ? (
          <SelectionToolbar
            selecting={selecting}
            onStart={() => {
              trackUmami('relations_selection_start');
              setSelection([]);
            }}
            onSelectAll={() => {
              trackUmami('relations_selection_all');
              setSelection((current) => selectAllLoaded(current ?? [], selectable));
            }}
            onCancel={() => {
              trackUmami('relations_selection_cancel');
              setSelection(null);
            }}
            className="pt-7"
          />
        ) : null}
      </StickyScreenHeader>

      <div id={panelId} role="tabpanel" aria-labelledby={relationTabId(activeTab)} className="flex flex-1 flex-col pt-1">
        {/* Filtré, le bloc reste même quand la liste est vide : c'est de là qu'on enlève le filtre ; il
            reste aussi pendant le chargement d'une liste (filtre posé ou retiré) : rien ne saute. */}
        {activeTab === 'followers' && (list.items.length > 0 || communityFilter !== null || loading) && communities && communities.length > 0 ? (
          <FollowersCommunities
            stats={communities}
            selected={communityFilter}
            selectedLabel={subFilter ? filterName : null}
            highlighted={modalCommunity}
            onSelect={selectCommunity}
            onClear={clearCommunityFilter}
            onExpandedChange={(open) => trackUmami('relations_followers_communities_toggle', { open })}
            className="pb-4"
          />
        ) : null}

        {reauth.map((provider) => (
          <ReauthBanner key={provider} network={provider} onReconnect={() => void reconnectNetwork(provider)} className="mb-3" />
        ))}
        {/* En reconnexion automatique (17/12) : la ligne qui dit que GPS.social suit ces personnes ; un suivi
            en cours, le bandeau juste dessous le montre. */}
        {activeTab === 'to_follow' && followsAutomatically && !selecting ? <AutoFollowNote running={followJob.active} className="mb-3" /> : null}
        {/* La question « on continue ? » (18/12), à la place de cette ligne, tant qu'elle attend. */}
        {confirmVisible ? (
          <AutoFollowConfirm busy={confirmBusy} onYes={() => void answerConfirm('yes')} onNo={() => void answerConfirm('no')} className="mb-3" />
        ) : null}
        {followJob.active && followJob.job && !sheetOpen ? (
          <FollowJobBanner job={followJob.job} onOpen={() => openJobSheet('banner')} className="mb-3" />
        ) : null}

        {activeTab === 'to_follow' && !selecting && archivesOffered.length > 0 ? (
          <ArchiveImportBanner
            networks={archivesOffered}
            onImport={() => {
              trackUmami('relations_archive_banner_click');
              router.push(archivePagePath(archivesOffered.length === 1 ? archivesOffered[0] : null, 'relations'));
            }}
            onClose={() => {
              trackUmami('relations_archive_banner_close');
              dismissArchiveBanner();
              setArchiveBannerDismissed(true);
            }}
            className="mb-3"
          />
        ) : null}
        {activeTab === 'to_follow' && !selecting
          ? list.unlinked.map((block) => (
              <ConnectNetworkBlock key={block.network} block={block} onConnect={() => connectNetwork(block.network)} className="mx-1.5 mb-4" />
            ))
          : null}

        {loading ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              {t('loading')}
            </p>
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <ContactRowSkeleton key={index} index={index} />
            ))}
          </div>
        ) : list.status === 'error' && list.code ? (
          <div className="flex flex-col items-center gap-4 px-6 py-8">
            <SettingsErrorMessage code={list.code} />
            <PrimaryButton
              fullWidth
              onClick={() => {
                trackUmami('relations_load_retry');
                void list.reload();
              }}
            >
              {t('retry')}
            </PrimaryButton>
          </div>
        ) : list.items.length === 0 ? (
          shownNetworkNames !== null ? (
            <RelationsEmptyState tab={activeTab} networks={{ names: shownNetworkNames, onClear: clearNetworks }} />
          ) : emptyTab ? (
            <RelationsEmptyState
              tab={emptyTab}
              community={emptyTab === 'followers' && filterName ? { name: filterName, onClear: clearCommunityFilter } : undefined}
            />
          ) : null
        ) : (
          <>
          {activeTab === 'following' && recentFollows.count > 0 ? (
            <section aria-labelledby={`${recentListId}-title`}>
              <RelationsSectionTitle tone="new">
                <span id={`${recentListId}-title`}>{tSections('recentFollows', { count: recentFollows.count })}</span>
              </RelationsSectionTitle>
              <ul id={recentListId}>
                {recentFollows.items.map((item) => (
                  <li key={item.id}>
                    <ContactRow mode="added" item={item} onOpen={() => openProfile(item)} />
                  </li>
                ))}
              </ul>
              {recentFollows.remaining > 0 ? (
                <RelationsShowMore
                  controls={recentListId}
                  loading={recentFollows.loading}
                  onClick={() => {
                    trackUmami('relations_recent_more_click');
                    void recentFollows.loadMore();
                  }}
                >
                  {tSections('showMore', { count: recentFollows.remaining })}
                </RelationsShowMore>
              ) : null}
              {recentFollows.code ? (
                <p className="px-6 pb-2 text-center font-body text-caption text-on-bg-muted">{t('loadMoreError')}</p>
              ) : null}
              <RelationsSectionTitle>{tSections('allFollows')}</RelationsSectionTitle>
            </section>
          ) : null}
          <ul ref={listRef}>
            {list.items.map((item, index) => {
              const identityId = item.follow?.identityId ?? null;
              if (activeTab !== 'to_follow') {
                return (
                  <li key={item.id} data-index={index}>
                    <ContactRow mode="added" item={item} onOpen={() => openProfile(item)} />
                  </li>
                );
              }
              const heading = toFollowHeadingAt(index, toFollowNewCount);
              const headingRow =
                heading === 'new' ? (
                  <RelationsSectionTitle tone="new">{tSections('newSinceVisit', { count: toFollowNewCount })}</RelationsSectionTitle>
                ) : heading === 'already' ? (
                  <RelationsSectionTitle>{tSections('alreadyListed')}</RelationsSectionTitle>
                ) : null;
              if (selecting && selection) {
                return (
                  <li key={item.id} data-index={index}>
                    {headingRow}
                    <ContactRow
                      mode="select"
                      item={item}
                      selected={identityId !== null && selection.includes(identityId)}
                      selectable={identityId !== null && selectable.includes(identityId)}
                      onToggle={() => identityId && setSelection((current) => toggleIdentityId(current ?? [], identityId))}
                    />
                  </li>
                );
              }
              return (
                <li key={item.id} data-index={index}>
                  {headingRow}
                  <ContactRow
                    mode="add"
                    item={item}
                    followState={followStateOf(item)}
                    instance={mastodonInstance}
                    onExplain={() => {
                      const kind = followStateOf(item) === 'instance_down' ? 'instance_down' : 'unreachable';
                      trackUmami('relations_unreachable_open', { kind });
                      setUnreachable({
                        kind,
                        name: contactDisplayName(item, t('row.unnamed')),
                        instance: mastodonInstance,
                        targetInstance: targetInstanceWithStatus(item, kind),
                      });
                    }}
                    onFollow={() => identityId && void follow([identityId], 'row')}
                    onOpen={() => openProfile(item)}
                  />
                </li>
              );
            })}
          </ul>
          </>
        )}

        {list.status === 'ready' && list.nextCursor && !list.moreCode ? <LoadMoreSentinel onVisible={() => void list.loadMore()} /> : null}
        {list.loadingMore ? <ContactRowSkeleton /> : null}
        {list.moreCode ? (
          <p className="flex flex-wrap items-center justify-center gap-2 px-6 py-4 font-body text-caption text-on-bg-muted">
            {t('loadMoreError')}
            <TextLink
              onClick={() => {
                trackUmami('relations_load_more_retry');
                void list.loadMore();
              }}
            >
              {t('retry')}
            </TextLink>
          </p>
        ) : null}

        {selecting && selection ? (
          <FollowSelectionBar count={selection.length} loading={followJob.starting} onFollow={() => void follow(selection, 'selection')} className="mt-auto" />
        ) : null}
      </div>

      <FollowJobSheet
        open={sheetOpen}
        onOpenChange={(open) => {
          if (open) setSheetOpen(true);
          else closeJobSheet();
        }}
        job={followJob.launchError ? null : followJob.job}
        launchError={followJob.launchError}
        retrying={followJob.starting}
        onContinue={() => {
          trackUmami('relations_job_continue');
          setSheetOpen(false);
          setChosenTab('following');
        }}
        onClose={closeJobSheet}
        onRetry={retry}
        onReconnect={(network) => void reconnectNetwork(network)}
        mastodonInstance={mastodonInstance}
      />
      <UnreachableSheet target={unreachable} onOpenChange={(open) => !open && setUnreachable(null)} />
      {activeTab === 'to_follow' ? (
        <NetworkFilterSheet
          open={networksOpen}
          onOpenChange={setNetworksOpen}
          networks={TO_FOLLOW_FILTER_NETWORKS}
          selection={toFollowNetworks}
          onToggle={toggleRelationsNetwork}
          intro={t('networksIntro')}
          note={t('networksToFollowNote')}
        />
      ) : (
        <NetworkFilterSheet
          open={networksOpen}
          onOpenChange={setNetworksOpen}
          networks={RELATIONS_FILTER_NETWORKS}
          selection={networks}
          onToggle={toggleRelationsNetwork}
          intro={t('networksIntro')}
        />
      )}
      <ProfileSheet
        item={profile}
        source="relations"
        lastPost={profileLastPost}
        onOpenChange={(open) => {
          if (!open) setProfile(null);
        }}
        unfollow={
          profile
            ? unfollow.action(
                profile,
                identityIdFromKey(profile.id) ?? profile.follow?.identityId ?? null,
                () => setProfile(null),
                activeTab === 'to_follow' && ['available', 'failed_retry', 'pending'].includes(followStateOf(profile)),
              )
            : null
        }
        onFollow={
          profileFollowable && profile?.follow
            ? () => {
                const identityId = profile.follow!.identityId;
                setProfile(null);
                void follow([identityId], 'profile');
              }
            : undefined
        }
      />
      <UnfollowSheets sheets={unfollow.sheets} />
      <SettingsErrorModal failure={confirmFailure} onClose={() => setConfirmFailure(null)} />
    </div>
  );
}
