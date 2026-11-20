/**
 * La Content-Security-Policy des pages (V3-13) — d'abord en observation : l'en-tête posé est
 * `Content-Security-Policy-Report-Only`, le navigateur signale dans sa console ce qu'il aurait
 * bloqué et ne bloque rien. Le passage à l'en-tête bloquant est une étape à part
 * (`docs/etat/ETAT_mise_en_prod.md`, § 4).
 *
 * Posée par `src/middleware.ts` sur toute page (pas sur `/api`, `/_next/static`), avec un nonce
 * tiré à chaque requête. Le même en-tête est ajouté à la requête transmise à Next : Next y lit le
 * nonce (`'nonce-…'` de `script-src`, en-tête bloquant ou Report-Only) et le pose sur ses propres
 * scripts ; `x-nonce` le donne au layout, qui le passe au script Umami et au script en ligne de
 * `ThemeRoot` (`CspNonceProvider`).
 *
 * Pourquoi chaque source :
 * - `script-src 'nonce-…' 'strict-dynamic'` : seuls les scripts portant le nonce, et ceux qu'ils
 *   chargent (morceaux de Next, script Umami de `/api/op/o.js`, `hls.js` au premier tap) ; `'self'`
 *   est ignoré par les navigateurs qui comprennent `'strict-dynamic'`, il sert aux autres.
 *   Jamais `'unsafe-eval'` hors de `next dev` : React s'en sert en développement seulement.
 * - `style-src 'unsafe-inline'` : les `style={…}` de React et les styles de deck.gl.
 * - `img-src https:` : avatars et images des posts de toute instance, vignettes YouTube ; `blob:`
 *   pour l'aperçu des images d'un post à publier.
 * - `media-src https: blob:` : la vidéo d'un post (fichier de l'instance Mastodon, flux HLS de
 *   Bluesky dont `hls.js` fait un `blob:`).
 * - `connect-src` : l'app elle-même, et le flux HLS de Bluesky lu par `hls.js`.
 * - `frame-src` : `/umami` dans `/admin`, le lecteur YouTube (youtube-nocookie.com dans le feed,
 *   youtube.com dans le tutoriel d'archive de l'ancien front).
 * - `frame-ancestors 'none'` : n'a d'effet qu'en bloquant ; d'ici là, `X-Frame-Options: DENY`.
 * - `form-action 'self'` : les formulaires de l'app ne postent que chez elle (une connexion OAuth
 *   part par `fetch` puis `location`, pas par un formulaire).
 */

/** L'en-tête posé : en observation seulement. */
export const CSP_HEADER = 'Content-Security-Policy-Report-Only';

/** L'en-tête de la requête transmise au layout, qui porte le nonce. */
export const NONCE_HEADER = 'x-nonce';

/** Les hôtes du flux vidéo de Bluesky (`playlist.m3u8` et ses segments), lus par `hls.js`. */
export const BLUESKY_VIDEO_HOSTS = ['https://video.bsky.app', 'https://video.cdn.bsky.app'] as const;

/** Un nonce de 128 bits en base64, tiré à chaque requête (Web Crypto : runtime du middleware). */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** La politique, une directive par ligne jointe par `; `. `dev` : `next dev` (React y évalue du code). */
export function buildContentSecurityPolicy(nonce: string, { dev = false }: { dev?: boolean } = {}): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', 'https:']],
    ['media-src', ["'self'", 'blob:', 'https:']],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...BLUESKY_VIDEO_HOSTS, ...(dev ? ['ws:'] : [])]],
    ['worker-src', ["'self'", 'blob:']],
    ['frame-src', ["'self'", 'https://www.youtube-nocookie.com', 'https://www.youtube.com']],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['object-src', ["'none'"]],
  ];
  return directives.map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}
