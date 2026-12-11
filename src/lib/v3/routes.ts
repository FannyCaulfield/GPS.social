/**
 * Chemins du parcours v3, SANS préfixe de locale : le `Link` / `useRouter` de
 * '@/i18n/navigation' l'ajoutent ; un `redirect` serveur le préfixe lui-même.
 *
 * `/landing` = la landing page, seule. Tout le reste du parcours est sous `/onboarding/…`
 * (décidé le 22/09) — dossier `(onboarding-v3)/onboarding/`. Ne pas confondre avec l'ancien
 * écran v2 `/onboarding/auto-reconnect`, supprimé le 22/09.
 */

/** Écran 1. */
export const V3_LANDING_PATH = '/landing';
/** Préfixe des écrans du parcours après la landing. */
export const V3_ONBOARDING_PREFIX = '/onboarding';
/** Écran 2 — choix du réseau. */
export const V3_NETWORK_PATH = `${V3_ONBOARDING_PREFIX}/network`;
/**
 * Dépôt d'une archive (X ou LinkedIn) : le format du fichier dit de quel réseau il s'agit.
 * Atteint depuis la page de retour de connexion (`ONBOARDING_CALLBACK_PATH`, /onboarding/upload).
 */
export const V3_UPLOAD_ARCHIVE_PATH = `${V3_ONBOARDING_PREFIX}/upload-archive`;
/**
 * Écran Résultat (étape 7 du nominal) : une ligne par source terminée. Atteint depuis la page
 * d'import (ImportProgressScreen) quand tous les imports suivis sont finis.
 */
export const V3_RESULTS_PATH = `${V3_ONBOARDING_PREFIX}/results`;
/**
 * « Reconnexion automatique ? » — écran de l'onboarding entre le Résultat et l'app, cible de
 * « Continuez ». Pas `/reconnect` : c'est la page de l'ancien front.
 */
export const V3_AUTO_RECONNECT_PATH = `${V3_ONBOARDING_PREFIX}/automatic-reconnect`;
/** Carte publique existante, cible de « Explorer incognito ». */
export const V3_PUBLIC_MAP_PATH = '/discover';
/**
 * L'app v3, onglet Communautés (la carte). LA sortie du parcours, dans les deux cas :
 * - fin de l'onboarding (après « Reconnexion automatique ? », finishOnboarding) ;
 * - personne déjà onboardée qui arrive sur la Landing (garde de `(entry)`) ou sur la home.
 * Ni /dashboard (il renvoie de lui-même vers /reconnect) ni /reconnect (l'ancien front).
 * Remplace l'ancien écran d'attente `/onboarding/waiting` (supprimé le 22/09) : l'aiguillage d'une
 * session sans has_onboarded est dans v3EntryTarget (src/lib/v3/entry.ts).
 */
export const V3_APP_PATH = '/app';
/** Onglets de l'app v3 (NavTab). Libellés Figma : Relations, Feeds, Réglages. */
export const V3_APP_NETWORK_PATH = `${V3_APP_PATH}/network`;
export const V3_APP_FEED_PATH = `${V3_APP_PATH}/feed`;
export const V3_APP_SETTINGS_PATH = `${V3_APP_PATH}/settings`;
/**
 * `/app/network?tab=following|followers` (05/11) : Relations ouvert sur cet onglet — le bandeau de
 * fin de récupération d'un membre qui revient mène à l'onglet de ce qui a changé.
 */
export const V3_RELATIONS_TAB_PARAM = 'tab';
/**
 * `/app/error?from=<écran>&error=ERR_…&network=<réseau>` (05/11) : l'échec d'une connexion partie de
 * l'app (lier un compte depuis les Réglages, « Connecter … » / « Reconnecter … » de Relations,
 * Feeds…), dans l'app plutôt que sur l'écran d'erreur de l'onboarding (src/lib/v3/appConnectionError.ts).
 */
export const V3_APP_ERROR_PATH = `${V3_APP_PATH}/error`;
/**
 * Onglet Communautés de la NavTab (13/10) : la page de la carte, vide pour l'instant.
 * `/app` reste la fin de l'onboarding (aiguillage, overlay de position). `?community=<id>` :
 * « Voir sur la carte → » d'une carte de communauté de la recherche.
 */
export const V3_APP_COMMUNITY_PATH = `${V3_APP_PATH}/communaute`;
export const V3_COMMUNITY_PARAM = 'community';
/**
 * `?community=<C>&sub=<C.k>` (C5) : la fiche d'une sous-communauté (tap sur une bulle de l'échelle
 * Clusters, ou une ligne du bloc « Sous-communautés » de la fiche de sa communauté).
 */
export const V3_SUB_COMMUNITY_PARAM = 'sub';
/**
 * Desktop (09/11, le feed détaché de la fiche) : `&feed=1` — la communauté choisie s'ouvre sur son
 * feed, pas sur sa fiche (un lien vers `/app/feed?community=`, `DesktopFeedRedirect`).
 */
export const V3_COMMUNITY_FEED_PARAM = 'feed';
/**
 * `/app/communaute?focus=<C.k>` (03/11) : « Voir sur la carte → » de la fiche d'une sous-communauté
 * ouverte depuis une carte de profil — la carte cadrée et zoomée sur sa bulle, sans fiche.
 */
export const V3_MAP_FOCUS_PARAM = 'focus';
/**
 * `/app/communaute?account=<i:identité | x:id X>` (04/11) : « Voir sur la carte → » d'une carte de
 * profil — la carte à l'échelle Réseau, centrée sur ce compte, une balise et son nom.
 */
export const V3_MAP_ACCOUNT_PARAM = 'account';
/** Une clé de sous-communauté (`C.k`), dans une URL ou un paramètre de route. */
export const SUB_COMMUNITY_KEY_PATTERN = /^\d{1,4}\.\d{1,4}$/;
/** La recherche (loupe de l'en-tête) : pas un onglet, l'onglet Communautés y reste allumé. */
export const V3_APP_SEARCH_PATH = `${V3_APP_PATH}/search`;
/**
 * La page « Soutenir GPS.social » (le don, 10/11 ; état : `docs/etat/ETAT_don.md`) : ouverte par
 * l'entrée « Soutenir » de la barre desktop et la ligne des Réglages ; sur desktop, dans le panneau.
 */
export const V3_APP_DONATE_PATH = `${V3_APP_PATH}/soutenir`;
/**
 * Le formulaire d'avis des beta testeurs (13/11 ; état : `docs/etat/ETAT_avis_beta.md`), sur la beta
 * seulement : ouvert par la ligne des Réglages, l'entrée de la barre desktop et le bandeau ; sur desktop,
 * dans le panneau, comme la page du don.
 */
export const V3_APP_SURVEY_PATH = `${V3_APP_PATH}/avis`;
/**
 * La page « Comment ça marche » dans l'app (le tutoriel, 10/12) : les
 * liens « → » vers chaque écran et « Revoir les astuces ». Ouverte par Réglages › À propos et la carte
 * « À propos » de la barre desktop ; sur desktop, dans le panneau, comme la page du don.
 */
export const V3_APP_HOWTO_PATH = `${V3_APP_PATH}/comment-ca-marche`;
/**
 * La fiche d'un post (27/11) : `/app/post/<id>`, `<id>` = l'adresse du post en base64url
 * (`src/lib/v3/postView.ts`).
 */
export const V3_APP_POST_PATH = `${V3_APP_PATH}/post`;
/** Sous-pages des Réglages (Figma Settings_Consent 36:9589, Settings_Suivi 36:9607). */
export const V3_SETTINGS_CONSENT_PATH = `${V3_APP_SETTINGS_PATH}/consent`;
export const V3_SETTINGS_SUPPORT_PATH = `${V3_APP_SETTINGS_PATH}/support`;
/** Newsletters (GPS Social, On Est Prêts) — sous-page à part depuis le 22/09 ; ligne « Newsletters » de 36:8666, masquée dans Figma. */
export const V3_SETTINGS_NEWSLETTERS_PATH = `${V3_APP_SETTINGS_PATH}/newsletters`;
/** Réglages › Mon nom et ma photo (identité unifiée, 29/10). */
export const V3_SETTINGS_IDENTITY_PATH = `${V3_APP_SETTINGS_PATH}/identity`;
/** Réglages › Votre historique (« Mes données », H1, 12/11 et 13/11). */
export const V3_SETTINGS_HISTORY_PATH = `${V3_APP_SETTINGS_PATH}/history`;
/** Réglages › Mes signets (26/11/2026) : sous « Mes données ». */
export const V3_SETTINGS_BOOKMARKS_PATH = `${V3_APP_SETTINGS_PATH}/bookmarks`;
/** Réglages › Mentions légales (« À propos », 10/11). */
export const V3_SETTINGS_LEGAL_PATH = `${V3_APP_SETTINGS_PATH}/legal`;
/** Réglages › Historique des versions (« À propos », 11/12) : les versions publiées depuis la 3.0. */
export const V3_SETTINGS_CHANGELOG_PATH = `${V3_APP_SETTINGS_PATH}/changelog`;
/** La politique de confidentialité : page publique (connecté ou non), au dessin du v3 depuis le 13/11 ; ouverte par « À propos ». */
export const PRIVACY_POLICY_PATH = '/privacy_policy';
/**
 * Les pages sans compte (26/11 ; `docs/etat/ETAT_don.md`, `docs/etat/ETAT_a_propos.md`), au dessin de la
 * politique de confidentialité : « Soutenir » (le contenu de `V3_APP_DONATE_PATH`) et les Mentions
 * légales (celui de `V3_SETTINGS_LEGAL_PATH`). Ouvertes depuis la Landing et `/discover`.
 */
export const PUBLIC_DONATE_PATH = '/soutenir';
export const PUBLIC_LEGAL_PATH = '/mentions-legales';
/** « Comment ça marche » sans compte (la page est publique) : ouverte depuis la Landing et `/discover`. */
export const PUBLIC_HOWTO_PATH = '/comment-ca-marche';
/**
 * « Revenir à l'appli » de la page 404 et des pages publiques (politique de confidentialité 13/11,
 * Soutenir et Mentions légales 26/11) : l'app pour
 * une session ouverte (sa garde renvoie vers l'onboarding qui n'est pas fini), la landing sinon.
 */
export function backToAppPath(signedIn: boolean): string {
  return signedIn ? V3_APP_PATH : V3_LANDING_PATH;
}
/**
 * Réglages › Importer une archive X ou LinkedIn, pour un membre (04/11) : `?network=` le
 * réseau proposé (titre, aide), `?from=relations` le retour (bandeau d'« À suivre »).
 */
export const V3_SETTINGS_ARCHIVE_PATH = `${V3_APP_SETTINGS_PATH}/archive`;
export const V3_ARCHIVE_NETWORK_PARAM = 'network';
export const V3_ARCHIVE_FROM_PARAM = 'from';
/**
 * `?from=onboarding` : posé par finishOnboarding, et par lui seul. Déclenche l'overlay « Calcul de
 * votre position » sur la carte, qui le retire aussitôt de l'URL (un rechargement ne le rejoue pas).
 */
export const V3_FROM_ONBOARDING_PARAM = 'from';
export const V3_FROM_ONBOARDING_VALUE = 'onboarding';
/**
 * `?community=<id>&from=search` : fiche de communauté ouverte depuis une carte de communauté de la
 * recherche ; la fermer ramène à la recherche. Sans `from` (tap sur la carte), la fermer laisse sur
 * la carte.
 */
export const V3_FROM_SEARCH_VALUE = 'search';
/**
 * Les adresses de l'ancien front, retiré du v3 : `/dashboard`, `/reconnect`, `/settings`, `/upload`,
 * `/upload/large-files`. Un favori ou un vieux lien y mène encore : le middleware renvoie sur l'app
 * (`V3_APP_PATH`), dont la garde aiguille (`v3EntryTarget`) — plutôt qu'une 404.
 */
export const LEGACY_FRONT_PATHS = ['/dashboard', '/reconnect', '/settings', '/upload', '/upload/large-files'] as const;

/** Le chemin d'une ancienne adresse, sans locale ni `/` final ; null si ce n'en est pas une. */
export function legacyFrontPath(pathname: string, locales: readonly string[]): string | null {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length > 0 && locales.includes(segments[0])) segments.shift();
  const path = `/${segments.join('/')}`;
  return (LEGACY_FRONT_PATHS as readonly string[]).includes(path) ? path : null;
}
