import {
  V3_APP_COMMUNITY_PATH,
  V3_APP_DONATE_PATH,
  V3_APP_HOWTO_PATH,
  V3_APP_SURVEY_PATH,
  V3_APP_POST_PATH,
  V3_APP_FEED_PATH,
  V3_APP_NETWORK_PATH,
  V3_APP_PATH,
  V3_APP_SEARCH_PATH,
  V3_COMMUNITY_FEED_PARAM,
  V3_COMMUNITY_PARAM,
  V3_SUB_COMMUNITY_PARAM,
} from './routes'

/**
 * La version desktop de l'app v3 (DK1, 05/11/2026 ; état : `docs/etat/ETAT_desktop.md`).
 *
 * **Le seuil : à partir de 1024px de large** (05/11) — la seule largeur du v3. En dessous,
 * l'app mobile, inchangée. La mise en page desktop se fait en CSS, par le variant `desktop:`
 * (`--breakpoint-desktop` de globals.css, la même valeur en rem : un test le vérifie) ; le
 * comportement qui en dépend lit la même requête par `matchMedia` (`useIsDesktop`), jamais par une
 * mesure de l'écran.
 */
export const DESKTOP_MIN_WIDTH = 1024

/** La requête du seuil, en rem comme le variant CSS (1rem = 16px, la taille de base du navigateur). */
export const DESKTOP_MEDIA_QUERY = `(min-width: ${DESKTOP_MIN_WIDTH / 16}rem)`

/** La barre latérale (esquisse D2 v2 `134:8980`). */
export const DESKTOP_RAIL_WIDTH = 88

/** Le panneau flottant de l'accueil : sa largeur et sa marge aux bords de l'écran (D2 v2 `134:9011`). */
export const DESKTOP_PANEL_WIDTH = 440
export const DESKTOP_PANEL_INSET = 16

/**
 * La carte de l'accueil passe sous le panneau : la place qu'il prend à droite du canevas. Le
 * cadrage, le centre de l'écran (`groupAt`, pilule « ● NOM ») et les glissements visent le centre
 * de ce qui reste visible, à gauche du panneau (`mapFocusShift`).
 */
export const DESKTOP_MAP_RIGHT_INSET = DESKTOP_PANEL_WIDTH + DESKTOP_PANEL_INSET

/**
 * Les grands écrans (20/11, retours du designer) : **à partir de 1600px de large, le
 * panneau s'élargit de 60px (+14 %)**, et la colonne qu'il contient (le feed, Relations, la Recherche)
 * avec lui ; en dessous, rien ne change. Le variant CSS `wide:` (`--breakpoint-wide` de globals.css, la
 * même valeur en rem : un test le vérifie) ; le comportement (la place du panneau pour la caméra) lit la
 * même requête par `matchMedia` (`useDesktopMapRightInset`). Le seul palier en plus du seuil desktop.
 */
export const DESKTOP_WIDE_MIN_WIDTH = 1600
export const DESKTOP_WIDE_MEDIA_QUERY = `(min-width: ${DESKTOP_WIDE_MIN_WIDTH / 16}rem)`
export const DESKTOP_PANEL_WIDTH_WIDE = 500
export const DESKTOP_MAP_RIGHT_INSET_WIDE = DESKTOP_PANEL_WIDTH_WIDE + DESKTOP_PANEL_INSET
/** La colonne du panneau : 412px dans 440px, 472px dans 500px (14px de chaque côté). */
export const DESKTOP_PANEL_COLUMN = 412
export const DESKTOP_PANEL_COLUMN_WIDE = DESKTOP_PANEL_COLUMN + (DESKTOP_PANEL_WIDTH_WIDE - DESKTOP_PANEL_WIDTH)

/**
 * DK5 (06/11) : **la carte vit dans le layout de `/app`** au-dessus du seuil — montée une fois,
 * elle reste d'une page à l'autre, et ces pages s'affichent dans le panneau, par-dessus elle :
 * l'accueil (`/app`, `/app/communaute`, et `/app/feed`, qui y renvoie), Relations, la Recherche, « Soutenir
 * GPS.social » (le don, 13/11 : la carte seule derrière, `plain`), l'avis des beta testeurs (13/11, de même). Les
 * Réglages et `/app/error` restent des pages à part : la carte y est cachée, pas démontée (choix de
 * la session, 06/11 : le retour est instantané, sans relire le fond ni les tuiles ; cachée par
 * `visibility`, deck.gl garde sa taille — avec `display: none`, le cadrage serait calculé sur 0px).
 */
export function isDesktopPanelPath(pathname: string): boolean {
  return (
    pathname === V3_APP_PATH ||
    pathname === V3_APP_COMMUNITY_PATH ||
    pathname === V3_APP_FEED_PATH ||
    pathname === V3_APP_NETWORK_PATH ||
    pathname === V3_APP_SEARCH_PATH ||
    pathname === V3_APP_DONATE_PATH ||
    pathname === V3_APP_SURVEY_PATH ||
    // « Comment ça marche » (le tutoriel, 10/12) : dans le panneau, la carte seule derrière, comme le don.
    pathname === V3_APP_HOWTO_PATH ||
    // La fiche d'un post (27/11), dans le panneau comme la carte de profil.
    pathname.startsWith(`${V3_APP_POST_PATH}/`)
  )
}

/** L'accueil desktop (la carte des communautés et le feed) : `/app` ou `/app/communaute`. */
export function isDesktopHomePath(pathname: string): boolean {
  return pathname === V3_APP_PATH || pathname === V3_APP_COMMUNITY_PATH
}

/**
 * Le panneau à l'arrivée (09/11 : en vue globale, à l'arrivée sur l'app, la carte seule, le
 * panneau du feed fermé) : replié sur l'accueil sans communauté choisie ; déplié
 * sur l'accueil avec une communauté dans l'adresse (sa fiche est la raison du lien) et sur les autres
 * pages du panneau.
 */
export function panelStartsCollapsed(pathname: string, selection: HomeSelection): boolean {
  return isDesktopHomePath(pathname) && selection === null
}

/**
 * Les pages du panneau autres que l'accueil (Relations, la Recherche, `/app/feed` qui renvoie à
 * l'accueil le feed ouvert) n'ont rien d'autre à montrer : y arriver déplie le panneau.
 */
export function panelOpensOn(pathname: string): boolean {
  return isDesktopPanelPath(pathname) && !isDesktopHomePath(pathname)
}

/**
 * Ce que la carte du layout montre selon la page (DK5, DK7) : l'accueil (communauté choisie, feed,
 * « @ »), Relations (ses personnes, la modale), la Recherche (les balises des comptes trouvés, les
 * anneaux des communautés trouvées). `hidden` : une page à part (Réglages, erreur), la carte cachée ;
 * `plain` : la carte seule (« Soutenir GPS.social » ; la carte cachée y est rendue ainsi).
 */
export type DesktopMapMode = 'home' | 'relations' | 'search' | 'plain' | 'hidden'

export function desktopMapMode(pathname: string): DesktopMapMode {
  if (isDesktopHomePath(pathname) || pathname === V3_APP_FEED_PATH) return 'home'
  if (pathname === V3_APP_NETWORK_PATH) return 'relations'
  if (pathname === V3_APP_SEARCH_PATH) return 'search'
  return isDesktopPanelPath(pathname) ? 'plain' : 'hidden'
}

/**
 * La carte de profil s'ouvre dans le panneau (DK3, DK5, DK7) : sur l'accueil, sur Relations (06/11,
 * retour « ← Mes relations ») et sur la Recherche (retour « ← La recherche »). Toutes les pages du panneau, donc.
 */
export function desktopProfileInPanel(pathname: string): boolean {
  return isDesktopPanelPath(pathname)
}

/**
 * Où mène un lien vers le feed sur desktop : l'accueil, avec la communauté demandée (`?community=`) et son
 * feed ouvert (`&feed=1` : le feed est détaché de la fiche, 09/11) ; sans communauté, `?feed=1`, le
 * panneau déplié sur le feed (l'adresse de l'entrée Feed de la barre, 13/11).
 */
export function desktopFeedTarget(homePath: string, community: number | null): string {
  return community === null ? `${homePath}?${V3_COMMUNITY_FEED_PARAM}=1` : `${homePath}?${V3_COMMUNITY_PARAM}=${community}&${V3_COMMUNITY_FEED_PARAM}=1`
}

/**
 * La communauté choisie sur l'accueil desktop (DK2) : `?community=<id>`, et `&sub=<C.k>` pour une
 * sous-communauté (sa fiche ; le feed reste celui de sa communauté). null : rien de choisi, le
 * panneau sur « Mes abonnements ».
 */
export type HomeSelection = { community: number; sub: string | null } | null

/**
 * La fiche d'une communauté au premier plan du panneau (le feed détaché de la fiche, 09/11) : une
 * communauté choisie, ni son feed ouvert, ni la mosaïque L3 (la fiche d'une communauté y est au centre, le
 * panneau n'a que son feed ; celle d'une sous-communauté reste dans le panneau). Une carte de profil ou la
 * liste du « @ » posée par-dessus n'y change rien. La barre (`desktopRailEntry`) la lit ici ; le panneau
 * (`HomePanelContent`, `ficheShown`) fait le même calcul en ligne (il y garde le type de la communauté).
 */
export function homePanelShowsFiche(state: { selection: HomeSelection; feedOpen: boolean; listShown: boolean }): boolean {
  return state.selection !== null && !state.feedOpen && !(state.listShown && state.selection.sub === null)
}

/**
 * Le panneau court (09/11) : la fiche seule — ni son feed, ni la mosaïque, ni une carte de profil,
 * ni la liste du « @ » — : il prend la hauteur de son contenu, et le sélecteur d'échelle de la carte
 * passe dessous, dans le coin de l'écran (`HomePanelFrame`, `CommunityMap`).
 */
export function homePanelCompact(state: { selection: HomeSelection; feedOpen: boolean; listShown: boolean; profileOpen: boolean; covered: boolean }): boolean {
  return state.selection !== null && !state.feedOpen && !state.listShown && !state.profileOpen && !state.covered
}

/**
 * Le plafond du panneau court : la hauteur de l'écran moins ses marges (2rem) et la place du sélecteur
 * d'échelle dessous — le panneau commence à 16px du haut ; le sélecteur : trois boutons de 44px et deux
 * écarts de 16px (164px), à 20px du bas ; 16px d'air : 216px = 13,5rem. Le panneau ne le couvre jamais.
 */
/**
 * Un feed de l'accueil à l'écran (09/11 : posé directement sur la carte, d'abord le feed d'une
 * communauté, puis tous — Mes abonnements, Global) : le panneau sans fond — ni verre, ni
 * bord, ni ombre ; les pastilles et les posts gardent leurs cartes. La fiche, une carte de profil, le
 * « @ », la mosaïque, Relations, la Recherche : le verre du panneau.
 */
export function homePanelOverMap(state: { onHome: boolean; selection: HomeSelection; feedOpen: boolean; listShown: boolean; profileOpen: boolean; covered: boolean }): boolean {
  return state.onHome && (state.selection === null || state.feedOpen) && !state.listShown && !state.profileOpen && !state.covered
}

export const HOME_PANEL_COMPACT_MAX_H = 'desktop:max-h-[calc(100%-13.5rem)]'

/** Une clé stable d'une sélection (comparer l'adresse rendue par la page au dernier clic). */
export function homeSelectionKey(selection: HomeSelection): string {
  return selection === null ? '' : `${selection.community}:${selection.sub ?? ''}`
}

/** L'adresse de l'accueil pour une sélection : la page de la carte, avec la communauté choisie. */
export function homeSelectionHref(basePath: string, selection: HomeSelection, feed = false): string {
  if (selection === null) return basePath
  const sub = selection.sub ? `&${V3_SUB_COMMUNITY_PARAM}=${selection.sub}` : ''
  // Le feed de la communauté ouvert (« Voir le feed de <nom> → », 04/12, P3 de la navigation) : `&feed=1`,
  // pour qu'un rechargement, un lien copié ou le retour d'une autre page le rouvre.
  const feedParam = feed ? `&${V3_COMMUNITY_FEED_PARAM}=1` : ''
  return `${basePath}?${V3_COMMUNITY_PARAM}=${selection.community}${sub}${feedParam}`
}

/**
 * Une communauté choisie sur desktop change l'adresse (`select`) : sur l'accueil, elle **remplace** la
 * précédente (un clic de bulle n'est pas une page) ; **depuis une autre page du panneau** (la Recherche,
 * la fiche d'un post, « Soutenir », « Mon avis »), elle la **pousse** (04/12, P1 de la navigation) : sinon
 * la page quittée sort de l'historique, et « ← La recherche » (`router.back()`) ou le Retour la sautent.
 */
export function homeSelectionPushes(pathname: string | null): boolean {
  return pathname !== null && !isDesktopHomePath(pathname)
}

/**
 * Desktop (DK2) : où s'ouvre la fiche d'une communauté demandée d'ailleurs (l'étiquette d'une carte de
 * profil) — dans le panneau de l'accueil : la page de la carte où l'on est (`/app` ou
 * `/app/communaute`), sinon l'accueil (`/app/communaute`).
 */
export function desktopHomeFicheHref(pathname: string, selection: { community: number; sub: string | null }): string {
  const home = pathname === V3_APP_PATH || pathname === V3_APP_COMMUNITY_PATH ? pathname : V3_APP_COMMUNITY_PATH
  return homeSelectionHref(home, selection)
}

/**
 * DK3 (esquisse D6) : ce que montrait le panneau sous la carte de profil, que son retour nomme et
 * rouvre au même endroit — la liste du « @ » quand elle couvrait le feed ; la fiche, pour une carte
 * ouverte depuis un compte influent de la fiche ; le feed de la communauté choisie ; sinon le feed lu
 * (Mes abonnements ou Global).
 */
export type HomeProfileBack =
  | { kind: 'personal' }
  | { kind: 'global' }
  | { kind: 'community'; community: number }
  | { kind: 'fiche' }
  | { kind: 'list' }
  | { kind: 'relations' }
  | { kind: 'search' }

/** Le feed lu dans le panneau (posé par le feed du panneau). */
export type HomeFeedView = 'personal' | 'global' | 'community'

export function homeProfileBack({
  listOpen,
  fromFiche,
  selection,
  feedView,
  onRelations = false,
  onSearch = false,
}: {
  listOpen: boolean
  fromFiche: boolean
  selection: HomeSelection
  feedView: HomeFeedView
  /** DK5 : la carte s'ouvre sur l'écran Relations (une ligne, la modale) — « ← Mes relations ». */
  onRelations?: boolean
  /** DK7 : la carte s'ouvre sur la Recherche (une ligne, une balise) — « ← La recherche ». */
  onSearch?: boolean
}): HomeProfileBack {
  if (onRelations) return { kind: 'relations' }
  if (onSearch) return { kind: 'search' }
  if (listOpen) return { kind: 'list' }
  if (selection) return fromFiche ? { kind: 'fiche' } : { kind: 'community', community: selection.community }
  return { kind: feedView === 'global' ? 'global' : 'personal' }
}
