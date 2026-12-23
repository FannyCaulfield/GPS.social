import type { locales } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import type { StartConnectionError } from '@/lib/onboarding/startConnection';
import type { ConsentType } from '@/lib/services/newsletterService';
import type { FollowJobState } from '@/lib/types/followJob';
import { MY_NETWORK_TABS, type MyNetworkTab } from '@/lib/types/myNetwork';
import { SEARCH_LISTS, type SearchLevel, type SearchList } from '@/lib/types/search';
import type { FeedReportReason } from '@/lib/v3/feedReport';
import type { V3Theme } from '@/lib/v3/theme';
import type { AppSyncNetworks } from '@/lib/v3/appSyncSheet';
import type { SurveyStepId } from '@/lib/v3/betaSurvey';
import { HOWTO_SECTIONS } from '@/lib/v3/howto';
import { TIP_EVENT_KINDS, TIP_HANDOFF_EVENTS, TIP_IDS } from '@/lib/v3/tips';

/**
 * Umami n'est utilisé que sur le parcours v3 (le script est chargé par
 * `src/app/[locale]/layout.tsx`). La vue d'un écran est le pageview automatique :
 * seuls les clics sont émis à la main. Liste fermée, pas de texte libre.
 * Écran 2 : un événement par réseau, `onboarding_network_<id>_click`.
 * Retour de connexion (/onboarding/upload) : clic « Importer mon archive », clic « Ajouter un autre
 * réseau ». Dépôt d'archive (/onboarding/upload-archive) : import réussi, import en erreur. Écran Résultat
 * (/onboarding/results) : vue (seule vue émise à la main : elle porte le nombre de sources), « Continuez »,
 * « Ajouter un autre réseau ». Reconnexion automatique (/onboarding/automatic-reconnect) : vue = pageview,
 * « Suivre » (avec le nombre de contacts), « Plus tard ». Les données jointes sont elles aussi
 * fermées : le réseau de l'archive, le code d'erreur (ErrorCode), des nombres.
 * Onboarding, suite (liste validée le 02/11) : la sheet de saisie d'un réseau (envoi,
 * erreur avec son type, annulation), l'échec de connexion (code, « Réessayer », « Retour »), les
 * cartes « Importer » / « Ajouter un réseau » / « Continuer » sous le nom de leur écran
 * (`connected`, `upload`), le passage automatique au Résultat, le dépôt d'archive (choix du
 * fichier, consentement, « Réessayer », « Retour »), « Réessayer » d'une source, les écrans
 * illisibles, la Reconnexion automatique sautée (sa raison) et son enregistrement en échec, la fin
 * de l'onboarding, l'overlay de position (vu, passage forcé), `onboarding_page_time` ; l'ouverture
 * de « Contacter le support » (`support_open`, tout écran).
 * `visit_country` (02/11) : une fois par visite ; son pays (`country`) est ajouté par le relais
 * de l'app, Umami Cloud mettant tout le monde dans le pays du serveur (VisitCountryPing).
 * `app_view_desktop` / `app_view_mobile` (05/11, DK1) : l'app vue au-dessus ou en dessous du
 * seuil desktop (1024px), une fois par visite et par mise en page (AppViewModePing).
 * `rail_home_click` / `rail_feed_click` (09/11) : les entrées Accueil (la carte seule) et Feed
 * (le panneau du feed ouvert) de la barre latérale desktop (DesktopRail).
 * « À propos » (10/11) : `rail_about_click` (la carte « À propos » ouverte depuis la barre
 * desktop), puis un nom par lien et par endroit — `rail_about_<lien>_click` dans la carte,
 * `settings_about_<lien>_click` dans la section des Réglages (mobile et desktop) ; `<lien>` :
 * `privacy`, `legal`, `source`, `changelog` (11/12), `contact` (ABOUT_EVENTS, `src/lib/v3/about.ts`). « Contacter
 * l'équipe » compte aussi `support_open`.
 * Le don (13/11) : `rail_donate_click` (l'entrée « Soutenir » de la barre desktop),
 * `settings_donate_click` (la ligne « Soutenir GPS.social » des Réglages), `donate_sheet_open`
 * (« Faire un don » de la page, qui ouvre la sheet « Autre → ISCPIF »), `donate_platform_click`
 * (« Aller sur la Fondation CNRS »), `donate_sheet_cancel` (la sheet fermée sans y aller),
 * `donate_badge_contact_click` (« écrivez-nous » pour le badge ; compte aussi `support_open`),
 * `donate_close_click` / `donate_close_escape` (desktop : la page fermée par sa ✕ ou par Échap).
 * Les pages sans compte (26/11 ; PUBLIC_LINK_EVENTS, `src/lib/v3/about.ts`) : un nom par lien et par page
 * d'origine — `landing_<lien>_click`, `discover_<lien>_click`, `<lien>` : `donate`, `privacy`, `legal` ;
 * la page « Soutenir » sans compte reprend les `donate_*` de la sheet et du badge (la page les distingue).
 * Avis des beta testeurs (13/11, questionnaire du designer le 20/11 ; `src/lib/v3/betaSurvey.ts`) :
 * l'ouverture par la ligne des Réglages, l'entrée de la barre ou le bandeau (`beta_survey_open_*`), le
 * bandeau vu et fermé, une partie envoyée (`beta_survey_<partie>_sent` : `context`, `experience`,
 * `trust`, `future` ; réponses en codes, curseurs en nombres, textes libres, e-mail facultatif, `version`,
 * envoyées par `sendSurveyStep` qui attend le 200 du relais), la page quittée avant l'envoi d'une partie
 * (`beta_survey_close` `{step, last_answered}`).
 * `home_feed_collapse` / `home_feed_expand` (05/11, DK1) : le chevron du panneau du feed de
 * l'accueil desktop, replié / déplié (HomePanel).
 * `community_sheet_open {from: feed}` (05/11, DK2) : une fiche ouverte par une pastille de
 * communauté du feed du panneau de l'accueil desktop (Mes abonnements ou Global l'y retirent, sous
 * leur nom `feed_tab_*_click`).
 * Relations (/app/network, liste validée le 29/09) : clic d'onglet, « Suivre » (ligne,
 * carte de profil ou sélection, avec le nombre de contacts), « Réessayer », « Connectez-vous sur … »,
 * « Reconnecter … », ouverture de la carte de profil, fin d'un job de follow (son état) ; Vous suit
 * filtré par une communauté du bloc « Communautés de vos followers » (`community`, à la pose du
 * filtre seulement ; 21/10).
 * Feed (/app/feed, liste validée le 06/10, émise par l'écran — F7) : ♡ et ↻ réussis (avec
 * le réseau ; leur retrait sous son propre nom, `feed_unlike_click` / `feed_unrepost_click`,
 * 30/10), action en échec (son code), « Connecter … » et
 * « Reconnectez-vous pour liker » depuis un post. Jamais l'identifiant d'un post ni d'un auteur.
 * Carte de profil d'un post (F8, liste validée le 07/10) : ouverture (réseau du post),
 * « Suivre » / « Suivre en retour » (`networks` : le réseau, ou `both` ; `back` : suivi en retour),
 * « Connecter … pour suivre », reconnexion. La fin du job reste `relations_follow_job_end`.
 * Sheet de consentement feed (F13, liste validée le 08/10) : ouverture (`member` : nouveau
 * membre à `true` par défaut, ou ancien), « Continuer » (`value` enregistrée, `changed` : toggle bougé).
 * Signalement d'un post (F15 C2a, décidé le 09/10) : ouverture de la sheet (réseau du
 * post), signalement enregistré (réseau, motif). Jamais le commentaire.
 * Vidéo YouTube d'une personne morale (Y3, décidé le 27/10) : tap sur la carte, qui ouvre
 * YouTube. Sans donnée : ni la vidéo, ni la personne morale. Post (27/10) : tap sur la carte,
 * qui ouvre le post sur son réseau (`network`) ; pas les liens du texte.
 * Recherche (/app/search, listes validées les 13/10 et 30/10) : clic sur la loupe de
 * l'en-tête, réponse à une saisie (sa longueur, le nombre de comptes rendus, la chip) et saisie sans
 * résultat, une chip sous son nom (`search_list_<liste>_click`), un compte ou une communauté ouverts
 * (`level` : pourquoi le compte est montrable, `none` pour une relation non montrable), « Suivre » /
 * « Suivre en retour » depuis la carte (comme `feed_follow_click`), un quota atteint sous son nom,
 * la croix du champ, « explorez la carte → », une liste illisible, la page du champ vide
 * (`search_home_*`, 07/12), la profondeur par liste, `search_page_time`, la liste affichée (`viewing`,
 * `home` sur la page du champ vide). JAMAIS le texte saisi :
 * ce sont des noms de personnes.
 * Carte des communautés (listes validées les 14/10 et 30/10) : tap sur une bulle qui ouvre
 * la fiche (`community`), l'échelle sous son nom (`map_level_<échelle>`, `source` : bouton ou zoom),
 * ⌖ Localiser, « Découvrir ma position » (à part), la vue sous son nom (`map_view_<vue>_click`), le
 * « @ » (ouverture, liste vide, sans réseau, tout cocher / décocher, un compte coché / décoché ou
 * ouvert, fermeture, échec, « Réessayer », « Connecter », suivre tous ou une partie, avec le nombre
 * proposé), Clusters « bientôt », carte ou liste illisible, la fiche (ouverture avec son origine,
 * sous-communauté, retour à la communauté, post, « Voir le feed → », fermeture), le temps sur la
 * carte et sur la liste, la profondeur de la liste, et ce que l'on regarde (`viewing`).
 * Réglages (/app/settings et ses sous-pages, liste validée le 30/10) : « Délier » (ouverture,
 * confirmation, erreur, avec le réseau), l'issue de chaque toggle (un nom par toggle :
 * `settings_<toggle>_on` / `_off` / `_error`, trackSettingsToggle), le choix de la sheet d'arrêt de la reconnexion automatique, la sheet de
 * retrait des posts des feeds, la sheet de saisie de l'email d'une newsletter, « Demander mes
 * données » (ouverture, envoi), la langue, le thème, la déconnexion, « Supprimer mon compte »
 * (ouverture, confirmation). Consentement CNRS (30/10) : la ligne des Réglages qui ouvre la
 * sous-page, « Laboratoire CNRS info », « Pourquoi c'est important ? » (même sans URL). Accompagnement
 * personnalisé : la ligne des Réglages qui ouvre la sous-page (`personalized_support`, pas `support`,
 * qui se confondrait avec l'envoi au support). Newsletters, Mon nom et ma photo : idem. Chaque sheet
 * à confirmer (30/10) : `_open`, `_confirm` (le premier envoi), `_retry` (chaque
 * « Réessayer »), `_error` (avec le code), `_cancel` (« Annuler » ou fermeture avant tout envoi) ;
 * chaque toggle : `_retry` au « Réessayer » de sa modale d'erreur. Mon nom et ma photo : le nom et
 * la photo choisis (le réseau du compte, jamais le nom ni la photo), « séparément », l'échec
 * (`field`, code) et « Réessayer ».
 * Envoi au support (toute SupportSheet) : le code joint seulement, jamais l'email ni le message.
 * Temps passé sur une page (30/10 ; PageTimeTracker posé par le layout de l'écran) :
 * `settings_page_time` (Réglages et sous-pages), `feed_page_time` — une exception à « une vue = le
 * pageview ».
 * Réglages desktop (06/11, DK8) : une entrée du menu de gauche, un nom par section
 * (`settings_nav_<section>_click`, SETTINGS_NAV_EVENTS).
 * Feeds, suite (liste validée le 30/10) : le feed regardé joint à tout événement de
 * l'écran (`viewing`), une pastille sous son nom (`feed_tab_<feed>_click`), bandeau des nouveaux posts, fin de
 * liste (« Continuer avec… », « Revenir en haut »), lien vers le Global d'une communauté vide, feed
 * illisible et son « Réessayer » ; « Réessayer » / fermeture de la sheet ♡ ↻ ; échec, « Réessayer »,
 * « Annuler » du signalement ; échec, « Réessayer », fermeture de la sheet de consentement ;
 * « Réessayer » de la sheet du suivi (`profile_follow_retry`, toute carte). Jusqu'où on défile
 * (`feed_<feed>_depth`) et le temps par pastille (`feed_<feed>_time`), useScreenVisit. Le bout d'un feed : `feed_end_<feed>_reached`, puis `feed_end_exit`
 * `{via}` (useFeedEnd).
 * Relations, suite (liste validée le 30/10) : un onglet sous son nom, l'onglet regardé
 * (`viewing`) joint à tout événement de l'écran, le filtre retiré, le bloc des communautés, la
 * sélection, ⓘ d'une ligne injoignable, « Afficher plus », le lien vers les Réglages, la sheet du
 * suivi (rouverte, « Continuer », fermée), une liste illisible et son « Réessayer », le temps et la
 * profondeur par onglet, `relations_page_time`.
 * Carte de profil, de tout écran (30/10) : son ouverture, le lien d'un compte, le dernier
 * post — avec l'écran d'où elle vient (`source` : ProfileSource). Le 03/11 : les liens X, Bluesky,
 * Mastodon (`profile_account_open`), la communauté et la sous-communauté touchées
 * (`profile_community_open`, `profile_sub_community_open`), « Voir sur la carte → » de la fiche
 * d'une sous-communauté (`community_map_click`) ; la fiche ouverte par une carte : `from: profile`.
 * Archive X ou LinkedIn d'un membre déjà inscrit (04/11) : le bandeau d'« À suivre » (tap,
 * croix), la ligne de chaque archive des Réglages, et l'écran de dépôt de l'app (`app_archive_*` :
 * choix du fichier, consentement, envoi réussi ou en échec, « Réessayer », retour d'une erreur).
 * Membre qui revient par la connexion (03/11) : `onboarding_skipped_member` `{network}`,
 * quand la page de retour l'envoie droit sur /app.
 * Bandeau de fin de récupération de l'app (03/11 et 04/11 ; AppSyncWatcher) : le bandeau
 * « en cours » d'un détour (vu, fermé par sa croix), le bandeau de fin (vu avec les réseaux, tap
 * vers les personnes à suivre, croix — son départ tout seul n'est pas compté), un réseau en échec
 * (vu avec son code, « Reconnecter … » de sa sheet, croix ou sheet fermée).
 */
export type UmamiEvent = ReturnType<typeof umamiEventList>[number];

/**
 * La liste fermée, lue aussi par le serveur : le relais (`/api/op/api/send`) ne transmet à Umami qu’un
 * nom de cette liste (`isUmamiEventName`). Un événement nouveau s’ajoute ici ; un gabarit prend ses
 * valeurs dans une liste du code (FEED_TABS, MY_NETWORK_TABS…). Une fonction : les listes des
 * gabarits sont déclarées plus bas, elle n’est appelée qu’une fois le module chargé.
 */
function umamiEventList() {
  return [
    'onboarding_intro_calculate_click',
    'onboarding_intro_incognito_click',
    ...ONBOARDING_NETWORK_EVENT_IDS.map((a) => `onboarding_network_${a}_click` as const),
    'onboarding_archive_import_success',
    'onboarding_archive_import_error',
    'onboarding_results_view',
    'onboarding_results_continue_click',
    'onboarding_results_add_network_click',
    'onboarding_autoreconnect_accept_click',
    'onboarding_autoreconnect_later_click',
    ...ONBOARDING_CARD_NETWORK_IDS.flatMap((a) => (['submit', 'error', 'cancel'] as const).map((b) => `onboarding_connect_${a}_${b}` as const)),
    'onboarding_connection_error',
    'onboarding_connection_retry',
    'onboarding_connection_back',
    ...ONBOARDING_ACTIONS_SCREENS.flatMap((a) => (['import', 'add_network', 'continue'] as const).map((b) => `onboarding_${a}_${b}_click` as const)),
    'onboarding_upload_auto_results',
    'onboarding_archive_pick_click',
    'onboarding_archive_consent_accept',
    'onboarding_archive_consent_decline',
    'onboarding_archive_retry',
    'onboarding_archive_error_back',
    'onboarding_archive_back_click',
    'onboarding_results_source_retry_click',
    'onboarding_results_load_error',
    'onboarding_results_load_retry',
    ...(['already_on', 'no_network', 'no_match'] as const).map((a) => `onboarding_autoreconnect_skipped_${a}` as const),
    'onboarding_autoreconnect_load_error',
    'onboarding_autoreconnect_load_retry',
    'onboarding_autoreconnect_save_error',
    'onboarding_autoreconnect_save_retry',
    // « Tout suivre » lancé sans clic en reconnexion automatique (Fanny, 17/12) : un nom par moment.
    'onboarding_autoreconnect_auto_follow',
    'app_sync_done_auto_follow',
    'relations_auto_catchup_start',
    // La question « on continue ? » de Relations (Fanny, 18/12) : vue, oui, non, erreur {code}, « Réessayer ».
    ...(['shown', 'yes', 'no', 'error', 'retry'] as const).map((a) => `relations_auto_confirm_${a}` as const),
    // « Pourquoi cette pause ? » de la sheet d'un suivi en pause, déplié (Fanny, 18/12).
    'follow_pause_why_open',
    'onboarding_finished',
    'onboarding_skipped_member',
    'onboarding_position_overlay_view',
    'onboarding_position_timeout',
    'onboarding_page_time',
    'support_open',
    'visit_country',
    'app_view_desktop',
    'app_view_mobile',
    'home_feed_collapse',
    'home_feed_expand',
    'rail_home_click',
    'rail_feed_click',
    'rail_about_click',
    'rail_about_privacy_click',
    'rail_about_legal_click',
    'rail_about_source_click',
    'rail_about_changelog_click',
    'rail_about_contact_click',
    'settings_about_privacy_click',
    'settings_about_legal_click',
    'settings_about_source_click',
    'settings_about_changelog_click',
    'settings_about_contact_click',
    'rail_donate_click',
    'settings_donate_click',
    // Inviter son réseau (10/12) : `invite_post_error` et
    // `invite_image_error` portent `{code}` ; jamais le texte du post ni l'adresse de la photo.
    'invite_banner_click',
    'invite_banner_dismiss',
    'invite_settings_click',
    'rail_invite_click',
    'invite_mecard_click',
    'invite_choice_community_click',
    'invite_choice_sub_click',
    'invite_post_success_bluesky',
    'invite_post_success_mastodon',
    'invite_post_error',
    'invite_image_removed',
    'invite_image_error',
    'invite_native_share_click',
    'invite_native_share_done',
    'invite_copy_click',
    'invite_image_download_click',
    'invite_linkedin_click',
    'invite_x_click',
    'invite_sheet_cancel',
    'landing_via_invitation',
    'donate_sheet_open',
    'donate_platform_click',
    'donate_sheet_cancel',
    'donate_badge_contact_click',
    'donate_close_click',
    'donate_close_escape',
    // Les liens vers les pages sans compte (26/11), par page d'origine.
    'landing_donate_click',
    'landing_privacy_click',
    'landing_legal_click',
    'discover_donate_click',
    'discover_privacy_click',
    'discover_legal_click',
    // Le tutoriel (10/12 ; TIP_IDS, HOWTO_SECTIONS) : par astuce, la bulle
    // affichée, « Compris » / « Suivant » / ✕, « Passer les astuces » ; l'interrupteur des Réglages (la valeur
    // posée sur l'appareil) ; les entrées de la page « Comment ça marche », « Revoir les astuces », ses liens « → ».
    ...TIP_IDS.flatMap((a) => TIP_EVENT_KINDS.map((b) => `tip_${a}_${b}` as const)),
    // Mobile (11/12) : « Suivant » de la dernière astuce d'un écran, qui ouvre l'onglet suivant (carte → Feed → Relations).
    ...TIP_HANDOFF_EVENTS,
    'settings_tutorial_on',
    'settings_tutorial_off',
    // Le mode expert de la carte (Fanny, 18/12) : l'interrupteur des Réglages (la valeur posée sur
    // l'appareil) ; la carte affichée en mode expert, une fois par visite.
    'settings_map_expert_on',
    'settings_map_expert_off',
    'map_expert_view',
    'settings_howto_open',
    'rail_about_howto_click',
    'landing_howto_click',
    'discover_howto_click',
    'howto_replay_tips_click',
    ...HOWTO_SECTIONS.map((a) => `howto_${a}_click` as const),
    // Avis des beta testeurs (13/11, questionnaire du designer le 20/11 ; BETA_SURVEY_EVENTS, SURVEY_STEPS) :
    // exception assumée à « jamais de texte saisi » — les réponses en données, les textes libres et l'e-mail tels quels.
    'beta_survey_open_settings',
    'beta_survey_open_rail',
    'beta_survey_open_banner',
    'beta_survey_banner_view',
    'beta_survey_banner_close',
    'beta_survey_context_sent',
    'beta_survey_experience_sent',
    // Les quatre curseurs dans une partie à eux (Fanny, 17/12).
    'beta_survey_rating_sent',
    'beta_survey_trust_sent',
    'beta_survey_future_sent',
    'beta_survey_close',
    // « Explorer incognito », la carte sans compte (`/discover`, 16/11) : la fiche publique, l'échelle et
    // la vue, la recherche (communautés, sous-communautés, personnes morales), « Calculer ma position → » par
    // endroit, les erreurs et « Réessayer ».
    'discover_sheet_open',
    'discover_sub_open',
    'discover_parent_open',
    'discover_sheet_close',
    ...MAP_LEVEL_NAMES.map((a) => `discover_level_${a}` as const),
    'discover_cluster_soon_click',
    ...MAP_VIEW_NAMES.map((a) => `discover_view_${a}_click` as const),
    'discover_list_see_map_click',
    'discover_search_open',
    'discover_search_query',
    'discover_search_no_result',
    'discover_search_community_open',
    'discover_search_sub_open',
    'discover_search_account_open',
    'discover_account_focus',
    'discover_account_missing',
    'discover_position_bottom_click',
    'discover_position_sheet_click',
    'discover_position_panel_click',
    'discover_load_error',
    'discover_load_retry',
    'discover_list_error',
    'discover_list_retry',
    'discover_sheet_error',
    'discover_sheet_retry',
    'discover_search_error',
    'discover_search_retry',
    // La carte de profil sans compte et le switch clair / sombre de la page (16/11).
    'discover_profile_open',
    'discover_profile_join_click',
    'discover_profile_close',
    'discover_profile_error',
    'discover_profile_retry',
    'discover_theme_dark_click',
    'discover_theme_light_click',
    // Le feed des organisations sur `/discover` (22/12) : la bascule « Carte / Feed » (mobile), un post ouvert
    // sur son réseau, la fin de la liste ; ♡, ↻, 💬 et le signet, qui ouvrent « Rejoignez GPS.social » ; la suite.
    'discover_feed_open',
    'discover_feed_map_click',
    'discover_feed_post_open',
    'discover_feed_end_reached',
    'discover_feed_like_click',
    'discover_feed_repost_click',
    'discover_feed_reply_click',
    'discover_feed_bookmark_click',
    'discover_feed_join_click',
    'discover_feed_join_close',
    'discover_feed_end_join_click',
    'discover_feed_empty',
    'discover_feed_load_error',
    'discover_feed_load_retry',
    // Filtrer par plateforme (22/12), les noms du feed de l'app sous `discover_` : le rond ouvert, une case, rien à
    // montrer, « Voir tous les posts ».
    'discover_feed_filter_networks_open',
    ...(['bluesky', 'mastodon'] as const).flatMap((n) => [`discover_feed_filter_network_${n}_on` as const, `discover_feed_filter_network_${n}_off` as const]),
    'discover_feed_filter_networks_empty',
    'discover_feed_filter_networks_reset',
    // Desktop (22/12) : la carte suit la lecture du feed — « Suivre la lecture » rallumé / éteint, la flèche au bord
    // vers l'organisation du post lu.
    'discover_feed_follow_on',
    'discover_feed_follow_off',
    'discover_feed_author_arrow_click',
    'error_shown',
    'app_sync_progress_view',
    'app_sync_progress_close',
    'app_sync_done_view',
    'app_sync_done_relations_click',
    'app_sync_done_close',
    'app_sync_error_view',
    'app_sync_error_reconnect_click',
    'app_sync_error_close',
    'app_connection_error',
    'app_connection_retry',
    'app_connection_back',
    // Rattacher ici un compte déjà pris par un autre profil (Fanny, 08/12 ; ETAT_transfert_compte.md) :
    // la proposition vue (une fois), rattaché (l'autre profil supprimé ou gardé), « Annuler », les deux
    // refus, puis l'écran « reprendre vos choix » (validé, `changed` = choix modifiés ; « Plus tard »).
    'account_transfer_offer_view',
    'account_transfer_confirm_profile_deleted',
    'account_transfer_confirm_profile_kept',
    'account_transfer_cancel',
    'account_transfer_error_job_running',
    'account_transfer_error_expired',
    'account_transfer_choices_validate',
    'account_transfer_choices_later',
    'app_archive_pick_click',
    'app_archive_consent_accept',
    'app_archive_consent_decline',
    'app_archive_import_success',
    'app_archive_import_error',
    'app_archive_retry',
    'app_archive_error_back',
    'relations_archive_banner_click',
    'relations_archive_banner_close',
    'settings_archive_twitter_open',
    'settings_archive_linkedin_open',
    // Supprimer mon archive (Fanny, 08/12) : la sheet de confirmation, le réseau dans le nom ; `_error` {code}.
    'settings_archive_twitter_delete_open',
    'settings_archive_twitter_delete_confirm',
    'settings_archive_twitter_delete_retry',
    'settings_archive_twitter_delete_error',
    'settings_archive_twitter_delete_cancel',
    'settings_archive_linkedin_delete_open',
    'settings_archive_linkedin_delete_confirm',
    'settings_archive_linkedin_delete_retry',
    'settings_archive_linkedin_delete_error',
    'settings_archive_linkedin_delete_cancel',
    ...MY_NETWORK_TABS.map((a) => `relations_tab_${a}_click` as const),
    ...MY_NETWORK_TABS.map((a) => `relations_${a}_time` as const),
    ...MY_NETWORK_TABS.map((a) => `relations_${a}_depth` as const),
    'relations_page_time',
    'relations_followers_community_clear',
    'relations_followers_communities_toggle',
    // Desktop, DK5 (06/11) : Relations dans le panneau, la carte et sa modale « Vos relations dans <nom> ».
    'relations_map_community_open',
    'relations_map_sub_open',
    'relations_followers_community_open',
    'relations_modal_see_all_click',
    'relations_modal_close',
    'relations_selection_start',
    'relations_selection_all',
    'relations_selection_cancel',
    'relations_unreachable_open',
    'relations_recent_more_click',
    'relations_settings_click',
    'relations_job_open',
    'relations_job_continue',
    'relations_job_close',
    'relations_load_error',
    'relations_load_retry',
    'relations_load_more_error',
    'relations_load_more_retry',
    'profile_unfollow_cancel',
    'profile_unfollow_retry',
    'relations_follow_click',
    'relations_follow_retry_click',
    'relations_connect_network_click',
    'relations_reconnect_click',
    'relations_profile_open',
    'relations_follow_job_end',
    'relations_followers_community_filter',
    // Filtrer par plateforme dans Relations (Fanny, 18/12) : les mêmes que le feed, X au lieu de YouTube.
    'relations_filter_networks_open',
    ...(['x', 'bluesky', 'mastodon'] as const).flatMap((n) => [`relations_filter_network_${n}_on` as const, `relations_filter_network_${n}_off` as const]),
    'relations_filter_networks_empty',
    'relations_filter_networks_reset',
    'profile_unfollow_click',
    'relations_unfollow_job_end',
    'feed_like_click',
    'feed_repost_click',
    'feed_unlike_click',
    'feed_unrepost_click',
    'feed_action_error',
    'feed_action_connect_click',
    'feed_action_reconnect_click',
    // Signets (26/11) : posé / retiré quand la route a dit oui, un par cible (`network`, YouTube
    // compris) ; l'échec, son « Réessayer », « Reconnecter … » de la sheet « gardé sur GPS.social ».
    'feed_bookmark_click',
    'feed_unbookmark_click',
    'feed_bookmark_error',
    'feed_bookmark_retry',
    'feed_bookmark_reconnect_click',
    // Réponses d'un post (26/11) : le 💬 qui ouvre la sheet, une réponse envoyée (un par réseau qui a
    // dit oui), son échec, « Reconnecter … » de la sheet. Jamais le texte.
    'feed_replies_open',
    'feed_reply_send',
    'feed_reply_error',
    'feed_reply_reconnect_click',
    // La suite (26/11) : ♡ sur une réponse (quand le réseau a dit oui) et son échec, la ligne
    // d'avant-goût qui déplie les réponses, les pastilles de tri.
    'feed_reply_like_click',
    'feed_reply_unlike_click',
    'feed_reply_like_error',
    'feed_replies_teaser_click',
    'feed_replies_sort_recent_click',
    'feed_replies_sort_liked_click',
    // Supprimer une de ses réponses (Fanny, 27/11) : le réseau a dit oui, l'échec, la confirmation fermée.
    'feed_reply_delete_click',
    'feed_reply_delete_error',
    'feed_reply_delete_cancel',
    'feed_profile_open',
    'feed_follow_click',
    'feed_follow_connect_click',
    'feed_follow_reconnect_click',
    'feed_consent_sheet_view',
    'feed_consent_sheet_continue',
    'feed_report_open',
    'feed_report_submit',
    'feed_video_open',
    // La vidéo lancée au tap dans le feed, un nom par réseau ; puis son échec (17/11).
    'feed_video_play_youtube',
    'feed_video_play_bluesky',
    'feed_video_play_mastodon',
    'feed_video_play_error',
    'feed_post_open',
    'feed_quote_open',
    'feed_quote_unavailable_open',
    'search_open',
    'search_query',
    ...SEARCH_LISTS.map((a) => `search_list_${a}_click` as const),
    'search_account_open',
    'search_community_open',
    'search_no_result',
    'search_clear_click',
    'search_explore_map_click',
    'search_map_marker_open',
    'search_map_arrow_click',
    'search_close_click',
    'search_close_escape',
    'search_load_error',
    'search_load_retry',
    'search_load_more_error',
    'search_load_more_retry',
    ...SEARCH_LISTS.map((a) => `search_${a}_depth` as const),
    'search_page_time',
    'search_follow_click',
    'search_quota_search_reached',
    'search_quota_profile_reached',
    // La page du champ vide (Fanny, 07/12) : ma communauté, une sous-communauté, une personne
    // d'« À découvrir », « Tout voir › », le repli « Les plus suivis » affiché, une de ses personnes.
    'search_home_community_open',
    'search_home_sub_open',
    'search_home_relevant_open',
    'search_home_relevant_see_all_click',
    'search_home_popular_shown',
    'search_home_popular_open',
    'map_community_open',
    ...MAP_LEVEL_NAMES.map((a) => `map_level_${a}` as const),
    'map_localize_click',
    ...MAP_VIEW_NAMES.map((a) => `map_view_${a}_click` as const),
    ...MAP_VIEW_NAMES.map((a) => `map_view_${a}_time` as const),
    'map_cluster_soon_click',
    'map_load_error',
    'map_load_retry',
    'map_lasso_open',
    'map_lasso_select_all',
    'map_lasso_deselect_all',
    'map_lasso_account_check',
    'map_lasso_account_uncheck',
    'map_lasso_account_open',
    // Une ligne « Organisation » du « @ » touchée, à la place de map_lasso_account_open (Fanny, 08/12).
    'map_lasso_organisation_open',
    'map_lasso_empty',
    'map_lasso_no_network',
    'map_lasso_follow_all_click',
    'map_lasso_follow_some_click',
    'map_discover_position_click',
    'map_lasso_cancel',
    // La sheet baissée par ⌄ (la sélection gardée), puis rouverte par la barre (05/11).
    'map_lasso_collapse',
    'map_lasso_expand',
    'map_lasso_error',
    'map_lasso_retry',
    'map_lasso_connect_click',
    'map_list_see_map_click',
    // La vue Liste desktop en mosaïque (09/11, DK10) : une tuile qui ouvre sa communauté (L3), une
    // autre communauté choisie dans la bande, le retour à la mosaïque (✕, Échap ou un clic à côté).
    'map_list_tile_open',
    'map_list_band_switch',
    'map_list_mosaic_back',
    // Voir sur la carte depuis une carte de profil (04/11) : la carte arrivée sur le compte,
    // ou sans lui (version changée, plus de position), puis un tap sur sa balise
    'map_account_focus',
    'map_account_missing',
    'map_account_marker_open',
    'map_profile_arrow_click',
    // « Vous » touché (03/12) : la carte « Vous êtes ici », puis sa communauté (sa fiche) ou « Voir mes relations ».
    'map_me_open',
    'map_me_community_click',
    // La carte détaillée (04/12) : ma sous-communauté, une communauté de « Où sont les comptes que vous
    // suivez », une de « Où sont vos followers » — chacune ouvre sa fiche.
    'map_me_sub_click',
    'map_me_following_community_click',
    'map_me_followers_community_click',
    'map_me_relations_click',
    // Desktop DK4 : la flèche au bord vers l’auteur du post lu, hors de l’écran (la carte glisse vers lui).
    'map_author_arrow_click',
    // Desktop DK4 : « Suivre la lecture » allumé / éteint (la carte glisse vers l’auteur du post lu).
    'home_feed_follow_on',
    'home_feed_follow_off',
    'map_list_error',
    'map_list_retry',
    'map_list_depth',
    'community_page_time',
    'community_sheet_open',
    'community_sheet_close',
    'community_sub_open',
    'community_parent_open',
    'community_post_open',
    'community_feed_click',
    'community_map_click',
    'settings_unlink_open',
    'settings_unlink_confirm',
    'settings_unlink_error',
    'settings_unlink_retry',
    'settings_unlink_cancel',
    ...SETTINGS_TOGGLE_EVENT_NAMES.flatMap((a) => (['on', 'off', 'error', 'retry'] as const).map((b) => `settings_${a}_${b}` as const)),
    'settings_autoreconnect_stop_choice',
    'settings_feed_posts_remove_open',
    'settings_feed_posts_remove_confirm',
    'settings_feed_posts_remove_cancel',
    'settings_newsletter_email_open',
    'settings_newsletter_email_cancel',
    'settings_data_export_open',
    'settings_data_export_sent',
    'settings_data_export_error',
    'settings_data_export_retry',
    'settings_data_export_cancel',
    'settings_language_change',
    'settings_theme_change',
    'settings_logout_click',
    'settings_delete_open',
    'settings_delete_confirm',
    'settings_delete_error',
    'settings_delete_retry',
    'settings_delete_cancel',
    'support_request_sent',
    'settings_consent_open',
    'settings_personalized_support_open',
    'settings_newsletters_open',
    'settings_identity_open',
    'settings_identity_name_change',
    'settings_identity_photo_change',
    'settings_identity_separate_on',
    'settings_identity_separate_off',
    'settings_identity_error',
    'settings_identity_retry',
    // Votre historique (13/11, H1) : la ligne des Réglages, un nom par filtre, le dépli d'un
    // groupe, l'ouverture d'un post, « Réessayer » ; le temps : settings_page_time ; erreurs : error_shown.
    'settings_history_open',
    'settings_nav_history_click',
    'history_filter_all_click',
    'history_filter_consents_click',
    'history_filter_follows_click',
    'history_filter_posts_click',
    'history_filter_accounts_click',
    'history_filter_reports_click',
    'history_group_open',
    'history_post_open_click',
    'history_load_retry',
    // Mes signets (26/11) : la ligne de « Mes données », l'entrée du menu desktop, ouvrir un post,
    // retirer un signet, « Envoyer sur … », « Réessayer » de la page ; erreurs : error_shown.
    'settings_bookmarks_open',
    'settings_nav_bookmarks_click',
    'settings_bookmark_open_click',
    'settings_bookmark_remove_click',
    'settings_bookmark_remove_error',
    'settings_bookmarks_send_click',
    'settings_bookmarks_load_retry',
    'settings_nav_networks_click',
    'settings_nav_data_click',
    'settings_nav_account_click',
    'settings_nav_about_click',
    'settings_page_time',
    'feed_page_time',
    ...FEED_TABS.map((a) => `feed_tab_${a}_click` as const),
    'feed_new_posts_click',
    ...FEED_TABS.map((a) => `feed_end_to_${a}_click` as const),
    'feed_back_to_top_click',
    'feed_empty_global_click',
    // L'interrupteur « Vérifiés » (Fanny, 08/12) : allumé, éteint (aussi par « Voir tous les posts »),
    // et la liste filtrée vide affichée ; pendant qu'il est allumé, `verified: true` va avec `viewing`.
    'feed_filter_verified_on',
    'feed_filter_verified_off',
    'feed_filter_verified_empty',
    // Filtrer par plateforme (Fanny, 18/12) : le rond touché (la sheet ouverte), chaque case cochée ou
    // décochée, la liste filtrée vide affichée, « Voir tous les posts » ; pendant qu'une plateforme est
    // décochée, `viewing_networks` (les cochées, `bluesky,mastodon`) va avec `viewing`.
    'feed_filter_networks_open',
    ...(['bluesky', 'mastodon', 'youtube'] as const).flatMap((n) => [`feed_filter_network_${n}_on` as const, `feed_filter_network_${n}_off` as const]),
    'feed_filter_networks_empty',
    'feed_filter_networks_reset',
    'feed_load_error',
    'feed_load_retry',
    'feed_action_retry',
    'feed_action_cancel',
    'feed_report_error',
    'feed_report_retry',
    'feed_report_cancel',
    // Publier un post, bouton + (04/11) : jamais le texte ni les images.
    'feed_compose_open',
    'feed_compose_publish',
    'feed_compose_error',
    'feed_compose_retry',
    'feed_compose_cancel',
    'feed_compose_post_open',
    // Partager une vidéo YouTube (10/12) : la sheet Publier ouverte par « Partager » envoie ces noms
    // à la place de feed_compose_* ; jamais l'adresse ni le texte. `{source}` : VideoShareSource.
    'feed_video_share_open',
    'feed_video_share_publish',
    'feed_video_share_error',
    'feed_video_share_retry',
    'feed_video_share_cancel',
    'feed_video_share_post_open',
    'feed_video_share_connect_click',
    'feed_consent_sheet_error',
    'feed_consent_sheet_retry',
    'feed_consent_sheet_dismiss',
    ...FEED_TABS.map((a) => `feed_${a}_depth` as const),
    ...FEED_TABS.map((a) => `feed_${a}_time` as const),
    'profile_follow_retry',
    ...FEED_TABS.map((a) => `feed_end_${a}_reached` as const),
    'feed_end_exit',
    'profile_card_open',
    // Le badge « Certifié » / « Vérifié » touché, qui ouvre sa sheet (Fanny, 07/12) ; `{source}` : BadgeSource.
    'badge_certified_open',
    'badge_verified_open',
    'profile_account_open',
    'profile_community_open',
    'profile_sub_community_open',
    'profile_last_post_open',
    'profile_channel_about_more',
    'profile_map_click',
    'profile_back_to_feed_click',
    'profile_back_to_fiche_click',
    'profile_back_to_list_click',
    'profile_back_to_relations_click',
    'profile_back_to_search_click',
    // Relations en commun (16/11) : la case « Communs » ouvre la liste.
    'profile_common_open',
    'profile_common_account_open',
    'profile_back_to_common_click',
    'profile_common_back_click',
    'profile_common_load_error',
    'profile_common_load_retry',
    'profile_common_load_more_error',
    'profile_common_load_more_retry',
    'profile_common_quota_reached',
    'community_back_to_fiche_click',
    'community_back_to_profile_click',
    'community_back_to_search_click',
    'community_back_to_relations_click',
    'community_subcommunities_more_click',
    'community_subcommunities_less_click',
    'settings_consent_cnrs_lab_click',
    'settings_consent_why_click',
    // Le temps d'attente de la carte et des feeds (02/12), une tranche par nom : `perf_<écran>_ready_<tranche>`.
    ...PERF_SCREENS.flatMap((a) => PERF_READY_RANGES.map((b) => `perf_${a}_ready_${b}` as const)),
  ] as const;
}

/**
 * Le temps d'attente d'un écran (02/12, useReadyTime) : de son ouverture dans l'app à son premier
 * affichage utile — la carte dessinée, les premiers posts, la fiche d'une communauté ou d'une
 * sous-communauté lue, la carte de profil lue. Une tranche par nom (lisible dans la liste d'Umami), le
 * temps exact dans `ms`.
 */
const PERF_SCREENS = ['map', 'feed', 'community', 'sub_community', 'profile'] as const;
export type PerfScreen = (typeof PERF_SCREENS)[number];
const PERF_READY_RANGES = ['under_2s', '2_5s', 'over_5s'] as const;
type PerfReadyRange = (typeof PERF_READY_RANGES)[number];

export function perfReadyRange(ms: number): PerfReadyRange {
  if (ms < 2000) return 'under_2s';
  if (ms < 5000) return '2_5s';
  return 'over_5s';
}

/** Réglages : le toggle concerné — un consentement (`feed` : « Mes posts dans les feeds »), le nom sur le graphe, la reconnexion automatique. */
export type SettingsToggle = ConsentType | 'graph_name' | 'automatic_reconnect';

/** Le nom de chaque toggle dans ses événements (30/10 : un nom par toggle, lisible dans Umami sans ouvrir les données). */
export const SETTINGS_TOGGLE_NAMES = {
  graph_name: 'graph_visibility',
  automatic_reconnect: 'autoreconnect',
  feed: 'feed_posts',
  research_participation: 'cnrs_consent',
  bluesky_dm: 'bluesky_dm',
  mastodon_dm: 'mastodon_dm',
  email_newsletter: 'newsletter_gps',
  oep_newsletter: 'newsletter_oep',
  personalized_support: 'personalized_support',
} as const satisfies Record<SettingsToggle, string>;

type SettingsToggleName = (typeof SETTINGS_TOGGLE_NAMES)[SettingsToggle];
const SETTINGS_TOGGLE_EVENT_NAMES = Object.values(SETTINGS_TOGGLE_NAMES);

/**
 * Les réseaux de l'écran du choix (`onboarding_network_<id>_click`) : tous ceux d'`ONBOARDING_NETWORKS`
 * (`satisfies` refuse un oubli ou un intrus ; la liste elle-même n'est pas importée, elle tire les icônes).
 */
const ONBOARDING_NETWORK_EVENT_IDS = Object.keys({
  mastodon: true,
  fediverse: true,
  bluesky: true,
  eurosky: true,
  youtube: true,
  twitter: true,
  linkedin: true,
} satisfies Record<OnboardingNetworkId, true>) as OnboardingNetworkId[];

/**
 * L'écran d'où vient une carte de profil (`profile_card_open`, `profile_account_open`,
 * `profile_last_post_open`, `profile_unfollow_click`) : `community` = la fiche d'une communauté,
 * `map` = la carte des communautés (son « @ », 30/10 ; avant : `community`).
 */
export type ProfileSource = 'relations' | 'feed' | 'search' | 'community' | 'map';

/** Où « Partager » une vidéo a été touché (10/12) : le feed, le dernier post d'une carte de profil, la fiche d'un post. */
export type VideoShareSource = 'feed' | 'profile' | 'post';
/** D'où vient le badge touché (07/12) : une carte de post, une ligne de Relations, une ligne de la recherche, une carte de profil. */
export type BadgeSource = 'feed' | 'relations' | 'search' | 'profile' | 'community' | 'discover';
export type UnfollowSource = ProfileSource;

/** Feeds : la pastille ouverte, ou le feed visé en fin de liste. */
export const FEED_TABS = ['personal', 'global', 'community'] as const;
export type FeedTab = (typeof FEED_TABS)[number];

/** Feeds : comment on quitte le bout d'un feed (`feed_end_exit`, useFeedEnd). */
export type FeedEndExit = 'next' | 'back_to_top' | 'tab' | 'new_posts' | 'scroll_up' | 'leave';

/** Les événements du temps passé, un par écran mesuré. */
export type PageTimeEvent =
  | 'settings_page_time'
  | 'feed_page_time'
  | 'relations_page_time'
  | 'community_page_time'
  | 'search_page_time'
  | 'onboarding_page_time';

/** Onboarding : les réseaux à saisie (une sheet de l'écran du choix du réseau). */
const ONBOARDING_CARD_NETWORK_IDS = ['mastodon', 'fediverse', 'bluesky', 'eurosky'] as const;
export type OnboardingCardNetworkId = (typeof ONBOARDING_CARD_NETWORK_IDS)[number];
/** Onboarding : l'écran des cartes « Importer », « Ajouter un réseau », « Continuer » — « compte connecté » ou la page d'import. */
const ONBOARDING_ACTIONS_SCREENS = ['connected', 'upload'] as const;
export type OnboardingActionsScreen = (typeof ONBOARDING_ACTIONS_SCREENS)[number];

/** Carte des communautés : l'échelle (`map_level_<échelle>`) et la vue (`map_view_<vue>_click`). */
const MAP_LEVEL_NAMES = ['map', 'cluster', 'network'] as const;
export type MapLevelName = (typeof MAP_LEVEL_NAMES)[number];
const MAP_VIEW_NAMES = ['map', 'list'] as const;
export type MapViewName = (typeof MAP_VIEW_NAMES)[number];

export type UmamiEventData = {
  network?: 'twitter' | 'linkedin' | 'bluesky' | 'mastodon' | 'youtube' | OnboardingNetworkId;
  /** Onboarding : pourquoi une saisie de réseau (pseudo, instance) n'a pas abouti. */
  error?: StartConnectionError | 'not_wired';
  code?: ErrorCode;
  sources?: number;
  contacts?: number;
  tab?: MyNetworkTab;
  /**
   * Relations : d'où part le suivi. Carte : ce qui a changé l'échelle (bouton ou zoom). « Ne plus
   * suivre » (U3, 21/10) : l'écran de la carte de profil. Badge (07/12, 08/12) : là où il est touché.
   */
  source?: 'row' | 'profile' | 'selection' | 'button' | 'zoom' | UnfollowSource | BadgeSource | VideoShareSource;
  state?: FollowJobState;
  /**
   * `none` : « Ne plus suivre » d'une personne suivie par l'archive X seule (aucun réseau visé).
   * Sheet de fin de récupération de l'app (`app_sync_*`, 03/11) : les réseaux récupérés
   * (`syncUmamiNetworks` : `both` pour Bluesky + Mastodon, sinon les noms joints par `_`).
   */
  networks?: 'bluesky' | 'mastodon' | 'both' | 'none' | AppSyncNetworks;
  back?: boolean;
  /** Sheet de consentement feed (F13) : à qui elle s'adresse. */
  member?: 'new' | 'existing';
  /**
   * Sheet de consentement feed (F13) : valeur enregistrée à « Continuer », et si le toggle a été bougé.
   * `account_transfer_choices_validate` (08/12) : `changed` = le nombre de choix modifiés.
   */
  value?: boolean;
  changed?: boolean | number;
  /** Signalement d'un post (F15 C2a) : le motif choisi. */
  reason?: FeedReportReason;
  /** Recherche : longueur de la saisie, nombre de comptes rendus, chip. */
  length?: number;
  /**
   * Recherche : la saisie elle-même, SEULEMENT dans `search_no_result` (Fanny, 18/12 : savoir ce qui ne
   * trouve rien du tout) et `discover_search_no_result` (Fanny, 22/12), 64 caractères au
   * plus ; jamais dans un autre événement.
   */
  query?: string;
  results?: number;
  list?: SearchList;
  /** Recherche : le résultat ouvert, et pour un compte pourquoi il est montrable. */
  kind?: 'account' | 'community' | 'unreachable' | 'instance_down';
  level?: SearchLevel | 'none';
  /** Carte (14/10) : la communauté dont la bulle est tapée. */
  community?: number;
  /** Carte (C4) : la vue choisie, carte ou liste. */
  view?: 'map' | 'list';
  /** Réglages : la newsletter dont la sheet de saisie de l'email s'ouvre. */
  setting?: SettingsToggle;
  /** Réglages : sheet d'arrêt de la reconnexion automatique, « Arrêter le suivi » ou « Garder activée » (et fermeture). */
  choice?: 'stop' | 'keep';
  /** Réglages › Mon nom et ma photo : le choix qui a échoué. */
  field?: 'name' | 'photo' | 'separate';
  /** Temps passé sur une page (`*_page_time`) : secondes visibles, et la tranche, lisible dans Umami. */
  seconds?: number;
  /** Le temps d'attente d'un écran (`perf_<écran>_ready_<tranche>`), en millisecondes. */
  ms?: number;
  range?: PageTimeRange | ListDepthRange;
  /** Feeds : le feed dont on quitte le bout (`feed_end_exit` ; `community` porte alors son numéro). */
  feed?: FeedTab;
  /**
   * Feeds : le feed regardé au moment de l'événement, joint à tout événement émis sur l'écran
   * (`setUmamiScreenData` ; 30/10). Sur une pastille, c'est celle qu'on quitte. Recherche : la liste
   * affichée, `home` sur la page du champ vide (07/12).
   */
  viewing?: FeedTab | MyNetworkTab | MapLevelName | 'list' | SearchList | 'home';
  viewing_community?: number;
  /**
   * Feeds, Relations (18/12) : les plateformes cochées (`bluesky,mastodon`) quand une plateforme est décochée,
   * jointes à `viewing` (pas `networks`, qui dit déjà autre chose sur d'autres événements).
   */
  viewing_networks?: string;
  /** Relations : le bloc « Communautés de vos followers » déplié (true) ou replié. */
  open?: boolean;
  /** Feeds, publier un post (04/11) : le nombre d'images jointes, jamais les images. */
  images?: number;
  /** Relations : d'où l'on rouvre la sheet du suivi — le cercle du titre, ou le bandeau. */
  from?: 'title' | 'banner' | 'map' | 'search' | 'link' | 'sheet' | 'list' | 'profile' | 'feed' | 'panel' | 'header' | 'stats';
  /** Carte des communautés : la sous-communauté (`C.k`) d'une fiche ouverte. */
  sub?: string;
  /** Carte : le « @ » — le nombre de comptes proposés (`contacts` = ceux qu'on suit). */
  total?: number;
  /** Feeds : le nombre de nouveaux posts du bandeau. */
  count?: number;
  /** Feeds : le nombre de posts de la liste dont on atteint le bout (`feed_end_<feed>_reached`). */
  posts?: number;
  /** Feeds, Relations : le rang de l'élément le plus bas vu (`*_depth`), et sa tranche dans `range`. */
  seen?: number;
  /** `error_shown` : la route de l'API qui a renvoyé l'erreur (chemin seul, identifiants en `:id`). */
  route?: string;
  /** Feeds : comment on quitte le bout de la liste (`feed_end_exit`). */
  via?: FeedEndExit;
  /** Réglages : la langue choisie. */
  locale?: (typeof locales)[number];
  /** Réglages : le thème choisi. */
  theme?: V3Theme;
  /** Avis des beta testeurs (`beta_survey_close`) : l'étape quittée avant son envoi, et la dernière question répondue (`none`). */
  step?: SurveyStepId;
  last_answered?: string;
};

declare global {
  interface Window {
    umami?: {
      track: {
        (event: string, data?: Record<string, unknown>): void;
        /** Forme fonction : la charge par défaut (site, url…) à compléter ou corriger. */
        (payload: (defaults: Record<string, unknown>) => Record<string, unknown>): void;
      };
    };
  }
}

/**
 * Données jointes à tout événement émis sur une page (Feeds : le feed regardé, `viewing`), posées
 * par l'écran. Liées au chemin de la page : un événement émis ailleurs ne les reçoit pas, même si
 * l'écran ne les a pas encore effacées. Le temps passé (`*_page_time`) ne les reçoit jamais : il
 * couvre toute la visite, pas un seul feed.
 */
let screenData: { path: string; data: UmamiEventData } | null = null;

export function setUmamiScreenData(data: UmamiEventData | null) {
  screenData = data ? { path: window.location.pathname, data } : null;
}

/**
 * L'accueil desktop (DK1) montre deux écrans sur la même page : la carte (`viewing` : `map` |
 * `cluster` | `network` | `list`) et, dans le panneau, le feed (`viewing` : `personal` | `global` |
 * `community`). Le feed du panneau pose ses données ici : les événements `feed_*` les reçoivent, les
 * autres reçoivent celles de la carte. Mêmes règles de chemin que `setUmamiScreenData`.
 */
let panelData: { path: string; data: UmamiEventData } | null = null;

export function setUmamiPanelData(data: UmamiEventData | null) {
  panelData = data ? { path: window.location.pathname, data } : null;
}

function withScreenData(path: string, event: UmamiEvent, data?: UmamiEventData): UmamiEventData | undefined {
  if (event.endsWith('_page_time')) return data;
  const slot = panelData && panelData.path === path && event.startsWith('feed_') ? panelData : screenData;
  if (!slot || slot.path !== path) return data;
  return { ...slot.data, ...data };
}

/** Sans effet si le script n'est pas chargé (bloqueur, hors ligne) : le clic ne doit jamais en dépendre. */
/** `/admin` (outil interne, sans événement : 03/11) réutilise des cartes du v3 qui en émettent. */
const ADMIN_PATH = /^\/(?:[a-z]{2}\/)?admin(?:\/|$)/;

export function trackUmami(event: UmamiEvent, data?: UmamiEventData) {
  try {
    if (ADMIN_PATH.test(window.location.pathname)) return;
    window.umami?.track(event, withScreenData(window.location.pathname, event, data));
  } catch {
    // Un échec de mesure ne concerne pas l'utilisateur.
  }
}

/**
 * Toute erreur affichée à la personne : `error_shown` `{code}` (04/11) — la page (adresse) et
 * ce qu'on regarde (`viewing`) suivent l'événement. Appelée par `ErrorReference`, par où tout écran v3
 * affiche son code (règle v3-erreurs-support), et par les rares erreurs montrées sans lui (la suite
 * d'une liste). Couvre les erreurs sans événement propre (une carte de profil illisible, un suivi
 * refusé…), avec la route de l'API en échec quand elle est connue (`route`). La même erreur sur la même page dans les 3 s (sous la modale et dans la modale) ne
 * compte qu'une fois ; les vitrines `/dev/…` ne mesurent rien.
 */
const ERROR_SHOWN_DEDUP_MS = 3000;
let lastErrorShown: { key: string; at: number } | null = null;

/**
 * La route de l'API qui a renvoyé l'erreur (04/11) : chaque appel en échec la note sous son
 * code (`rememberFailedRoute` : `apiRequest` et les quelques appels qui ne passent pas par lui) ;
 * `error_shown` l'emporte dans `route` si elle date de moins de 30 s. Le chemin seul — jamais ce
 * qui suit le `?` (la saisie de la recherche y est) — et tout segment qui ressemble à un
 * identifiant devient `:id`.
 */
const FAILED_ROUTE_MS = 30_000;
const failedRoutes = new Map<ErrorCode, { route: string; at: number }>();

function looksLikeId(segment: string): boolean {
  return /^\d+$/.test(segment) || /^[0-9a-f-]{16,}$/i.test(segment) || segment.length > 32 || /[:@%.]/.test(segment);
}

/** `/api/follow-jobs/9b1…?x=1` → `/api/follow-jobs/:id` ; null hors de `/api/`. */
export function apiRouteOf(url: string): string | null {
  try {
    const path = new URL(url, 'http://app.local').pathname;
    if (!path.startsWith('/api/')) return null;
    return path
      .split('/')
      .map((segment) => (segment && looksLikeId(segment) ? ':id' : segment))
      .join('/');
  } catch {
    return null;
  }
}

export function rememberFailedRoute(code: ErrorCode, url: string) {
  const route = apiRouteOf(url);
  if (route) failedRoutes.set(code, { route, at: Date.now() });
}

export function trackErrorShown(code: ErrorCode) {
  try {
    const path = window.location.pathname;
    if (path.includes('/dev/')) return;
    const key = `${path}:${code}`;
    const now = Date.now();
    if (lastErrorShown && lastErrorShown.key === key && now - lastErrorShown.at < ERROR_SHOWN_DEDUP_MS) return;
    lastErrorShown = { key, at: now };
  } catch {
    return;
  }
  const failed = failedRoutes.get(code);
  const route = failed && Date.now() - failed.at < FAILED_ROUTE_MS ? failed.route : undefined;
  trackUmami('error_shown', route ? { code, route } : { code });
}

/** Réglages : « Réessayer » de la modale d'erreur d'un toggle (`settings_<toggle>_retry`). */
export function trackSettingsToggleRetry(setting: SettingsToggle) {
  trackUmami(`settings_${SETTINGS_TOGGLE_NAMES[setting]}_retry`);
}

/**
 * Réglages : l'issue d'un toggle — `settings_<toggle>_on` / `_off` une fois enregistré par la route,
 * `settings_<toggle>_error` (avec le code) si elle refuse. Ex. `settings_cnrs_consent_on`.
 */
export function trackSettingsToggle(setting: SettingsToggle, value: boolean, result: { ok: true } | { ok: false; code: ErrorCode }) {
  const name = SETTINGS_TOGGLE_NAMES[setting];
  if (result.ok) trackUmami(`settings_${name}_${value ? 'on' : 'off'}`);
  else trackUmami(`settings_${name}_error`, { code: result.code });
}

/** Tranches de `*_page_time`, triées dans l'ordre alphabétique comme dans l'ordre du temps. */
export type PageTimeRange = '1_0-10s' | '2_10-30s' | '3_30s-1min' | '4_1-3min' | '5_3-10min' | '6_10min+';

export function pageTimeRange(seconds: number): PageTimeRange {
  if (seconds < 10) return '1_0-10s';
  if (seconds < 30) return '2_10-30s';
  if (seconds < 60) return '3_30s-1min';
  if (seconds < 180) return '4_1-3min';
  if (seconds < 600) return '5_3-10min';
  return '6_10min+';
}

/** Tranches de `*_depth` (le rang de l'élément le plus bas vu), triées comme le rang. */
export type ListDepthRange = '1_1-3' | '2_4-10' | '3_11-25' | '4_26-50' | '5_51-100' | '6_101+';

export function listDepthRange(seen: number): ListDepthRange {
  if (seen <= 3) return '1_1-3';
  if (seen <= 10) return '2_4-10';
  if (seen <= 25) return '3_11-25';
  if (seen <= 50) return '4_26-50';
  if (seen <= 100) return '5_51-100';
  return '6_101+';
}

/**
 * Un événement rattaché à une autre adresse que l'adresse courante : `*_page_time` part quand on quitte
 * la page, alors que l'URL du navigateur est déjà celle de la suivante.
 */
export function trackUmamiAt(url: string, event: UmamiEvent, data?: UmamiEventData) {
  try {
    window.umami?.track((defaults) => ({ ...defaults, url, name: event, data: withScreenData(url, event, data) }));
  } catch {
    // Un échec de mesure ne concerne pas l'utilisateur.
  }
}

/** Tous les noms de la liste fermée, gabarits dépliés. */
export function umamiEventNames(): readonly UmamiEvent[] {
  return umamiEventList();
}

let eventNameSet: ReadonlySet<string> | null = null;

/** Le relais d'Umami : un nom de la liste fermée, rien d'autre. */
export function isUmamiEventName(name: string): name is UmamiEvent {
  eventNameSet ??= new Set<string>(umamiEventList());
  return eventNameSet.has(name);
}
