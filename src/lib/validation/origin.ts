/** Ce que le contrôle lit d'une requête (une `NextRequest` convient). */
type RequestLike = { method: string; headers: Headers };

/** Les méthodes sans effet : jamais contrôlées. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Une requête qui écrit, envoyée par un autre site (V3-19) ? Le cookie de session est `SameSite=Lax`,
 * qui ne protège pas d'un site du même domaine enregistrable : on contrôle aussi l'en-tête `Origin`,
 * que le navigateur pose seul sur toute requête qui n'est ni GET ni HEAD.
 *
 * - Sans `Origin` (outil en ligne de commande, serveur à serveur) : accepté, la session reste exigée.
 * - Avec `Origin` : il doit désigner l'app — l'hôte de `NEXTAUTH_URL`, ou l'hôte par lequel la
 *   requête est arrivée (`X-Forwarded-Host` posé par nginx, ou `Host`), que le navigateur de la
 *   personne remplit lui-même : une page d'un autre site ne peut pas le faire correspondre.
 * - `Origin: null` (iframe isolée, redirection d'un autre site) : refusé.
 */
export function isCrossSiteRequest(request: RequestLike): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  const originHost = hostOf(origin);
  if (!originHost) return true;

  const allowed = new Set<string>();
  const appHost = hostOf(process.env.NEXTAUTH_URL);
  if (appHost) allowed.add(appHost);
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  const host = request.headers.get('host')?.trim().toLowerCase();
  if (forwardedHost) allowed.add(forwardedHost);
  if (host) allowed.add(host);

  return !allowed.has(originHost);
}

/** Le `Content-Type` désigne-t-il ce type (et pas seulement le contient-il) ? `application/json; charset=utf-8` oui, `text/plain; x=application/json` non. */
export function contentTypeIs(contentType: string | null, expected: string): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  return mediaType === expected.toLowerCase();
}
