'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { noteCommunitySheetOrigin, type CommunitySheetOrigin } from '@/components/v3/community/CommunitySheet';
import { useRouter } from '@/i18n/navigation';
import type { GraphMapName } from '@/lib/types/graphMap';
import { sameFeedMapLink, type FeedMapLink } from '@/lib/v3/feedAuthorPositions';
import { HoveredSubProvider } from '@/components/v3/HoveredSub';
import { homeProfileBack, homeSelectionHref, homeSelectionKey, homeSelectionPushes, isDesktopHomePath, panelOpensOn, panelStartsCollapsed, type HomeFeedView, type HomeProfileBack, type HomeSelection } from '@/lib/v3/desktop';
import { armProfileReturn, FICHE_NOTE_FRESH_MS, profileFicheBack, pushFiche, takeProfileNote, type FicheBack, type FicheTrailEntry } from '@/lib/v3/ficheBack';
import { saveSelection } from '@/lib/v3/relations';
import { V3_APP_NETWORK_PATH, V3_APP_SEARCH_PATH } from '@/lib/v3/routes';
import { trackUmami, type ProfileSource } from '@/lib/v3/umami';

export type { HomeFeedView, HomeProfileBack };

/**
 * L'état de l'accueil desktop, partagé par le panneau (`HomePanel`) et la carte (`CommunityMap`).
 *
 * **Le panneau déplié ou replié** (chevron, 05/11) : replié, la carte retrouve toute la
 * largeur — ses contrôles reviennent au bord droit et le centre visé est celui du canevas. **À
 * l'arrivée sur l'accueil, il est replié : la carte seule** (09/11 ; `panelStartsCollapsed`) ;
 * l'entrée Feed de la barre le déplie, Accueil le replie. Arriver sur Relations, la Recherche ou
 * `/app/feed` le déplie (`panelOpensOn`). Choix de la session, 09/11 : **une communauté choisie
 * panneau replié le déplie** (sa fiche), **et la retirer le replie de nouveau** si c'est elle qui
 * l'avait déplié ; le « @ » et une carte de profil le déplient aussi. Retenu pour la visite, en
 * mémoire seulement (un rechargement repart de l'arrivée) ; le rendu serveur calcule le même état
 * d'arrivée, d'après l'adresse.
 *
 * **La communauté choisie** (DK2, `?community=` et `&sub=`, l'état de l'adresse) : la bulle allumée
 * sur la carte, la fiche teintée et le feed de la communauté dans le panneau. `select` change l'état
 * tout de suite (la carte et le panneau répondent au clic) puis l'adresse (`router.replace` sur l'accueil,
 * `router.push` depuis une autre page du panneau : `homeSelectionPushes`, 04/12) ; une
 * adresse qui change d'ailleurs (un lien, le bouton Retour, l'étiquette d'une carte de profil) est
 * reprise ici. Une réponse du serveur en retard sur un clic plus récent est ignorée. Sur mobile,
 * personne n'appelle `select` : l'état suit l'adresse, la fiche reste celle de la page.
 *
 * **L'emplacement du « @ »** (DK2) : la carte y pose sa liste par un portail (`slot`) et dit quand
 * elle couvre le feed (`setCovered`) : le feed reste monté, caché et inerte.
 *
 * **La carte de profil** (DK3, esquisse D6 `139:8496`) : sur desktop, toute carte de profil de
 * l'accueil (auteur d'un post, compte influent de la fiche, ligne du « @ », nom ou balise de la
 * carte) s'ouvre dans le panneau, par-dessus ce qui y était (`profileSlot`, un portail) ; le feed et
 * la liste du « @ » restent montés dessous (même endroit du défilement au retour). Une seule à la
 * fois : en ouvrir une ferme la précédente (`claimProfile`). Sa balise sur la carte : `profileMark`,
 * posée par la carte de profil quand la route de la position a répondu oui. Choisir ou retirer une
 * communauté, ou ouvrir le « @ », ferme la carte de profil.
 */
let rememberedCollapsed: boolean | null = null;

/** L'état de l'adresse (la communauté, son feed ouvert) : ce que le dernier clic attend du serveur. */
function addressKeyOf(selection: HomeSelection, feed: boolean): string {
  return `${homeSelectionKey(selection)}${feed && selection !== null ? '|feed' : ''}`;
}

/**
 * `source` : d'où la carte s'ouvre (la carte glisse sur le compte, sauf depuis la carte elle-même) ;
 * `name` : le nom affiché, lu au moment voulu (la flèche « ← <nom> » d'une fiche ouverte par une bulle, 04/12).
 */
type HomeProfile = { id: string; close: () => void; back: HomeProfileBack; source: ProfileSource | null; name: () => string };

type HomePanelState = {
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  selection: HomeSelection;
  /**
   * Choisir (ou retirer, null) la communauté de l'accueil ; `origin` : d'où s'ouvre la fiche (Umami) ;
   * `back` : d'où vient la fiche, pour sa flèche (une autre fiche) — sans, elle n'en a pas.
   */
  select: (next: HomeSelection, origin?: CommunitySheetOrigin, back?: FicheBack) => void;
  /** D'où vient la fiche affichée (sa flèche « ← ») ; null : nulle part, le ✕ seul. */
  ficheBack: FicheBack | null;
  /** La flèche « ← » de la fiche : la vue d'avant (une fiche, une carte de profil rouverte, une page). */
  goBackFromFiche: () => void;
  /**
   * Montrer de nouveau la communauté déjà choisie sur la carte (son étiquette touchée sur une carte de
   * profil alors que sa fiche est déjà là) : la carte la montre à son échelle (`showToken` change).
   */
  showSelection: () => void;
  showToken: number;
  /**
   * Le feed de la communauté choisie est ouvert (09/11, sur une remarque du design : le feed détaché
   * de la fiche) : faux, la fiche seule (« Voir le feed de <nom> → ») ; vrai, son feed, une barre en haut
   * (« ← » vers la fiche, ✕). Toute communauté choisie s'ouvre sur sa fiche, sauf par `&feed=1`.
   */
  feedOpen: boolean;
  /**
   * Ouvrir ou fermer le feed de la communauté choisie (« Voir le feed de <nom> → », « ← <fiche> ») :
   * l'adresse suit, `&feed=1` posé ou retiré par `replace` (04/12, P3 de la navigation).
   */
  showCommunityFeed: (open: boolean) => void;
  slot: HTMLElement | null;
  setSlot: (element: HTMLElement | null) => void;
  covered: boolean;
  setCovered: (covered: boolean) => void;
  /** L'emplacement de la carte de profil (desktop) ; null hors de l'accueil desktop : la sheet du bas. */
  profileSlot: HTMLElement | null;
  setProfileSlot: (element: HTMLElement | null) => void;
  /** La carte de profil ouverte dans le panneau : son propriétaire et son retour. */
  profile: HomeProfile | null;
  /** Prendre le panneau (ferme la carte précédente) ; `back` : d'où elle s'ouvre (« La fiche »), sinon ce que lit le panneau. */
  claimProfile: (id: string, close: () => void, from?: 'fiche', source?: ProfileSource, name?: () => string) => void;
  releaseProfile: (id: string) => void;
  /** La balise de la carte de profil ouverte (coordonnées du graphe) ; null : aucune. */
  profileMark: GraphMapName | null;
  setProfileMark: (mark: GraphMapName | null) => void;
  setFeedView: (view: HomeFeedView) => void;
  /**
   * La vue Liste desktop en mosaïque est à l'écran (DK10) : la fiche de la communauté choisie y est
   * au centre (L3), le panneau ne montre que son feed et laisse Échap à la mosaïque.
   */
  listShown: boolean;
  setListShown: (shown: boolean) => void;
  /**
   * Une entrée de la barre latérale touchée (13/11 ; changer d'onglet remet la vue à zéro) :
   * plus de communauté choisie, de fiche, de carte de profil ; `resetToken` change, et la carte (le
   * « @ », la modale de Relations, la vue Liste, la caméra à la vue d'ensemble) et le feed du panneau
   * (remonté : Mes abonnements, en haut) repartent de zéro.
   */
  resetView: () => void;
  resetToken: number;
};

const HomePanelContext = createContext<HomePanelState>({
  collapsed: false,
  setCollapsed: () => undefined,
  selection: null,
  select: () => undefined,
  ficheBack: null,
  goBackFromFiche: () => undefined,
  showSelection: () => undefined,
  showToken: 0,
  feedOpen: false,
  showCommunityFeed: () => undefined,
  slot: null,
  setSlot: () => undefined,
  covered: false,
  setCovered: () => undefined,
  profileSlot: null,
  setProfileSlot: () => undefined,
  profile: null,
  claimProfile: () => undefined,
  releaseProfile: () => undefined,
  profileMark: null,
  setProfileMark: () => undefined,
  setFeedView: () => undefined,
  listShown: false,
  setListShown: () => undefined,
  resetView: () => undefined,
  resetToken: 0,
});

export function HomePanelProvider({
  children,
  basePath = null,
  selection: fromAddress = null,
  onRelations = false,
  onSearch = false,
  feedFromAddress = false,
  feedPanel = false,
  fromOnboarding = false,
  pathname = null,
}: {
  children: ReactNode;
  /** La page (sans la langue) : l'état du panneau à l'arrivée et en changeant de page ; null (vitrines) : déplié. */
  pathname?: string | null;
  /** La page de la carte (`/app` ou `/app/communaute`) ; null (vitrines) : `select` ne touche pas l'adresse. */
  basePath?: string | null;
  /** La communauté de l'adresse, validée par la page (catalogue de la version, sous-communautés). */
  selection?: HomeSelection;
  /** DK5 : la page est Relations — une carte de profil du panneau y revient par « ← Mes relations ». */
  onRelations?: boolean;
  /** DK7 : la page est la Recherche — une carte de profil du panneau y revient par « ← La recherche ». */
  onSearch?: boolean;
  /** L'adresse porte `&feed=1` : la communauté choisie arrive sur son feed. */
  feedFromAddress?: boolean;
  /** L'adresse de l'accueil porte `feed=1` (l'entrée Feed de la barre, 13/11) : le panneau déplié. */
  feedPanel?: boolean;
  /**
   * L'arrivée de fin d'onboarding (`?from=onboarding`, 11/12) : le panneau déplié. Replié, il est décalé par
   * un `transform`, qui enfermait l'overlay de position (posé dans `<main>`, en `position: fixed`) dans le
   * panneau, sur le côté et inerte : « Découvrir ma position » ne se touchait pas, et tout ce qui attend
   * l'overlay (bandeaux du haut, astuces) attendait.
   */
  fromOnboarding?: boolean;
}) {
  const router = useRouter();
  // Lu au premier rendu seulement, sans rien écrire (le module est partagé par les requêtes du serveur).
  const [collapsed, setState] = useState(() =>
    fromOnboarding ? false : rememberedCollapsed ?? (pathname ? panelStartsCollapsed(pathname, fromAddress) && !feedPanel : false),
  );
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  // Le panneau déplié par une communauté choisie : la retirer le replie de nouveau.
  const collapseOnCloseRef = useRef(false);
  const applyCollapsed = useCallback((next: boolean) => {
    rememberedCollapsed = next;
    collapsedRef.current = next;
    setState(next);
  }, []);
  /** Le geste de la personne (chevron, barre latérale) : il l'emporte sur ce que la fiche avait ouvert. */
  const setCollapsed = useCallback(
    (next: boolean) => {
      collapseOnCloseRef.current = false;
      applyCollapsed(next);
    },
    [applyCollapsed],
  );
  /** Une communauté choisie ou retirée : le panneau suit (déplié pour sa fiche, replié de nouveau après). */
  // La page affichée, lue au moment où la sélection change (pas d'un rendu en retard).
  const livePathRef = useRef(pathname);
  livePathRef.current = pathname;
  const followSelection = useCallback(
    (next: HomeSelection) => {
      if (next !== null && collapsedRef.current) {
        collapseOnCloseRef.current = true;
        applyCollapsed(false);
      } else if (next === null && collapseOnCloseRef.current) {
        collapseOnCloseRef.current = false;
        // 17/11 (« Soutenir » et l'avis ne s'ouvraient que depuis Communauté) : la communauté
        // retirée parce qu'on part vers une autre page du panneau (Soutenir, Mon avis, Relations, la
        // Recherche) ne replie pas le panneau sous elle.
        if (!(livePathRef.current && panelOpensOn(livePathRef.current))) applyCollapsed(true);
      }
    },
    [applyCollapsed],
  );
  // Arriver sur Relations, la Recherche ou `/app/feed` déplie le panneau ; l'accueil avec `feed=1` aussi.
  useEffect(() => {
    if (pathname && (panelOpensOn(pathname) || feedPanel) && collapsedRef.current) setCollapsed(false);
  }, [pathname, feedPanel, setCollapsed]);

  const [selection, setSelection] = useState<HomeSelection>(fromAddress);
  const [feedOpen, setFeedOpen] = useState(fromAddress !== null && feedFromAddress);
  const feedFromAddressRef = useRef(feedFromAddress);
  feedFromAddressRef.current = feedFromAddress;
  // La flèche des fiches (09/11) : la piste des fiches ouvertes, la dernière en haut. Une page du
  // panneau quittée pour l'accueil (la carte d'une communauté de la recherche) est notée : la fiche qui
  // arrive aussitôt par l'adresse y revient.
  const trailRef = useRef<FicheTrailEntry[]>([]);
  const [trail, setTrailState] = useState<FicheTrailEntry[]>([]);
  const setTrail = useCallback((next: FicheTrailEntry[]) => {
    trailRef.current = next;
    setTrailState(next);
  }, []);
  const pathnameRef = useRef(pathname);
  const pageNoteRef = useRef<{ page: 'search' | 'relations'; at: number } | null>(null);
  useEffect(() => {
    const previous = pathnameRef.current;
    pathnameRef.current = pathname;
    if (!pathname || previous === pathname || !isDesktopHomePath(pathname)) return;
    const page = previous === V3_APP_SEARCH_PATH ? 'search' : previous === V3_APP_NETWORK_PATH ? 'relations' : null;
    pageNoteRef.current = page ? { page, at: Date.now() } : null;
  }, [pathname]);
  const takePageNote = useCallback((): FicheBack | null => {
    const note = pageNoteRef.current;
    pageNoteRef.current = null;
    return note && Date.now() - note.at < FICHE_NOTE_FRESH_MS ? { kind: 'page', page: note.page } : null;
  }, []);

  // L'adresse demandée par le dernier clic, tant que le serveur ne l'a pas rendue.
  const pendingRef = useRef<string | null>(null);
  const addressKey = addressKeyOf(fromAddress, feedFromAddress);
  const addressKeyRef = useRef(addressKey);
  addressKeyRef.current = addressKey;
  const addressRef = useRef(fromAddress);
  addressRef.current = fromAddress;
  useEffect(() => {
    if (pendingRef.current !== null) {
      // La page rend enfin le dernier clic : l'état y est déjà. Une réponse plus ancienne : ignorée.
      if (pendingRef.current === addressKey) pendingRef.current = null;
      return;
    }
    const next = addressRef.current;
    setSelection(next);
    setFeedOpen(next !== null && feedFromAddressRef.current);
    followSelection(next);
    // Une fiche arrivée par l'adresse : depuis l'étiquette d'une carte de profil (notée juste avant), ou
    // depuis une page du panneau ; sinon (un lien, l'arrivée) sans flèche.
    if (next === null) setTrail([]);
    // La même communauté, son feed ouvert ou fermé par le Retour (`&feed=1`, 04/12) : la piste reste.
    else if (homeSelectionKey(next) === homeSelectionKey(selectionRef.current) && trailRef.current.length > 0) return;
    else setTrail(pushFiche(trailRef.current, homeSelectionKey(next), takeProfileNote() ?? takePageNote(), pathnameRef.current));
  }, [addressKey, followSelection, setTrail, takePageNote]);

  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const onRelationsRef = useRef(onRelations);
  onRelationsRef.current = onRelations;
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  // La carte de profil du panneau (DK3) : une seule à la fois.
  const [profile, setProfile] = useState<HomeProfile | null>(null);
  const profileRef = useRef<HomeProfile | null>(null);
  const [profileMark, setProfileMark] = useState<GraphMapName | null>(null);
  const feedViewRef = useRef<HomeFeedView>('personal');
  const setFeedView = useCallback((view: HomeFeedView) => {
    feedViewRef.current = view;
  }, []);
  const coveredRef = useRef(false);
  const closeProfile = useCallback(() => {
    const current = profileRef.current;
    if (!current) return;
    profileRef.current = null;
    setProfile(null);
    setProfileMark(null);
    current.close();
  }, []);
  const claimProfile = useCallback((id: string, close: () => void, from?: 'fiche', source?: ProfileSource, name?: () => string) => {
    const current = profileRef.current;
    if (current?.id === id) {
      current.close = close;
      if (name) current.name = name;
      return;
    }
    const back = homeProfileBack({
      listOpen: coveredRef.current,
      fromFiche: from === 'fiche',
      selection: selectionRef.current,
      feedView: feedViewRef.current,
      onRelations: onRelationsRef.current,
      onSearch: onSearchRef.current,
    });
    const next = { id, close, back, source: source ?? null, name: name ?? (() => '') };
    profileRef.current = next;
    // Le panneau replié se déplie (comme pour le « @ »).
    applyCollapsed(false);
    setProfile(next);
    setProfileMark(null);
    // La précédente se ferme (sa sheet, son état) ; la nouvelle a déjà le panneau.
    current?.close();
  }, [applyCollapsed]);
  const releaseProfile = useCallback((id: string) => {
    if (profileRef.current?.id !== id) return;
    profileRef.current = null;
    setProfile(null);
    setProfileMark(null);
  }, []);

  /** Choisir et poser la piste qui va avec (`select`, la flèche). */
  const applySelect = useCallback(
    (next: HomeSelection, origin: CommunitySheetOrigin | undefined, nextTrail: FicheTrailEntry[], feed = false) => {
      // La même communauté : la fiche ne se rouvre pas (pas d'origine laissée pour la suivante).
      if (homeSelectionKey(next) === homeSelectionKey(selectionRef.current)) return;
      setTrail(nextTrail);
      // Une communauté choisie s'ouvre sur sa fiche (le feed détaché, 09/11) ; sur son feed seulement
      // quand la flèche ramène à une carte de profil ouverte depuis ce feed (04/12).
      const feedShown = feed && next !== null;
      setFeedOpen(feedShown);
      if (next !== null && origin) noteCommunitySheetOrigin(origin);
      // Une communauté choisie (ou retirée) ferme la carte de profil : sa fiche, ou le feed, prend le
      // panneau (le retour de la carte nommait ce qui n'y est plus).
      closeProfile();
      setSelection(next);
      // Quittée depuis son feed, par une pastille (Mes abonnements, Global, « Continuer avec… ») : on veut lire
      // ce feed-là — le panneau reste déplié (04/12 : il se repliait, la carte seule, si la fiche l'avait déplié).
      if (next === null && origin === 'feed') collapseOnCloseRef.current = false;
      followSelection(next);
      if (basePath === null) return;
      const key = addressKeyOf(next, feedShown);
      // Déjà l'adresse de la page : rien à attendre du serveur.
      pendingRef.current = key === addressKeyRef.current ? null : key;
      // Depuis la Recherche (ou une autre page du panneau), l'adresse est poussée : la flèche « ← La
      // recherche » et le Retour y reviennent (04/12, P1). Sur l'accueil, elle est remplacée.
      const href = homeSelectionHref(basePath, next, feedShown);
      if (homeSelectionPushes(pathnameRef.current)) router.push(href, { scroll: false });
      else router.replace(href, { scroll: false });
    },
    [basePath, router, closeProfile, followSelection, setTrail],
  );
  const feedOpenRef = useRef(feedOpen);
  feedOpenRef.current = feedOpen;
  const select = useCallback(
    (next: HomeSelection, origin?: CommunitySheetOrigin, back?: FicheBack) => {
      // Une bulle cliquée pendant qu'une carte de profil est ouverte dans le panneau (Fanny, 04/12, « B ») :
      // la fiche revient à cette carte (« ← <nom> »), comme par son étiquette de communauté.
      const open = origin === 'map' && next !== null ? profileRef.current : null;
      const name = open?.name() ?? '';
      const fromProfile = open?.source && name ? profileFicheBack(open.source, name, pathnameRef.current ?? '', selectionRef.current, feedOpenRef.current) : null;
      applySelect(next, origin, next === null ? [] : pushFiche(trailRef.current, homeSelectionKey(next), fromProfile ?? back ?? null, pathnameRef.current));
    },
    [applySelect],
  );
  // « Voir le feed de <nom> → » et « ← <fiche> » (04/12, P3) : le feed de la communauté a son adresse.
  const showCommunityFeed = useCallback(
    (open: boolean) => {
      const current = selectionRef.current;
      setFeedOpen(open && current !== null);
      if (basePath === null || current === null || !pathnameRef.current || !isDesktopHomePath(pathnameRef.current)) return;
      const key = addressKeyOf(current, open);
      if (key === addressKeyRef.current) return;
      pendingRef.current = key;
      router.replace(homeSelectionHref(basePath, current, open), { scroll: false });
    },
    [basePath, router],
  );
  const ficheBack = trail.length > 0 ? trail[trail.length - 1].back : null;
  const [showToken, setShowToken] = useState(0);
  const showSelection = useCallback(() => setShowToken((token) => token + 1), []);
  const goBackFromFiche = useCallback(() => {
    const current = trailRef.current;
    const back = current.length > 0 ? current[current.length - 1].back : null;
    if (!back) return;
    const rest = current.slice(0, -1);
    trackUmami(back.kind === 'page' ? `community_back_to_${back.page}_click` : `community_back_to_${back.kind}_click`);
    if (back.kind === 'fiche') {
      // Passer d'une fiche à l'autre n'est pas une ouverture (`community_sheet_open`).
      applySelect(back.selection, 'sheet', rest.length > 0 ? rest : [{ key: homeSelectionKey(back.selection), back: null }]);
      return;
    }
    if (back.kind === 'page' || back.path !== pathnameRef.current) {
      // Une autre page (la Recherche, Relations) : on y revient comme on l'a quittée (liste, défilement) ;
      // une carte de profil s'y rouvre (`useProfileReturn`).
      if (back.kind === 'profile') armProfileReturn(back);
      setTrail([]);
      router.back();
      return;
    }
    // La carte de profil de cette page (le feed, la carte, une autre fiche) : la vue d'avant, puis la carte
    // — une fois le panneau rendu (sinon la fiche qui part la rouvrirait chez elle, et l'emporterait).
    applySelect(back.selection, 'sheet', rest, back.feed === true);
    window.setTimeout(() => armProfileReturn(back), 0);
  }, [applySelect, router, setTrail]);

  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [profileSlot, setProfileSlot] = useState<HTMLElement | null>(null);
  const [covered, setCoveredState] = useState(false);
  const setCovered = useCallback(
    (next: boolean) => {
      // Le « @ » qui s'ouvre ferme la carte de profil (sa liste prend le panneau).
      if (next && !coveredRef.current) closeProfile();
      coveredRef.current = next;
      setCoveredState(next);
    },
    [closeProfile],
  );
  const [listShown, setListShown] = useState(false);
  // Une entrée de la barre latérale (13/11) : tout repart de zéro ; l'adresse, elle, change par le lien.
  const [resetToken, setResetToken] = useState(0);
  const resetView = useCallback(() => {
    closeProfile();
    pendingRef.current = null;
    collapseOnCloseRef.current = false;
    setTrail([]);
    setSelection(null);
    setFeedOpen(false);
    // La sélection de Relations (« Sélectionner manuellement »), gardée pour un rechargement : partie aussi.
    saveSelection(null);
    setResetToken((token) => token + 1);
  }, [closeProfile, setTrail]);
  const value = useMemo(
    () => ({
      collapsed,
      setCollapsed,
      selection,
      select,
      ficheBack,
      goBackFromFiche,
      showSelection,
      showToken,
      feedOpen,
      showCommunityFeed,
      slot,
      setSlot,
      covered,
      setCovered,
      profileSlot,
      setProfileSlot,
      profile,
      claimProfile,
      releaseProfile,
      profileMark,
      setProfileMark,
      setFeedView,
      listShown,
      setListShown,
      resetView,
      resetToken,
    }),
    [collapsed, setCollapsed, selection, select, ficheBack, goBackFromFiche, showSelection, showToken, feedOpen, showCommunityFeed, slot, covered, setCovered, profileSlot, profile, claimProfile, releaseProfile, profileMark, setFeedView, listShown, resetView, resetToken],
  );
  return (
    <HomePanelContext.Provider value={value}>
      <HomeFeedLinkProvider>
        <HoveredSubProvider>{children}</HoveredSubProvider>
      </HomeFeedLinkProvider>
    </HomePanelContext.Provider>
  );
}

/**
 * **Le lien feed → carte** (DK4, esquisse D3 v2 `134:9213`) : le feed du panneau dit à la carte
 * l'auteur du post lu et ceux des autres posts à l'écran (`FeedMapLink`). À part du reste de l'état :
 * il change au fil du défilement, et seule la carte le lit (le feed n'a que le setter, stable — il ne
 * se rend pas de nouveau quand le post lu change).
 */
const HomeFeedLinkContext = createContext<FeedMapLink | null>(null);
const HomeFeedLinkSetterContext = createContext<(link: FeedMapLink | null) => void>(() => undefined);

/** Aussi posé par `/discover` (22/12), qui n'a pas de `HomePanelProvider`. */
export function HomeFeedLinkProvider({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<FeedMapLink | null>(null);
  const publish = useCallback((next: FeedMapLink | null) => {
    setLink((previous) => (sameFeedMapLink(previous, next) ? previous : next));
  }, []);
  return (
    <HomeFeedLinkSetterContext.Provider value={publish}>
      <HomeFeedLinkContext.Provider value={link}>{children}</HomeFeedLinkContext.Provider>
    </HomeFeedLinkSetterContext.Provider>
  );
}

/** Ce que le feed du panneau allume sur la carte ; null : rien (mobile, panneau vide, sans positions). */
export function useHomeFeedLink(): FeedMapLink | null {
  return useContext(HomeFeedLinkContext);
}

/** Pour le feed du panneau : dire à la carte ce qui est lu (null : plus rien). */
export function usePublishHomeFeedLink(): (link: FeedMapLink | null) => void {
  return useContext(HomeFeedLinkSetterContext);
}

/** Hors de l'accueil (vitrines) : toujours déplié, rien de choisi. */
export function useHomePanel(): HomePanelState {
  return useContext(HomePanelContext);
}
