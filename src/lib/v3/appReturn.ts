import { V3_APP_COMMUNITY_PATH, V3_APP_FEED_PATH, V3_APP_NETWORK_PATH, V3_APP_PATH, V3_APP_SEARCH_PATH, V3_APP_SETTINGS_PATH } from '@/lib/v3/routes'

/**
 * Détour par l'onboarding depuis l'app : la personne passe par le choix du réseau (ou directement
 * chez le fournisseur pour une reconnexion), la connexion, la page d'import — puis revient là
 * d'où elle vient au lieu de l'écran Résultat :
 * - `settings` : le « + » d'un réseau dans les Réglages (décidé le 22/09) ;
 * - `relations` : « Connectez-vous sur Mastodon » et « Reconnecter Bluesky » de Relations (29/09) ;
 * - `feed` : « Connecter … » et la reconnexion parties d'un ♡ ou d'un ↻ sur un post (F7, 06/10) ;
 * - `search` : « Connecter … pour suivre » et la reconnexion parties de la carte de profil d'un
 *   résultat de recherche (S5, 13/10) ;
 * - `community` : les mêmes, parties de la carte d'un compte influent d'une fiche de communauté
 *   (S7, 13/10) — retour sur /app/communaute, sans rouvrir la fiche.
 * Généralise l'ancien marqueur `op.v3.returnToSettings`.
 *
 * Marqueur en sessionStorage, comme pendingConnection : il survit à l'aller-retour chez le
 * fournisseur dans le même onglet, meurt avec lui, n'est jamais envoyé au serveur. Il expire (un
 * détour abandonné ne doit pas détourner l'onboarding plus tard) et l'écran d'arrivée l'efface.
 * Stockage bloqué → pas de retour, le parcours normal s'applique.
 */
export const APP_RETURN_TARGETS = ['settings', 'relations', 'feed', 'search', 'community'] as const
export type AppReturnTarget = (typeof APP_RETURN_TARGETS)[number]

const STORAGE_KEY = 'op.v3.returnTo'
/** Marqueur d'avant le 29/09 (Réglages seulement) : encore lu, pour un détour en cours au déploiement. */
const LEGACY_SETTINGS_KEY = 'op.v3.returnToSettings'
const MAX_AGE_MS = 30 * 60 * 1000

const PATHS: Record<AppReturnTarget, string> = {
  settings: V3_APP_SETTINGS_PATH,
  relations: V3_APP_NETWORK_PATH,
  feed: V3_APP_FEED_PATH,
  search: V3_APP_SEARCH_PATH,
  community: V3_APP_COMMUNITY_PATH,
}

export function appReturnPath(target: AppReturnTarget): string {
  return PATHS[target]
}

/**
 * Où revient un détour dont la récupération (sync Bluesky, Mastodon, YouTube) continue dans l'app
 * (03/11) : la page d'import n'attend plus la fin, elle renvoie aussitôt — les Réglages sur
 * la carte (`/app`), les autres écrans sur leur page — et la sheet de l'app suit la récupération.
 */
export function syncDetourPath(target: AppReturnTarget): string {
  return target === 'settings' ? V3_APP_PATH : PATHS[target]
}

/** La cible de retour de l'écran de l'app où l'on est (`/app` et `/app/communaute` : la carte). */
export function appReturnTargetForPath(pathname: string): AppReturnTarget {
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`)
  if (under(V3_APP_SETTINGS_PATH)) return 'settings'
  if (under(V3_APP_NETWORK_PATH)) return 'relations'
  if (under(V3_APP_FEED_PATH)) return 'feed'
  if (under(V3_APP_SEARCH_PATH)) return 'search'
  return 'community'
}

export function markAppReturn(target: AppReturnTarget, now = Date.now()) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ target, at: now }))
    window.sessionStorage.removeItem(LEGACY_SETTINGS_KEY)
  } catch {
    // Voir plus haut.
  }
}

function fresh(at: unknown, now: number): boolean {
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && now - at <= MAX_AGE_MS
}

/** Où revenir, ou null (pas de détour, marqueur expiré ou illisible, stockage bloqué). */
export function readAppReturn(now = Date.now()): AppReturnTarget | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (raw) {
      const { target, at } = JSON.parse(raw) as { target?: unknown; at?: unknown }
      if ((APP_RETURN_TARGETS as readonly unknown[]).includes(target) && fresh(at, now)) return target as AppReturnTarget
      return null
    }
    const legacy = Number(window.sessionStorage.getItem(LEGACY_SETTINGS_KEY))
    return fresh(legacy, now) ? 'settings' : null
  } catch {
    return null
  }
}

export function clearAppReturn() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
    window.sessionStorage.removeItem(LEGACY_SETTINGS_KEY)
  } catch {
    // Rien à faire.
  }
}
