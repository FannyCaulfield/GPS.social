/**
 * L'accès au dashboard d'audience (`/admin`) : le compte de l'app auquel est lié UN compte Mastodon
 * précis (02/11). Lié suffit : lier un compte passe par son OAuth, pas besoin de s'être
 * connecté par Mastodon pour cette session.
 *
 * `ADMIN_MASTODON_INSTANCE` (`mastodon.social` ou `https://mastodon.social`) et `ADMIN_MASTODON_ID`
 * (l'identifiant numérique du compte sur son instance, jamais le pseudo : un pseudo peut changer ou
 * exister ailleurs). Une des deux absente = personne n'entre. Lues à chaque appel.
 */

type AdminCandidate = { mastodon_id?: string | null; mastodon_instance?: string | null; mastodon_auth_at?: number | null } | null | undefined

/**
 * Une connexion Mastodon de moins de 12 h exigée pour `/admin` (19/11, après la revue des menaces) :
 * le JWT garde l'heure du dernier passage par l'OAuth de Mastodon (`mastodon_auth_at`, auth.config.ts).
 * Au-delà, ou sans heure (une session d'avant), la page demande de se reconnecter avec Mastodon et
 * les routes rendent 401 `ERR_AUTH_REAUTH_REQUIRED` : un cookie volé ne donne plus l'admin longtemps.
 */
export const ADMIN_LOGIN_MAX_AGE_S = 12 * 60 * 60

/** L'hôte d'une instance, en minuscules, sans protocole ni chemin ; null si illisible. */
export function normalizeInstance(value: string | null | undefined): string | null {
  const raw = value?.trim().toLowerCase()
  if (!raw) return null
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).host || null
  } catch {
    return null
  }
}

export function isAdminUser(user: AdminCandidate, env: NodeJS.ProcessEnv = process.env): boolean {
  const instance = normalizeInstance(env.ADMIN_MASTODON_INSTANCE)
  const id = env.ADMIN_MASTODON_ID?.trim()
  if (!instance || !id) return false
  const userId = user?.mastodon_id?.toString().trim()
  return !!userId && userId === id && normalizeInstance(user?.mastodon_instance) === instance
}

/** La connexion Mastodon de la session est-elle assez récente pour `/admin` ? */
export function adminLoginFresh(user: AdminCandidate, now: number = Date.now()): boolean {
  const at = user?.mastodon_auth_at
  if (typeof at !== 'number' || !Number.isFinite(at)) return false
  const age = now / 1000 - at
  return age >= -60 && age <= ADMIN_LOGIN_MAX_AGE_S
}

/** `none` : pas l'admin (404) ; `stale` : l'admin, connexion Mastodon trop ancienne ; `ok`. */
export function adminAccessOf(user: AdminCandidate, env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): 'none' | 'stale' | 'ok' {
  if (!isAdminUser(user, env)) return 'none'
  return adminLoginFresh(user, now) ? 'ok' : 'stale'
}
