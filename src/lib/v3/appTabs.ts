import { V3_APP_COMMUNITY_PATH, V3_APP_DONATE_PATH, V3_APP_HOWTO_PATH, V3_COMMUNITY_FEED_PARAM, V3_APP_FEED_PATH, V3_APP_NETWORK_PATH, V3_APP_PATH, V3_APP_SEARCH_PATH, V3_APP_SETTINGS_PATH, V3_APP_SURVEY_PATH } from './routes';

/**
 * Onglets de l'app v3, dans l'ordre de la NavTab. Libellés Figma (Communautés, Relations, Feeds,
 * Réglages) ; URL décidées le 22/09 (/app/network, /app/feed, /app/settings). L'onglet Communautés
 * pointe sur /app/communaute depuis le 13/10 ; /app reste la fin de l'onboarding.
 */
export const APP_TABS = [
  { id: 'map', href: V3_APP_COMMUNITY_PATH },
  { id: 'network', href: V3_APP_NETWORK_PATH },
  { id: 'feed', href: V3_APP_FEED_PATH },
  { id: 'settings', href: V3_APP_SETTINGS_PATH },
] as const;

export type AppTab = (typeof APP_TABS)[number]['id'];

const LOCALE_PREFIX = /^\/[a-z]{2,3}(?=\/|$)/;

/** La recherche n'a pas d'onglet : la maquette y laisse Communautés allumé (Search_Results 93:11354). */
const MAP_PATHS = [V3_APP_COMMUNITY_PATH, V3_APP_SEARCH_PATH];

/**
 * L'onglet d'un chemin, avec ou sans préfixe de locale. `/app` n'est actif qu'exactement
 * (Communautés) ; les autres couvrent leurs sous-pages. Hors de l'app → null.
 */
export function tabForPath(pathname: string | null | undefined): AppTab | null {
  if (!pathname) return null;
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const path of [trimmed, trimmed.replace(LOCALE_PREFIX, '')]) {
    if (path === V3_APP_PATH) return 'map';
    if (MAP_PATHS.some((href) => path === href || path.startsWith(`${href}/`))) return 'map';
    // « Soutenir GPS.social » s'ouvre depuis les Réglages sur mobile : leur onglet y reste allumé.
    // Et l'avis des beta testeurs (13/11), ouvert de même depuis les Réglages ; « Comment ça marche » (10/12) aussi.
    if (path === V3_APP_DONATE_PATH || path === V3_APP_SURVEY_PATH || path === V3_APP_HOWTO_PATH) return 'settings';
    const tab = APP_TABS.find((candidate) => candidate.id !== 'map' && (path === candidate.href || path.startsWith(`${candidate.href}/`)));
    if (tab) return tab.id;
  }
  return null;
}

/**
 * La barre latérale desktop (DK1, 05/11 ; l'entrée Feed : 09/11) : Accueil (la carte),
 * Feed (le panneau du feed, sur la carte de l'accueil), Relations, Recherche, Réglages. Accueil et
 * Feed mènent à la même page, `/app/communaute` : l'un replie le panneau (« la carte seule »), l'autre
 * le déplie (`DesktopRail`, `useHomePanel`). Feed a sa propre adresse, `?feed=1` (13/11 : changer
 * d'onglet change l'URL et remet la vue à zéro). La loupe de l'en-tête mobile disparaît au-dessus du seuil.
 */
export const DESKTOP_TABS = [
  { id: 'home', href: V3_APP_COMMUNITY_PATH },
  { id: 'feed', href: `${V3_APP_COMMUNITY_PATH}?${V3_COMMUNITY_FEED_PARAM}=1` },
  { id: 'network', href: V3_APP_NETWORK_PATH },
  { id: 'search', href: V3_APP_SEARCH_PATH },
  { id: 'settings', href: V3_APP_SETTINGS_PATH },
] as const;

export type DesktopTab = (typeof DESKTOP_TABS)[number]['id'];

/**
 * L'entrée allumée de la barre latérale : Accueil sur `/app`, `/app/communaute` et `/app/feed` (un
 * lien vers le feed mène à l'accueil) ; Recherche sur `/app/search` ; Relations, Réglages et leurs
 * sous-pages. Hors de l'app → null.
 */
export function desktopTabForPath(pathname: string | null | undefined): DesktopTab | null {
  if (!pathname) return null;
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
  for (const path of [trimmed, trimmed.replace(LOCALE_PREFIX, '')]) {
    if (path === V3_APP_PATH || under(path, V3_APP_COMMUNITY_PATH) || under(path, V3_APP_FEED_PATH)) return 'home';
    if (under(path, V3_APP_SEARCH_PATH)) return 'search';
    if (under(path, V3_APP_NETWORK_PATH)) return 'network';
    if (under(path, V3_APP_SETTINGS_PATH)) return 'settings';
  }
  return null;
}

/**
 * La page « Soutenir GPS.social » (le don, `docs/etat/ETAT_don.md`), avec ou sans préfixe de locale :
 * sur desktop, elle allume l'entrée « Soutenir » du bas de la barre, aucune des cinq du haut.
 */
export function isDonatePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return trimmed === V3_APP_DONATE_PATH || trimmed.replace(LOCALE_PREFIX, '') === V3_APP_DONATE_PATH;
}

/**
 * L'entrée allumée de la barre latérale (09/11 ; 13/11 : Feed = un feed affiché) : sur
 * l'accueil, Feed quand le panneau déplié montre un feed (Mes abonnements, Global, celui d'une
 * communauté — une carte de profil ou le « @ » par-dessus n'y changent rien), Accueil quand il est
 * replié (la carte seule) ou qu'il montre la fiche d'une communauté (`ficheShown`,
 * `homePanelShowsFiche`) ; `/app/feed`, qui renvoie à l'accueil le panneau déplié : Feed ; ailleurs,
 * la page.
 */
export function desktopRailEntry(pathname: string | null | undefined, panelCollapsed: boolean, ficheShown = false): DesktopTab | null {
  const tab = desktopTabForPath(pathname);
  if (tab !== 'home') return tab;
  // Avec ou sans la langue (`/app` lui-même ressemble à un préfixe de langue : les deux formes).
  const trimmed = (pathname ?? '').replace(/\/+$/, '');
  const onFeedPage = [trimmed, trimmed.replace(LOCALE_PREFIX, '')].some(
    (path) => path === V3_APP_FEED_PATH || path.startsWith(`${V3_APP_FEED_PATH}/`),
  );
  if (onFeedPage) return 'feed';
  return panelCollapsed || ficheShown ? 'home' : 'feed';
}

/**
 * La page de l'avis des beta testeurs (`docs/etat/ETAT_avis_beta.md`), avec ou sans préfixe de locale :
 * sur desktop, elle allume l'entrée « Mon avis » du bas de la barre, aucune des cinq du haut.
 */
export function isSurveyPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return trimmed === V3_APP_SURVEY_PATH || trimmed.replace(LOCALE_PREFIX, '') === V3_APP_SURVEY_PATH;
}
