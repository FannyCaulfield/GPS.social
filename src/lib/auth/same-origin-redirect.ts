/**
 * Cible d'une redirection après connexion (callback `redirect` de NextAuth) : l'URL si elle est de
 * la même origine que l'app — comparée par URL, un préfixe de chaîne laisserait passer
 * « https://<base>.autre-domaine » —, un chemin relatif résolu sur la base, sinon la base.
 */
export function sameOriginRedirect(url: string, baseUrl: string): string {
  try {
    const target = new URL(url, baseUrl)
    if (target.origin === new URL(baseUrl).origin) return target.href
  } catch {
    // URL illisible : la base
  }
  return baseUrl
}
