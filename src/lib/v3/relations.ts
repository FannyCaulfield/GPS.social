import type { FollowJobState } from '@/lib/types/followJob'
import type { MyNetworkItem, MyNetworkResponse, MyNetworkTab } from '@/lib/types/myNetwork'
import type { TipId, TipsState } from '@/lib/v3/tips'

/**
 * Règles pures de l'écran Relations v3 (/app/network). Décisions : CLAUDE.md racine, « Front v3 —
 * Relations ». Testées dans unit/v3/relations.test.ts.
 */

/**
 * Ce que la ligne d'À suivre propose, d'après ses cibles sur les réseaux LIÉS :
 * - `available` : au moins une cible jamais essayée → bouton + ;
 * - `failed_retry` : rien de neuf, au moins un échec passager → « Réessayer » ;
 * - `followed` : suivi là où c'est possible (la liste n'est pas encore rechargée) → rien ;
 * - `unreachable` : rien de suivable, et au moins une cible injoignable depuis l'instance de la
 *   personne (050) → ligne grisée « Injoignable depuis <instance> » ;
 * - `instance_down` : rien de suivable, et au moins une cible dont l'instance ne répond plus (051)
 *   → ligne grisée « L'instance ne répond pas » ;
 * - `unavailable` : rien de suivable (compte introuvable partout) → ligne grisée.
 * `pending` (job en cours qui contient la ligne) est posé par l'écran, pas ici.
 */
export type RowFollowState = 'available' | 'failed_retry' | 'followed' | 'unreachable' | 'instance_down' | 'unavailable'

export function rowFollowState(item: Pick<MyNetworkItem, 'follow'>, linked: MyNetworkResponse['linked']): RowFollowState {
  const targets = (item.follow?.targets ?? []).filter((target) => linked[target.network])
  if (targets.some((target) => target.status === 'available')) return 'available'
  if (targets.some((target) => target.status === 'failed_retry')) return 'failed_retry'
  if (targets.some((target) => target.status === 'followed')) return 'followed'
  if (targets.some((target) => target.status === 'unreachable')) return 'unreachable'
  if (targets.some((target) => target.status === 'instance_down')) return 'instance_down'
  return 'unavailable'
}

/**
 * Une ligne n'est affichée que si on sait la nommer : un nom non vide, sinon un pseudo. Le SQL
 * masque déjà les lignes sans nom (décidé le 24/09) ; reste une identité dont aucun compte n'a de
 * nom ni de pseudo, ou un nom fait d'espaces — masquée ici (01/10). Appliqué au chargement des listes, donc aussi à la sélection.
 */
export function hasDisplayName(item: Pick<MyNetworkItem, 'name' | 'accounts'>): boolean {
  return Boolean(item.name?.trim()) || item.accounts.some((account) => Boolean(account.handle?.trim()))
}

/* ── Onglets ─────────────────────────────────────────────────────────────── */

/** À suivre en tête (maquette, CLAUDE.md « Onglets »). */
export const MANUAL_TABS: readonly MyNetworkTab[] = ['to_follow', 'mutual', 'following', 'followers']
/** À suivre vide (ou, en reconnexion automatique, pas encore lu) : pas d'À suivre. */
export const AUTO_TABS: readonly MyNetworkTab[] = ['mutual', 'following', 'followers']

/** « À suivre vide » (l'onglet disparaît) = première page sans `items` ni `unlinked`. */
export function isToFollowEmpty(firstPage: Pick<MyNetworkResponse, 'items' | 'unlinked'>): boolean {
  return firstPage.items.length === 0 && (firstPage.unlinked ?? []).length === 0
}

/**
 * Onglets affichés : À suivre s'il n'est pas vide, dans les deux modes (Fanny, 17/12 : en reconnexion
 * automatique aussi, les contacts d'une nouvelle source n'étaient suivis par personne). `toFollowEmpty` :
 * null tant que la première page d'À suivre n'est pas lue —
 * - sans reconnexion automatique, l'onglet reste affiché (c'est l'arrivée ; il disparaît à la réponse, il
 *   n'apparaît jamais après coup) ;
 * - avec, il n'est montré qu'une fois lu non vide (l'arrivée est Suivi : un onglet qui paraît à gauche ne
 *   déplace rien, un onglet qui disparaîtrait à chaque visite d'une liste vide clignoterait ; choix de la
 *   session, 17/12).
 */
export function relationTabs(autoReconnect: boolean, toFollowEmpty: boolean | null): readonly MyNetworkTab[] {
  if (autoReconnect) return toFollowEmpty === false ? MANUAL_TABS : AUTO_TABS
  return toFollowEmpty === true ? AUTO_TABS : MANUAL_TABS
}

/** Onglet d'arrivée : À suivre sans reconnexion automatique, Suivi sinon ou quand À suivre est vide. */
export function arrivalTab(autoReconnect: boolean, toFollowEmpty: boolean | null): MyNetworkTab {
  return autoReconnect || toFollowEmpty === true ? 'following' : 'to_follow'
}

/** Les astuces de Relations que la question « on continue ? » laisse passer d'abord (Fanny, 18/12). */
export const AUTO_CONFIRM_AFTER_TIPS: readonly TipId[] = ['relations_here', 'relations_to_follow']

/**
 * La question « on continue ? » (Fanny, 18/12) se montre-t-elle ? Due (côté serveur, `automaticFollowConfirmDue`)
 * et pas encore répondue ; « À suivre » lu non vide (Fanny, 18/12 : vide, elle attend qu'il y ait quelqu'un) ;
 * après les astuces de Relations (vues, ou le tutoriel éteint). `tips` : null tant que l'appareil n'est pas lu
 * (rendu serveur) — rien ne se montre.
 */
export function autoConfirmVisible(pending: boolean, toFollowEmpty: boolean | null, tips: TipsState | null): boolean {
  if (!pending || toFollowEmpty !== false || !tips) return false
  return tips.off || AUTO_CONFIRM_AFTER_TIPS.every((id) => tips.seen.includes(id))
}

/**
 * Le rattrapage à l'ouverture de Relations (A2, Fanny, 17/12) est-il à demander ? Reconnexion automatique,
 * première page d'À suivre lue avec au moins une ligne à suivre sur un réseau lié (une ligne grisée ou un
 * contact d'un réseau non lié ne se suit pas), aucun suivi en cours connu de l'écran. Le serveur décide du
 * reste (réglage en base, suivi en cours, 24 h depuis le dernier suivi automatique : `automaticCatchupDue`).
 */
export function catchupWanted(
  autoReconnect: boolean,
  firstPage: Pick<MyNetworkResponse, 'items' | 'linked'> | null,
  jobActive: boolean,
): boolean {
  if (!autoReconnect || !firstPage || jobActive) return false
  return selectableIdentityIds(firstPage.items, firstPage.linked).length > 0
}

/**
 * Instance du compte injoignable (`unreachable`) ou dont l'instance ne répond pas (`instance_down`),
 * pour la ligne et l'explication (UnreachableSheet) ; null si la ligne n'en a pas ou qu'elle est inconnue.
 */
export function targetInstanceWithStatus(item: Pick<MyNetworkItem, 'follow'>, status: 'unreachable' | 'instance_down'): string | null {
  const target = item.follow?.targets.find((candidate) => candidate.status === status)
  return target?.instance || null
}

/* ── « Mes relations (x/y) » pendant un job ──────────────────────────────── */

/**
 * Pendant un job de follow, les chiffres suivent l'avancement (SSE toutes les 2 s) mais ne sont
 * relus qu'au plus toutes les 15 s : ≤ 20 appels sur 5 min, sous la limite de la route (60). Le
 * cache serveur a l'avancement du job dans sa clé, chaque relecture recalcule.
 */
export const RELATIONS_COUNTS_REFRESH_MS = 15_000

/** Délai avant la prochaine relecture : tout de suite si la dernière est assez vieille. */
export function countsRefreshDelay(lastRefreshAt: number, now: number, interval = RELATIONS_COUNTS_REFRESH_MS): number {
  return Math.max(0, lastRefreshAt + interval - now)
}

/* ── Intertitres d'À suivre (052) ─────────────────────────────────────────── */

/**
 * Intertitre à poser AVANT la ligne `index` d'À suivre. La liste est triée par première
 * apparition : les `newCount` premières lignes sont les « nouveaux depuis la dernière visite ».
 * - 0 nouveau (ou toute première visite) : aucun intertitre ;
 * - ligne 0 : « Nouveaux depuis votre dernière visite (N) » ;
 * - ligne `newCount` : « Déjà dans votre liste ».
 */
export function toFollowHeadingAt(index: number, newCount: number): 'new' | 'already' | null {
  if (newCount <= 0) return null
  if (index === 0) return 'new'
  if (index === newCount) return 'already'
  return null
}

/* ── Sélection ───────────────────────────────────────────────────────────── */

/** Identités des lignes qu'on peut cocher : quelque chose à suivre (ou à réessayer) sur un réseau lié. */
export function selectableIdentityIds(items: readonly MyNetworkItem[], linked: MyNetworkResponse['linked'], pending: ReadonlySet<string> = new Set()): string[] {
  const ids: string[] = []
  for (const item of items) {
    const identityId = item.follow?.identityId
    if (!identityId || pending.has(identityId)) continue
    const state = rowFollowState(item, linked)
    if (state === 'available' || state === 'failed_retry') ids.push(identityId)
  }
  return ids
}

export function toggleIdentityId(selected: readonly string[], identityId: string): string[] {
  return selected.includes(identityId) ? selected.filter((id) => id !== identityId) : [...selected, identityId]
}

/**
 * Taille d'un lot de suivi : « Tout sélectionner » coche au plus 100 contacts, et une page d'À suivre
 * en charge 100 (useMyNetworkList) — chaque « Tout sélectionner » prend un lot entier, sans défiler.
 * Avant (30/09) : pages de 50 → un premier lot de 100 (deux pages chargées au défilement), puis des
 * lots de 50 après le rechargement de fin de job.
 */
export const FOLLOW_BATCH_SIZE = 100

/**
 * « Tout sélectionner » = les lignes déjà chargées (décidé le 23/09), en plus de ce qui est coché,
 * dans l'ordre de la liste, jusqu'à un lot (FOLLOW_BATCH_SIZE) ; une sélection déjà pleine ne bouge pas.
 */
export function selectAllLoaded(selected: readonly string[], selectable: readonly string[], max = FOLLOW_BATCH_SIZE): string[] {
  const result = [...new Set(selected)]
  for (const id of selectable) {
    if (result.length >= max) break
    if (!result.includes(id)) result.push(id)
  }
  return result
}

/**
 * Sélection en cours, gardée en sessionStorage : elle survit à un rechargement et au détour d'une
 * reconnexion (même onglet), meurt avec l'onglet, expire au bout de 30 min. null = pas en mode
 * sélection.
 */
const SELECTION_KEY = 'op.v3.relations.selection'
const SELECTION_MAX_AGE_MS = 30 * 60 * 1000

export function loadSelection(now = Date.now()): string[] | null {
  try {
    const raw = window.sessionStorage.getItem(SELECTION_KEY)
    if (!raw) return null
    const { identityIds, at } = JSON.parse(raw) as { identityIds?: unknown; at?: unknown }
    if (typeof at !== 'number' || now - at > SELECTION_MAX_AGE_MS || !Array.isArray(identityIds)) return null
    return identityIds.filter((id): id is string => typeof id === 'string')
  } catch {
    return null
  }
}

export function saveSelection(identityIds: readonly string[] | null, now = Date.now()) {
  try {
    if (identityIds === null) window.sessionStorage.removeItem(SELECTION_KEY)
    else window.sessionStorage.setItem(SELECTION_KEY, JSON.stringify({ identityIds, at: now }))
  } catch {
    // Stockage bloqué : la sélection vit le temps de la page.
  }
}

/* ── Job de follow ───────────────────────────────────────────────────────── */

/** Le job occupe encore l'écran (bandeau, cercle, lignes en cours) ; les autres états sont finis. */
export function isFollowJobActive(state: FollowJobState): boolean {
  return state === 'running' || state === 'paused'
}

/**
 * La dernière demande (identités), gardée en sessionStorage avec son job : « Réessayer » la rejoue après
 * un rechargement, et les lignes restent « en cours » tant que le job tourne. Même durée de vie que
 * la sélection.
 */
const FOLLOW_REQUEST_KEY = 'op.v3.relations.followRequest'

export type FollowRequest = { jobId: string; identityIds: string[] }

export function loadFollowRequest(now = Date.now()): FollowRequest | null {
  try {
    const raw = window.sessionStorage.getItem(FOLLOW_REQUEST_KEY)
    if (!raw) return null
    const { jobId, identityIds, at } = JSON.parse(raw) as { jobId?: unknown; identityIds?: unknown; at?: unknown }
    if (typeof jobId !== 'string' || typeof at !== 'number' || now - at > SELECTION_MAX_AGE_MS || !Array.isArray(identityIds)) return null
    return { jobId, identityIds: identityIds.filter((id): id is string => typeof id === 'string') }
  } catch {
    return null
  }
}

/**
 * Une nouvelle demande pendant un job en cours s'AJOUTE à ce job (un seul job actif par personne,
 * 043) : ses id rejoignent ceux déjà gardés pour le même job.
 */
export function saveFollowRequest(request: FollowRequest, now = Date.now()) {
  try {
    const previous = loadFollowRequest(now)
    const identityIds = previous?.jobId === request.jobId ? [...new Set([...previous.identityIds, ...request.identityIds])] : request.identityIds
    window.sessionStorage.setItem(FOLLOW_REQUEST_KEY, JSON.stringify({ jobId: request.jobId, identityIds, at: now }))
  } catch {
    // Stockage bloqué : la demande vit le temps de la page.
  }
}

/**
 * Job ARRÊTÉ (reconnexion automatique désactivée, 054) : le worker finit le lot qu'il avait en main
 * (≤ 20 follows Mastodon, 25 Bluesky) APRÈS l'arrêt — vu le 01/10 : 6 abonnements à l'arrêt, 19 une
 * minute plus tard, et À suivre proposait encore un + sur des comptes déjà suivis. Les listes et le
 * compteur sont donc relus une fois, STOPPED_JOB_SETTLE_MS après l'arrêt. Rend le délai à attendre,
 * ou null : pas un job arrêté, heure d'arrêt inconnue, ou délai déjà passé (ce qui vient d'être lu
 * est à jour).
 */
export const STOPPED_JOB_SETTLE_MS = 60_000

export function stoppedJobSettleDelay(view: { state: FollowJobState; finishedAt: string | null } | null, now = Date.now()): number | null {
  if (!view || view.state !== 'cancelled' || !view.finishedAt) return null
  const stoppedAt = Date.parse(view.finishedAt)
  if (!Number.isFinite(stoppedAt)) return null
  const delay = stoppedAt + STOPPED_JOB_SETTLE_MS - now
  return delay > 0 ? Math.min(delay, STOPPED_JOB_SETTLE_MS) : null
}

/* ── Reconnexion ─────────────────────────────────────────────────────────── */

export type ReauthProvider = 'bluesky' | 'mastodon' | 'youtube'
const REAUTH_ORDER: readonly ReauthProvider[] = ['bluesky', 'mastodon', 'youtube']

/** Sources à reconnecter (bandeau), d'après le dernier job de chaque provider de GET /api/network-sync/status. */
export function reauthProviders(jobs: readonly { provider: string; status: string }[]): ReauthProvider[] {
  return REAUTH_ORDER.filter((provider) => jobs.some((job) => job.provider === provider && job.status === 'needs_reauth'))
}

/* ── Vous suit filtré par communauté (090) ───────────────────────────────── */

/**
 * Le filtre après un clic sur une pastille du bloc « Communautés de vos followers » : une seule
 * communauté à la fois ; un clic sur la pastille cochée enlève le filtre, un clic sur une autre
 * la coche à sa place.
 */
export function nextCommunityFilter(current: number | null, clicked: number): number | null {
  return current === clicked ? null : clicked
}
