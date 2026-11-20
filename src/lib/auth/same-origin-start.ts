/**
 * Le départ d'une connexion OAuth (navigation `GET`) n'est accepté que depuis les pages de l'app.
 *
 * - `Sec-Fetch-Site` présent (tout navigateur récent) : seul `same-origin` passe. `same-site`,
 *   `cross-site` et `none` (adresse tapée, favori) sont refusés : nos deux points de départ
 *   (`startConnection`, `BlueSkyLogin`) font un `window.location` depuis une page de l'app.
 * - En-tête absent (vieux navigateur) : le `Referer` doit être de la même origine que l'app
 *   (`NEXTAUTH_URL`, sinon l'origine de la requête). Ni l'un ni l'autre : refusé.
 */
export function isStartFromOurPages(request: {
  headers: Headers
  nextUrl: { origin: string }
}): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'

  const referer = request.headers.get('referer')
  if (!referer) return false
  try {
    const base = process.env.NEXTAUTH_URL ?? request.nextUrl.origin
    return new URL(referer).origin === new URL(base).origin
  } catch {
    return false
  }
}
