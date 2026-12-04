/**
 * « ← » d'une page de l'app qui n'a pas de page parente fixe (la fiche d'un post, « Mon avis » sur mobile) :
 * **revenir en arrière seulement si l'entrée d'avant est une page de l'app** (04/12, P7 de la navigation ;
 * avant : `history.length > 1`, qui faisait sortir du site sur un lien collé dans un onglet déjà utilisé).
 *
 * La page par laquelle on entre dans l'app (le chargement du document : lien collé, onglet neuf, favori,
 * retour d'une connexion) est notée une fois, par le layout de `/app` (`AppEntryNote`). Sur elle, l'entrée
 * d'avant n'est pas une page de l'app (ou n'existe pas) : la page de repli. Sur toute autre page, on y est
 * venu par une navigation dans le site : `router.back()`. Sans mesure : ni `history.length`, ni
 * `document.referrer`, ni l'état interne de l'historique de Next.js.
 *
 * En mémoire du module seulement : un rechargement note la page rechargée.
 */
let entry: string | null = null

/** L'adresse affichée, sans l'origine (chemin et paramètres). */
export function currentAppLocation(): string {
  return `${window.location.pathname}${window.location.search}`
}

/** Le layout de `/app` à son premier montage : la page d'entrée, une fois par document. */
export function noteAppEntry(location: string): void {
  if (entry === null) entry = location
}

/** Une adresse de l'app (`/fr/app…`, `/en/app…`, sur ce site). */
function isAppHref(href: string, origin: string): boolean {
  try {
    const url = new URL(href)
    return url.origin === origin && /^\/(?:fr|en)\/app(?:\/|$)/.test(url.pathname)
  } catch {
    return false
  }
}

/** Ce que l'API Navigation du navigateur dit de l'entrée d'avant (Chrome, Safari récent) ; undefined : elle ne le dit pas. */
type NavigationLike = { currentEntry?: { index: number } | null; entries?: () => Array<{ url: string | null }> }

/**
 * Vrai si « ← » peut revenir en arrière sans quitter l'app. Dans l'ordre (04/12 : un onglet rechargé sur la page d'un
 * post devenait « la page d'entrée », et « ← » envoyait au feed alors que l'entrée d'avant était dans l'app) :
 * l'entrée d'avant que donne l'API Navigation du navigateur (une page de l'app sur ce site, rechargement compris) ;
 * sinon l'étape d'en dessous que le module d'historique a vue passer (`below`) ; sinon, on n'est pas sur la page
 * d'entrée du document.
 */
export function appBackStaysInApp(location: string, below: string | null = null): boolean {
  if (typeof window !== 'undefined') {
    const navigation = (window as unknown as { navigation?: NavigationLike }).navigation
    const index = navigation?.currentEntry?.index
    if (typeof index === 'number' && typeof navigation?.entries === 'function') {
      if (index <= 0) return false
      const previous = navigation.entries()[index - 1]
      if (previous?.url) return isAppHref(previous.url, window.location.origin)
    }
  }
  if (below !== null) return /^\/app(?:[/?#]|$)/.test(below)
  return entry !== null && entry !== location
}

/** Pour les tests : oublier la page d'entrée. */
export function resetAppEntry(): void {
  entry = null
}
