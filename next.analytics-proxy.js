/**
 * Relais de la mesure d'audience (Umami Cloud) par l'adresse de l'app : le navigateur ne parle plus
 * à cloud.umami.is, que les bloqueurs de publicité arrêtent souvent, mais à `/api/op/…` sur l'app,
 * qui transmet (méthode recommandée par Umami : https://docs.umami.is/docs/bypass-ad-blockers).
 *
 * - Le script : `/api/op/o.js` → https://cloud.umami.is/script.js (une redirection suffit : un
 *   fichier public, rien du visiteur ne compte).
 * - L'envoi : le script ajoute `/api/send` à son `data-host-url` (`/api/op`, posé par
 *   `src/app/[locale]/layout.tsx`) → la route `src/app/api/op/api/send/route.ts`, PAS une
 *   redirection : une redirection de Next recopie tous les en-têtes du navigateur, cookies de
 *   session compris (02/11) ; la route ne transmet que le nécessaire.
 * Sous `/api` : le middleware des langues ne s'y applique pas.
 *
 * `UMAMI_HOST` (la beta, depuis le 02/11 : l'Umami installé à côté de l'app, `http://127.0.0.1:3007`)
 * remplace Umami Cloud pour le script et pour l'envoi. Lue au build pour le script : la changer
 * demande un rebuild.
 */
const umamiHost = process.env.UMAMI_HOST?.trim().replace(/\/+$/, '');
const rewrites = [
  { source: '/api/op/o.js', destination: umamiHost ? `${umamiHost}/script.js` : 'https://cloud.umami.is/script.js' },
];

/**
 * Le pays du visiteur (`visit_country`) vient de `geoip-country`, qui lit ses fichiers de données
 * à côté de son code : le paquet n'est pas mis dans le bundle du serveur, et ses données suivent
 * la route dans la sortie `standalone`.
 */
const serverExternalPackages = ['geoip-country'];
const outputFileTracingIncludes = {
  '/api/op/api/send': ['./node_modules/geoip-country/data/*.dat', './node_modules/geoip-country/package.json'],
};

module.exports = rewrites;
module.exports.serverExternalPackages = serverExternalPackages;
module.exports.outputFileTracingIncludes = outputFileTracingIncludes;
