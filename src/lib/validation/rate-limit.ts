import { NextResponse } from 'next/server';
import { ERROR_CACHE_CONTROL } from '@/lib/api-errors';

// Stratégie de rate limiting:
// - Endpoints publics: 10 req/5min par IP
// - Actions utilisateur standard: 10 req/5min par userId
// - Actions batch: 100 req/5min par userId
// - Endpoints sensibles (support): 3 req/5min par IP
// - Uploads: 5 req/5min par userId
// - Endpoints de lecture purs: pas de limite (skipRateLimit)

// Debug mode raises all rate limits to ~1000/min for local testing.
// MUST be false in production — it was previously hardcoded `true`, which
// globally neutered rate limiting (M7). Now opt-in via env, defaults to false.
const DEBUG_RATE_LIMIT: boolean = process.env.RATE_LIMIT_DEBUG === 'true';

/**
 * Routes dont la limite est coupée, le temps d'une campagne de tests e2e (Relations v3, 29/09/2026) :
 * `RATE_LIMIT_DISABLED_ENDPOINTS=/api/my_network,/api/sse,…` (clés de RATE_LIMIT_CONFIGS, séparées
 * par des virgules). Vide ou absente : rien ne change. Lue à chaque appel ; à RETIRER après la
 * campagne. Contrairement à RATE_LIMIT_DEBUG, ne touche que les routes nommées.
 */
const warnedDisabledEndpoints = new Set<string>();
export function isRateLimitDisabled(endpoint: string): boolean {
  const raw = process.env.RATE_LIMIT_DISABLED_ENDPOINTS;
  if (!raw) return false;
  const disabled = raw.split(',').map((s) => s.trim()).filter(Boolean).includes(endpoint);
  if (disabled && !warnedDisabledEndpoints.has(endpoint)) {
    warnedDisabledEndpoints.add(endpoint);
    console.warn(`[rate-limit] limite COUPÉE pour ${endpoint} (RATE_LIMIT_DISABLED_ENDPOINTS) — à retirer après les tests`);
  }
  return disabled;
}

// Configuration par endpoint
export interface RateLimitConfig {
  windowMs: number;      // Fenêtre de temps en millisecondes
  maxRequests: number;   // Nombre maximum de requêtes dans la fenêtre
  identifier: 'ip' | 'userId' | 'email' | 'custom'; // Type d'identifiant
  skipAuth?: boolean;    // Si true, applique le rate limit même sans auth
  message?: string;      // Message d'erreur personnalisé
}

// Configurations par défaut pour chaque endpoint
export const RATE_LIMIT_CONFIGS: Record<string, RateLimitConfig> = {
  // Endpoints publics
  '/api/auth/bluesky': {
    windowMs: 5 * 60 * 1000,  // 5 minutes
    maxRequests: 10,          // 10 tentatives de connexion
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many authentication attempts. Please try again later.'
  },
  '/api/auth/mastodon': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many authentication attempts. Please try again later.'
  },
  
  // Endpoints authentifiés
  '/api/support': {
    windowMs:  5 * 60 * 1000,      // 1 minute
    maxRequests: 3,           // 5 emails par minute
    identifier: 'ip',
    message: 'Too many support requests. Please wait before sending another message.'
  },
  // Mails réellement envoyés par /api/support, par adresse saisie (empreinte) et par jour UTC :
  // la limite par IP ci-dessus ne tient pas contre un envoi qui change d'IP (src/lib/supportMail.ts).
  '/api/support/mail-per-email': {
    windowMs: 24 * 60 * 60 * 1000,
    maxRequests: 5,
    identifier: 'custom',
    message: 'Too many support requests for this email address today.'
  },
  // Lue par les Réglages, leurs sous-pages et le feed à chaque visite, écrite à chaque bouton : à 10
  // le compte en prod atteignait la limite en testant (27/11, 429 → boutons grisés). GET et POST
  // partagent le compteur.
  '/api/newsletter/request': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  '/api/share': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,          // Permet plusieurs partages rapides
    identifier: 'userId'
  },
  '/api/upload': {
    windowMs: 5 * 60 * 1000,  // 5 minutes
    maxRequests: 5,           // 5 uploads par 5 minutes
    identifier: 'userId',
    message: 'Too many uploads. Please wait before uploading more files.'
  },
  '/api/upload/large-files': {
    windowMs: 5 * 60 * 1000, // 10 minutes
    maxRequests: 5,           // 3 gros uploads par 10 minutes
    identifier: 'userId',
    message: 'Too many large file uploads. Please wait before uploading more.'
  },
  '/api/connections/graph/user-network': {
    windowMs: 5 * 60 * 1000,  // 5 minutes
    maxRequests: 20,          // 20 requêtes par 5 minutes
    identifier: 'userId',
    message: 'Too many network requests. Please wait before fetching your network again.'
  },

  '/api/sse': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,          // Ouvertures par adresse ; les flux ouverts en même temps sont plafonnés à part (sseHub)
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many SSE connection attempts. Please wait before reconnecting.'
  },

  '/api/network-sync/status': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 150,         // Écran d'attente : un appel toutes les 3 s tient dans la fenêtre (100)
    identifier: 'userId',
    message: 'Too many status requests. Please wait before checking again.'
  },

  '/api/network-sync/changes': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Bandeau de fin de récupération : une lecture au départ du sync, une à la fin
    identifier: 'userId',
    message: 'Too many sync changes requests. Please wait before checking again.'
  },

  // Inviter son réseau (10/12) : les données à l'ouverture de la sheet ; l'image à chaque choix
  // « Ma communauté » / « Ma sous-communauté » (dessinée à la demande par next/og : plus serrée).
  '/api/invite': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId',
    message: 'Too many invite requests. Please wait before trying again.'
  },
  '/api/invite/image': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    identifier: 'userId',
    message: 'Too many invite image requests. Please wait before trying again.'
  },

  '/api/onboarding/results': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Résultat : affichage et rechargements ; le calcul peut coûter (grosse archive X)
    identifier: 'userId',
    message: 'Too many results requests. Please wait before checking again.'
  },

  // Feed : chaque action = 2 appels au réseau de la personne (Mastodon : 300 appels / 5 min par jeton)
  '/api/contents/like': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 100,
    identifier: 'userId',
    message: 'Too many likes. Please wait before liking again.'
  },

  '/api/contents/repost': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 100,
    identifier: 'userId',
    message: 'Too many reposts. Please wait before sharing again.'
  },

  // Signets (26/11) : un appel par réseau visé (le post et son jumeau), chacun 1 à 3 appels au
  // réseau de la personne ; comme ♡ ↻.
  '/api/contents/bookmark': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 100,
    identifier: 'userId',
    message: 'Too many bookmarks. Please wait before bookmarking again.'
  },

  // Réglages › Signets : la liste (20 par page, chaque post relu au réseau) et « Envoyer » (25 au
  // plus par appel) partagent ce compteur.
  '/api/contents/bookmarks': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many bookmark list requests. Please wait before trying again.'
  },

  // Feed, publier un post (bouton +, 04/11) : GET des limites à l'ouverture de la sheet, puis un
  // POST par réseau coché, et les « Réessayer ». Les quotas des réseaux restent les leurs.
  '/api/contents/post': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 40,
    identifier: 'userId',
    message: 'Too many posts. Please wait before publishing again.'
  },

  // Feed, les réponses d'un post (26/11) : une lecture à chaque ouverture de la sheet « Réponses »,
  // et une relecture après une réponse envoyée.
  '/api/contents/replies': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many reply reads. Please wait before trying again.'
  },

  // Feed, répondre (26/11) : un POST par réseau visé (le post et son jumeau), et les « Réessayer » ;
  // comme Publier. Les quotas des réseaux restent les leurs.
  '/api/contents/reply': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 40,
    identifier: 'userId',
    message: 'Too many replies. Please wait before replying again.'
  },

  // La fiche d'un post (27/11) : une lecture au réseau, sans jeton, à chaque ouverture.
  '/api/contents/post-view': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many post reads. Please wait before trying again.'
  },

  // Feed, supprimer une de ses réponses (27/11) : un POST par réseau, et les « Réessayer ».
  '/api/contents/reply/delete': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 40,
    identifier: 'userId',
    message: 'Too many reply deletions. Please wait before trying again.'
  },

  // Feed, signalement (F15 C2a) : un geste rare ; chaque premier envoi écrit une ligne et prévient
  // le support (mail, Telegram), la limite borne ce qu'une personne peut leur envoyer.
  '/api/contents/report': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId',
    message: 'Too many reports. Please wait before reporting again.'
  },

  // Feed, lecture : trois onglets, les pastilles de communauté, le tirer-pour-rafraîchir et le
  // retour sur l'écran ; le classement ne change que toutes les 5 min. Un appel = un appel au service.
  '/api/contents/feed': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many feed requests. Please wait before refreshing again.'
  },

  // Recherche v3 : un appel par saisie stabilisée (300 ms), par changement de chip et par page de
  // « Tous ». Le quota à la journée (100 recherches avec saisie) est à part : searchQuota (Redis).
  '/api/search': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many search requests. Please wait before searching again.'
  },

  // Carte d'une personne trouvée par la recherche (S8) : un appel par carte ouverte. Le quota à
  // la journée (500 cartes) est à part : searchQuota (Redis).
  // Sous-communauté d'une carte de profil (086) : un appel par carte ouverte (recherche, carte,
  // Relations, Feeds) ; pas de quota du jour (elle ne dit que ce que la carte montre déjà)
  '/api/search/sub-community': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many profile requests. Please wait before opening another profile.'
  },
  '/api/search/profile': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many profile requests. Please wait before opening another profile.'
  },

  // Fiche d'une communauté : un appel par fiche ouverte (elle lit le feed de la communauté)
  '/api/communities/card': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many community requests. Please wait before trying again.'
  },

  // Vue Liste de la carte (C4) : toutes les cartes en un appel, une fois par page de la carte
  '/api/communities/cards': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId',
    message: 'Too many community requests. Please wait before trying again.'
  },

  // Carte v3, échelle Carte : publique, une réponse par version du graphe, en cache chez nginx et
  // dans le navigateur ; seuls les ratés de cache arrivent ici
  '/api/graph/v3/communities': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },

  // Carte v3, échelle Réseau (C2) : le fond, public, une réponse par version (cache nginx et
  // navigateur) ; les tuiles, publiques, des dizaines par zoom ; les noms et ma position,
  // authentifiés, no-store (Redis 5 min) — une lecture par ouverture de la carte
  '/api/graph/v3/map/base': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Carte v3, échelle Clusters (C5) : publique, une réponse par version (cache nginx et navigateur)
  '/api/graph/v3/map/clusters': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },
  // « Explorer incognito » (/discover, la carte sans compte) : publiques, par IP (une adresse peut
  // cacher plusieurs personnes : des limites larges). Les noms et la vue Liste : une lecture par
  // visite ; la fiche : une par fiche ouverte ; la recherche : une par saisie (le champ attend la fin
  // de la frappe) ; la position : une par personne morale choisie.
  '/api/discover/names': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },
  '/api/discover/cards': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many community requests. Please wait before trying again.'
  },
  '/api/discover/card': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many community requests. Please wait before trying again.'
  },
  '/api/discover/search': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many search requests. Please wait before trying again.'
  },
  // La carte de profil sans compte (144) : un appel par carte ouverte (un nom, un compte influent).
  '/api/discover/profile': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many profile requests. Please wait before opening another profile.'
  },
  '/api/discover/account': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Le feed des organisations (22/12) : une lecture par visite, plus « Réessayer ».
  '/api/discover/feed': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many feed requests. Please wait before trying again.'
  },
  '/api/graph/v3/map/tiles': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 1200,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many map requests. Please wait before trying again.'
  },
  '/api/graph/v3/map/names': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  // « Voir sur la carte → » (04/11) : un appel par carte de profil ouverte (hors de la carte), un
  // à l'arrivée sur la carte ; comme la sous-communauté d'une carte, pas de quota du jour (la
  // position des comptes nommés sur la carte, rien de plus).
  '/api/graph/v3/map/account': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  '/api/graph/v3/map/me': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Desktop DK5 : la carte de Relations en pourcentages (une lecture à l'ouverture du panneau, puis
  // une par onglet, 123) et les points d'une communauté (un appel par modale « Vos relations dans
  // <nom> » ouverte).
  '/api/graph/v3/map/relations': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  '/api/graph/v3/map/relations/points': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Les lignes de la modale (128) : un appel par modale ouverte, comme ses points.
  '/api/graph/v3/map/relations/rows': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Les points de l'onglet ouvert de Relations (123) : un appel par onglet ouvert (l'écran garde ce
  // qu'il a lu par onglet).
  '/api/graph/v3/map/relations/tab-points': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },
  // Le « @ » de la carte (C3) : un appel par appui ; le quota du jour (30) est tenu à part (searchQuota).
  '/api/graph/v3/map/screen': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId',
    message: 'Too many map requests. Please wait before trying again.'
  },

  // Carte de profil (F8) : un appel par carte ouverte, depuis un post ou depuis Relations
  '/api/contents/author': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many profile requests. Please wait before opening another profile.'
  },

  '/api/contents/author-post': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,         // Un appel = un appel au service feed
    identifier: 'userId',
    message: 'Too many profile requests. Please wait before opening another profile.'
  },

  '/api/contents/community': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Feeds, à l'ouverture ; réponse en cache 10 min
    identifier: 'userId',
    message: 'Too many community requests. Please wait before fetching again.'
  },

  '/api/contents/communities': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Feeds, à l'ouverture ; liste du graphe en cache 1 h
    identifier: 'userId',
    message: 'Too many communities requests. Please wait before fetching again.'
  },

  '/api/follow-jobs': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Relations : suivre une ligne ou une sélection ; les cibles s'ajoutent au job en cours
    identifier: 'userId',
    message: 'Too many follow requests. Please wait before following again.'
  },

  // Bouton de dev des Réglages (DEV_CACHE_RESET=on) : quelques clics de suite, pas plus.
  '/api/dev/graph-cache-reset': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'userId'
  },
  // La porte de /umami (nginx auth_request, une fois par requête de l'interface d'Umami, qui
  // interroge son API en continu, Temps réel compris) : l'admin seul, une limite large.
  '/api/admin/check': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 3000,
    identifier: 'userId'
  },
  // Onglet « Feeds » de /admin : l'admin seul. Enregistrer : quelques réglages à la suite ;
  // l'aperçu coûte deux classements complets au service feed, qui n'en fait qu'un à la fois.
  '/api/admin/feed-settings': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId'
  },
  '/api/admin/feed-settings/preview': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    identifier: 'userId'
  },
  // L'aperçu en direct de l'onglet Feeds : relancé 1 s après chaque modification, un à la fois.
  '/api/admin/feed-settings/live': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 300,
    identifier: 'userId'
  },
  // La charge du service feed dans l'onglet Charge : relue toutes les 15 s tant que l'onglet est
  // visible (20 / 5 min par onglet ouvert), une lecture de Redis côté service.
  '/api/admin/feed-load': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId'
  },
  // Les courbes de la machine du feed (26/11) : lues au choix d'une période, puis toutes les minutes
  // tant que l'onglet est visible ; une requête regroupée dans la base du service.
  '/api/admin/feed-machine-history': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  // Les réponses en direct (27/11) : lues au choix d'une période, puis toutes les minutes tant que la
  // ligne est dépliée et l'onglet visible ; un MGET dans le Redis du service.
  '/api/admin/feed-replies-live': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  // « Recalculer maintenant » : un classement complet publié, l'admin seul.
  '/api/admin/feed-settings/recompute': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'userId'
  },
  // Onglet « La carte » de /admin (17/12) : l'admin seul, deux réglages.
  '/api/admin/map-settings': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId'
  },
  // Onglet « Noms » de /admin : l'admin seul, un nom à la fois (enregistrer, revenir).
  '/api/admin/community-names': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  '/api/admin/community-names/revert': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  // Page /admin/textes : l'admin seul, un geste à la fois (enregistrer, revenir) ;
  // une relecture enchaîne vite plusieurs dizaines de textes.
  '/api/admin/texts': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    identifier: 'userId'
  },
  '/api/admin/texts/revert': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  // « Exporter les avis » de l'onglet « Avis » de /admin : l'admin seul ; un rapport froid lit Umami
  // partie par partie (jusqu'à 300 appels), d'où une limite basse.
  '/api/admin/survey/export': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'userId'
  },
  // Onglet « Personnes morales » de /admin : l'admin seul. L'aperçu interroge Bluesky et les
  // instances Mastodon (relancé pour finir de vérifier) ; l'import écrit tout le fichier.
  '/api/admin/public-accounts/preview': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    identifier: 'userId'
  },
  // « Remplir une communauté » (10/12) : les plus gros comptes d'une communauté, lus dans le graphe en service.
  '/api/admin/public-accounts/community-top': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    identifier: 'userId'
  },
  // La carte de l'onglet : relue après chaque import, ou en choisissant un import du journal.
  '/api/admin/public-accounts/placed': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  // « Supprimer l'import » : un import à la fois, l'admin seul.
  '/api/admin/public-accounts/undo': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'userId'
  },
  // La liste des personnes morales : une page à chaque saisie dans la recherche (attente de 300 ms).
  '/api/admin/public-accounts/list': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 300,
    identifier: 'userId'
  },
  // « Retirer » : une personne morale à la fois, après confirmation.
  '/api/admin/public-accounts/remove': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId'
  },
  '/api/admin/public-accounts/import': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,
    identifier: 'userId'
  },
  '/api/unfollow': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,          // « Ne plus suivre » depuis une carte de profil, une personne à la fois, après confirmation (U3)
    identifier: 'userId',
    message: 'Too many unfollow requests. Please wait before unfollowing again.'
  },

  '/api/graph/followers-community-stats': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Relations (onglet Vous suit, à chaque ouverture) et /reconnect mobile ; réponse en cache 10 min
    identifier: 'userId',
    message: 'Too many community stats requests. Please wait before fetching again.'
  },

  '/api/stats/relations': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,          // Écran Relations : titre « Mes relations (133/332) », à l'ouverture, pendant un job de follow (≤ 1 / 15 s) et à sa fin
    identifier: 'userId',
    message: 'Too many relations counts requests. Please wait before fetching again.'
  },

  '/api/users/identity': {
    windowMs: 5 * 60 * 1000,
    // Réglages › Mon nom et ma photo : un POST par choix (nom, photo, « séparément »). Le défaut
    // (10 / 5 min) se toucherait en essayant quelques noms.
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many identity changes. Please wait before trying again.'
  },

  '/api/users/certifiers': {
    windowMs: 5 * 60 * 1000,
    // Choisir ses certificateurs (200, 21/12) : la liste à l'ouverture, puis un PUT par case cochée ou
    // décochée ; le défaut (10 / 5 min) se toucherait en décochant quelques émetteurs.
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many certifier changes. Please wait before trying again.'
  },

  '/api/users/history': {
    windowMs: 5 * 60 * 1000,
    // Réglages › Votre historique (H1) : une page de 30 entrées par appel, au défilement, à chaque
    // filtre ; le défaut (10 / 5 min) se toucherait en lisant un historique un peu long.
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many history requests. Please wait before loading more.'
  },

  '/api/users/history/group': {
    windowMs: 5 * 60 * 1000,
    // Le dépli d'un groupe (les comptes d'un job de suivi, 50 par appel).
    maxRequests: 120,
    identifier: 'userId',
    message: 'Too many history requests. Please wait before loading more.'
  },

  '/api/users/automatic-reconnect': {
    windowMs: 5 * 60 * 1000,
    // Sans entrée, la limite par défaut (10 / 5 min) : ouvrir trois fois les Réglages et basculer deux
    // fois le réglage suffisait presque, et un 429 à la lecture ouvre la modale d'erreur des Réglages
    // (relevé par la campagne e2e du 30/09, où le nettoyage est resté 4 min en 429). GET : Réglages,
    // écran « Reconnexion automatique ? » de l'onboarding ; POST : chaque bascule.
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many automatic reconnect requests. Please wait before trying again.'
  },

  // « Oui, continuer » de la question « on continue ? » de Relations (18/12) : un clic, et ses « Réessayer ».
  '/api/users/automatic-reconnect/confirm': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    identifier: 'userId',
    message: 'Too many automatic reconnect requests. Please wait before trying again.'
  },

  '/api/my_network': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 300,         // Écran Relations : quatre onglets chargés au scroll (pages de 50), rechargés à la fin d'un job
    identifier: 'userId',
    message: 'Too many network requests. Please wait before scrolling again.'
  },

  // Relations en commun (16/11) : une liste ouverte depuis la case « Communs » d'une carte, puis sa
  // suite au défilement (pages de 50). Elle dit qui suit qui : les premières pages comptent aussi
  // dans le quota du jour des cartes (searchQuota, 100), la limite de débit borne le reste.
  '/api/my_network/common': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    identifier: 'userId',
    message: 'Too many common relations requests. Please wait before opening another list.'
  },

  // Après un changement de consentement du nom sur le graphe : le cache des noms est vidé et sa
  // version change pour toute la carte. Un appel par bascule du réglage.
  '/api/graph/refresh-labels-cache': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    identifier: 'userId',
    message: 'Too many cache refresh requests. Please wait before trying again.'
  },

  // Relais d'Umami (`/api/op/api/send`), sans compte : les vues de page et les événements d'un
  // visiteur, une seconde en moyenne au plus sur la fenêtre. Au-delà, l'envoi est perdu (429).
  '/api/op/api/send': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 300,
    identifier: 'ip',
    skipAuth: true,
    message: 'Too many analytics events.'
  },

  // Configuration par défaut
  'default': {
    windowMs: 5 * 60 * 1000,
    maxRequests: 10,          // Limite généreuse par défaut
    identifier: 'userId'
  }
};

// Debug configuration with much higher limits
export const DEBUG_RATE_LIMIT_CONFIGS: Record<string, Partial<RateLimitConfig>> = {
  // Higher limits for all endpoints in debug mode
  'default': {
    windowMs: 1 * 60 * 1000,  // 1 minute
    maxRequests: 1000,        // Very high limit for testing
  },
  // You can override specific endpoints for debugging if needed
  '/api/support': {
    maxRequests: 100,         // Higher limit for testing support endpoints
  },
  '/api/upload': {
    maxRequests: 50,          // Higher limit for testing uploads
  },
  '/api/upload/large-files': {
    maxRequests: 20,          // Higher limit for testing large uploads
  }
};

/**
 * Les compteurs (V3-08, reste de M7) : dans Redis, partagés par les processus et gardés au
 * redémarrage — une fenêtre fixe par clé `rate:<endpoint>:<identifiant>:<n° de fenêtre>`, `INCR` puis
 * `PEXPIRE` de la durée de la fenêtre. Les clés `rate:bluesky:*` (quota Bluesky, partagées avec le
 * worker) ne sont jamais touchées : un endpoint commence toujours par `/`.
 *
 * Redis pas prêt ou trop lent (300 ms) : repli sur la mémoire du processus, plafonnée à
 * `MEMORY_STORE_MAX_KEYS` clés (les plus anciennes partent d'abord) — une adresse forgée par
 * requête ne peut plus la faire grossir sans fin.
 */
export const MEMORY_STORE_MAX_KEYS = 10_000;
const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

function sweepExpired(now: number) {
  for (const [key, value] of rateLimitStore.entries()) {
    if (now > value.resetTime) rateLimitStore.delete(key);
  }
}

// Nettoyage périodique du store (toutes les 5 minutes)
const sweepTimer = setInterval(() => sweepExpired(Date.now()), 5 * 60 * 1000);
sweepTimer.unref?.();

function countInMemory(key: string, windowMs: number, now: number): { count: number; resetTime: number } {
  const entry = rateLimitStore.get(key);
  if (entry && now <= entry.resetTime) {
    entry.count++;
    return entry;
  }
  if (entry) rateLimitStore.delete(key);
  if (rateLimitStore.size >= MEMORY_STORE_MAX_KEYS) {
    sweepExpired(now);
    // Toujours plein : les clés les plus anciennes (ordre d'insertion de la Map) partent.
    for (const oldest of rateLimitStore.keys()) {
      if (rateLimitStore.size < MEMORY_STORE_MAX_KEYS) break;
      rateLimitStore.delete(oldest);
    }
  }
  const fresh = { count: 1, resetTime: now + windowMs };
  rateLimitStore.set(key, fresh);
  return fresh;
}

function windowIndex(windowMs: number, now: number): number {
  return Math.floor(now / windowMs);
}

function redisKey(endpoint: string, identifierValue: string, windowMs: number, now: number): string {
  return `rate:${endpoint}:${identifierValue}:${windowIndex(windowMs, now)}`;
}

/**
 * Redis chargé à la première requête comptée, pas au chargement du module : les configurations
 * (`RATE_LIMIT_CONFIGS`) se lisent sans ouvrir de connexion. Toute erreur : null (la mémoire compte).
 */
async function sharedRedis() {
  return (await import('@/lib/redis')).redis;
}

async function countInRedis(key: string, windowMs: number): Promise<number | null> {
  try {
    const redis = await sharedRedis();
    return await redis.withReadyClient(async (client) => {
      const results = await client.multi().incr(key).pexpire(key, windowMs).exec();
      const count = results?.[0]?.[1];
      return typeof count === 'number' ? count : null;
    });
  } catch {
    return null;
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  retryAfter?: number;
  debugMode?: boolean; // Indicate if debug mode was applied
}

/**
 * Vérifie le rate limit pour une requête (compte la requête).
 */
export async function checkRateLimit(
  endpoint: string,
  identifierValue: string,
  customConfig?: Partial<RateLimitConfig>
): Promise<RateLimitResult> {
  if (isRateLimitDisabled(endpoint)) {
    return { allowed: true, remaining: Number.MAX_SAFE_INTEGER, resetTime: Date.now(), debugMode: DEBUG_RATE_LIMIT };
  }

  // Start with the default config for the endpoint
  let config = {
    ...(RATE_LIMIT_CONFIGS[endpoint] || RATE_LIMIT_CONFIGS.default),
    ...customConfig
  };
  
  // Apply debug configuration if debug mode is enabled
  if (DEBUG_RATE_LIMIT) {
    // Apply endpoint-specific debug config if it exists, otherwise use debug default
    const debugConfig = DEBUG_RATE_LIMIT_CONFIGS[endpoint] || DEBUG_RATE_LIMIT_CONFIGS.default;
    config = {
      ...config,
      ...debugConfig
    };
  }

  const now = Date.now();
  let count: number;
  let resetTime: number;
  const shared = await countInRedis(redisKey(endpoint, identifierValue, config.windowMs, now), config.windowMs);
  if (shared !== null) {
    count = shared;
    resetTime = (windowIndex(config.windowMs, now) + 1) * config.windowMs;
  } else {
    ({ count, resetTime } = countInMemory(`${endpoint}:${identifierValue}`, config.windowMs, now));
  }

  if (count > config.maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetTime,
      retryAfter: Math.max(1, Math.ceil((resetTime - now) / 1000)),
      debugMode: DEBUG_RATE_LIMIT
    };
  }
  return {
    allowed: true,
    remaining: config.maxRequests - count,
    resetTime,
    debugMode: DEBUG_RATE_LIMIT
  };
}

/**
 * Réponse standardisée pour rate limit dépassé
 */
export function rateLimitResponse(
  result: RateLimitResult,
  config?: RateLimitConfig
): NextResponse {
  const message = config?.message || 'Too many requests. Please try again later.';
  
  const response = NextResponse.json(
    {
      error: message,
      code: 'ERR_SRV_RATE_LIMITED',
      retryAfter: result.retryAfter,
      debugMode: result.debugMode // Include debug mode status in response
    },
    {
      status: 429,
      headers: {
        // Le 429 d'une personne ou d'une adresse n'est jamais gardé par un cache partagé.
        'Cache-Control': ERROR_CACHE_CONTROL,
        'X-RateLimit-Limit': String(config?.maxRequests || 30),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(result.resetTime),
        'Retry-After': String(result.retryAfter || 60),
        'X-Debug-Mode': result.debugMode ? 'true' : 'false'
      }
    }
  );
  
  return response;
}

/**
 * Réinitialise le compteur de rate limit pour un endpoint et un identifiant spécifiques
 * Utile pour les cas où une opération échoue pour des raisons techniques (timeout, etc.)
 * et où l'on souhaite permettre à l'utilisateur de réessayer immédiatement
 */
export async function resetRateLimit(
  endpoint: string,
  identifierValue: string
): Promise<void> {
  rateLimitStore.delete(`${endpoint}:${identifierValue}`);
  const config = RATE_LIMIT_CONFIGS[endpoint] || RATE_LIMIT_CONFIGS.default;
  const windowMs = DEBUG_RATE_LIMIT
    ? (DEBUG_RATE_LIMIT_CONFIGS[endpoint]?.windowMs ?? DEBUG_RATE_LIMIT_CONFIGS.default.windowMs ?? config.windowMs)
    : config.windowMs;
  const key = redisKey(endpoint, identifierValue, windowMs, Date.now());
  try {
    await (await sharedRedis()).withReadyClient((client) => client.del(key));
  } catch {
    // Redis absent : seule la mémoire comptait.
  }
}

/**
 * Permet de savoir si le mode debug est activé pour les rate limits
 */
export function isRateLimitDebugMode(): boolean {
  return DEBUG_RATE_LIMIT;
}
