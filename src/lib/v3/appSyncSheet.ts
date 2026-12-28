import type { OnboardingNetworkId } from '@/lib/onboarding/networks'
import type { SyncChanges } from '@/lib/types/syncChanges'
import { V3_APP_NETWORK_PATH, V3_RELATIONS_TAB_PARAM } from '@/lib/v3/routes'

/**
 * Le bandeau de fin de récupération de l'app (03/11 ; un bandeau en haut plutôt qu'une sheet
 * depuis le 04/11, AppSyncBanner) — règles pures et marqueurs.
 *
 * Un membre qui se reconnecte, ou qui lie / reconnecte un réseau depuis l'app, ne passe plus (ou
 * plus jusqu'au bout) par la page d'import : la récupération de ses contacts (sync Bluesky,
 * Mastodon / Fediverse, YouTube) tourne pendant qu'il est dans l'app. Le layout de `/app` la suit
 * (AppSyncWatcher) et une sheet le lui dit :
 * - « en cours », seulement au retour d'un détour (Réglages, Relations, Feeds, recherche, carte) :
 *   la page d'import renvoie aussitôt dans l'app et pose le marqueur `SyncWatch` ;
 * - « finie » (ou en échec) quand TOUS les jobs suivis sont finis : une seule sheet pour deux
 *   réseaux, une fois par job (`op.v3.syncSheetSeen`, localStorage, ids des jobs).
 * Jobs suivis : ceux qui tournent à l'arrivée dans l'app, et le job du détour même s'il a fini
 * avant (il appartient à cette connexion). Jamais un vieux job fini avant l'arrivée.
 */

/**
 * Providers suivis : ceux des jobs de sync (voir useNetworkSyncProgress, `SyncJobsProvider`) et,
 * depuis le 04/11, les archives X (`twitter`) et LinkedIn déposées depuis l'app.
 */
export type AppSyncProvider = 'bluesky' | 'mastodon' | 'youtube' | 'twitter' | 'linkedin'

/** Une archive, pas un sync : relancée en la redéposant, pas en reconnectant le compte. */
export function isArchiveProvider(provider: AppSyncProvider): provider is 'twitter' | 'linkedin' {
  return provider === 'twitter' || provider === 'linkedin'
}

export type AppSyncJob = {
  id: string
  provider: AppSyncProvider
  /** ISO 8601, horloge du serveur. */
  createdAt: string | null
  done: boolean
  /** Fini sans succès : `failed` ou `needs_reauth`. */
  failed: boolean
  code: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED' | null
}

/** Le détour qui vient de revenir d'une connexion : son réseau, et quand la connexion est partie. */
export type SyncWatch = {
  provider: AppSyncProvider
  /** Le réseau choisi (Eurosky, Fediverse gardent leur nom). */
  network: OnboardingNetworkId
  /** Départ de la connexion (ms, horloge du navigateur). */
  since: number
  /** Pose du marqueur (ms). */
  at: number
  /** La sheet « en cours » a été fermée : la sheet de fin viendra quand même. */
  dismissed?: boolean
}

const WATCH_KEY = 'op.v3.syncWatch'
const TRACKED_KEY = 'op.v3.syncTracked'
const SEEN_KEY = 'op.v3.syncSheetSeen'
/** Un détour plus vieux n'est plus suivi (même borne que le marqueur de retour). */
const WATCH_MAX_AGE_MS = 30 * 60 * 1000
/** Au-delà, sans job pour le réseau du détour, on cesse de l'attendre (mise en file ratée). */
export const WATCH_GRACE_MS = 20 * 1000
/** Écart toléré entre l'horloge du navigateur (`since`) et celle du serveur (`createdAt`). */
export const CLOCK_SLACK_MS = 60 * 1000
/** Le bandeau de fin sans échec part tout seul au bout de ce temps visible (04/11). */
export const DONE_BANNER_MS = 10 * 1000
/** Ids gardés dans le marqueur « déjà vue » : les plus récents. */
const SEEN_MAX = 50

const PROVIDERS: readonly AppSyncProvider[] = ['bluesky', 'mastodon', 'youtube', 'twitter', 'linkedin']

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'session' ? window.sessionStorage : window.localStorage
  } catch {
    return null
  }
}

function readJson(kind: 'session' | 'local', key: string): unknown {
  try {
    const raw = storage(kind)?.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(kind: 'session' | 'local', key: string, value: unknown) {
  try {
    if (value === null) storage(kind)?.removeItem(key)
    else storage(kind)?.setItem(key, JSON.stringify(value))
  } catch {
    // Stockage bloqué : la sheet peut revenir après un rechargement, rien de plus.
  }
}

function stringIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

/** Posé par la page d'import quand elle renvoie un détour dans l'app sans attendre la fin. */
export function markSyncWatch(watch: Omit<SyncWatch, 'at' | 'dismissed'>, now = Date.now()) {
  writeJson('session', WATCH_KEY, { ...watch, at: now })
}

export function readSyncWatch(now = Date.now()): SyncWatch | null {
  const value = readJson('session', WATCH_KEY) as Partial<SyncWatch> | null
  if (!value || !PROVIDERS.includes(value.provider as AppSyncProvider)) return null
  if (typeof value.network !== 'string' || typeof value.since !== 'number' || typeof value.at !== 'number') return null
  if (now - value.at > WATCH_MAX_AGE_MS) return null
  return value as SyncWatch
}

export function saveSyncWatch(watch: SyncWatch | null) {
  writeJson('session', WATCH_KEY, watch)
}

/** Jobs suivis dans cet onglet : un rechargement avant la sheet de fin les garde. */
export function readTrackedJobs(): string[] {
  return stringIds(readJson('session', TRACKED_KEY))
}

export function saveTrackedJobs(ids: readonly string[]) {
  writeJson('session', TRACKED_KEY, ids.length > 0 ? ids : null)
}

/** Jobs dont la sheet de fin a déjà été montrée (tous les onglets, après un rechargement). */
export function readSeenJobs(): string[] {
  return stringIds(readJson('local', SEEN_KEY))
}

export function markJobsSeen(ids: readonly string[]) {
  const next = [...readSeenJobs().filter((id) => !ids.includes(id)), ...ids].slice(-SEEN_MAX)
  writeJson('local', SEEN_KEY, next)
}

/** Le job du détour : du réseau du détour, en cours, ou fini et créé depuis le départ de la connexion. */
export function isWatchedJob(job: Pick<AppSyncJob, 'provider' | 'done' | 'createdAt'>, watch: SyncWatch | null): boolean {
  if (!watch || job.provider !== watch.provider) return false
  if (!job.done) return true
  const createdAt = job.createdAt ? Date.parse(job.createdAt) : NaN
  return !Number.isNaN(createdAt) && createdAt >= watch.since - CLOCK_SLACK_MS
}

/**
 * Les jobs suivis après une lecture de la route : ceux déjà suivis (s'ils sont encore le dernier
 * job de leur réseau), ceux qui tournent, et celui du détour. Jamais un job dont la sheet a déjà
 * été montrée.
 */
export function nextTrackedIds(
  jobs: readonly AppSyncJob[],
  { tracked, seen, watch }: { tracked: readonly string[]; seen: readonly string[]; watch: SyncWatch | null },
): string[] {
  return jobs
    .filter((job) => !seen.includes(job.id) && (tracked.includes(job.id) || !job.done || isWatchedJob(job, watch)))
    .map((job) => job.id)
}

/** Le réseau du détour tant que son job n'est pas visible et que le délai d'attente court, sinon null. */
export function awaitedProvider(jobs: readonly AppSyncJob[], watch: SyncWatch | null, graceOver: boolean): AppSyncProvider | null {
  if (!watch || graceOver || jobs.some((job) => isWatchedJob(job, watch))) return null
  return watch.provider
}

/** Millisecondes avant la fin du délai d'attente du job du détour (0 : écoulé). */
export function watchGraceLeft(watch: SyncWatch | null, now = Date.now()): number {
  return watch ? Math.max(0, watch.at + WATCH_GRACE_MS - now) : 0
}

export type AppSyncSheetState =
  /** Rien à suivre : aucune sheet, plus aucune lecture. */
  | { kind: 'none' }
  | { kind: 'running'; jobs: AppSyncJob[]; awaiting: AppSyncProvider | null }
  | { kind: 'finished'; succeeded: AppSyncJob[]; failed: AppSyncJob[] }

export function appSyncSheetState(
  jobs: readonly AppSyncJob[],
  trackedIds: readonly string[],
  awaiting: AppSyncProvider | null,
): AppSyncSheetState {
  const tracked = jobs.filter((job) => trackedIds.includes(job.id))
  if (tracked.length === 0 && !awaiting) return { kind: 'none' }
  if (awaiting || tracked.some((job) => !job.done)) return { kind: 'running', jobs: tracked, awaiting }
  return { kind: 'finished', succeeded: tracked.filter((job) => !job.failed), failed: tracked.filter((job) => job.failed) }
}

/** Nom du réseau pour Umami : Eurosky compte en Bluesky, Fediverse et YouTube sous leur nom. */
export function syncUmamiNetwork(network: OnboardingNetworkId): Exclude<OnboardingNetworkId, 'eurosky'> {
  return network === 'eurosky' ? 'bluesky' : network
}

export type AppSyncNetworks = 'bluesky' | 'mastodon' | 'fediverse' | 'youtube' | 'both' | `${string}_${string}`

/** `networks` des événements : le réseau, `both` pour Bluesky + Mastodon, sinon les noms joints par `_`. */
export function syncUmamiNetworks(networks: readonly OnboardingNetworkId[]): AppSyncNetworks {
  const names = [...new Set(networks.map(syncUmamiNetwork))].sort()
  if (names.length === 2 && names[0] === 'bluesky' && names[1] === 'mastodon') return 'both'
  return names.join('_') as AppSyncNetworks
}

/* ── Membre qui revient : la différence plutôt que le total (05/11) ───────────────────── */

/**
 * Un réseau Bluesky ou Mastodon DÉJÀ importé n'a ni barre de progression ni total « 412 contacts
 * récupérés » : à la fin, ce qui a changé depuis la connexion d'avant (synchros d'activité, silencieuses,
 * comprises : 28/12), abonnements et abonnés à part (GET /api/network-sync/changes, migrations 120 et 211) ; rien de changé → pas de bandeau. Un premier
 * import, YouTube et les archives gardent le bandeau d'avant. Route illisible : le bandeau d'avant.
 */
export type SyncChangesProvider = SyncChanges['provider']

export function isChangesProvider(provider: AppSyncProvider): provider is SyncChangesProvider {
  return provider === 'bluesky' || provider === 'mastodon'
}

/** Au plus 10 ids par lecture (borne de la route). */
const CHANGES_MAX_IDS = 10

/** Les ids des jobs Bluesky / Mastodon à lire : un job suivi en porte plusieurs (`jobKey`, ids joints par `+`). */
export function syncChangesJobIds(jobs: readonly Pick<AppSyncJob, 'id' | 'provider'>[]): string[] {
  const ids = new Set<string>()
  for (const job of jobs) {
    if (!isChangesProvider(job.provider)) continue
    for (const id of job.id.split('+')) if (/^\d{1,19}$/.test(id)) ids.add(id)
  }
  return [...ids].sort().slice(0, CHANGES_MAX_IDS)
}

/** La différence d'un réseau déjà importé ; null : premier import, réseau sans différence, ou inconnu. */
export function returningChanges(changes: readonly SyncChanges[] | null, provider: AppSyncProvider): SyncChanges | null {
  if (!changes || !isChangesProvider(provider)) return null
  const row = changes.find((candidate) => candidate.provider === provider)
  return row && !row.firstImport ? row : null
}

/** Rien en plus, rien en moins (un « en moins » inconnu ne compte pas). */
export function syncChangesEmpty(changes: SyncChanges): boolean {
  return changes.followings.added === 0 && changes.followers.added === 0 && !changes.followings.removed && !changes.followers.removed
}

/**
 * Les barres du bandeau « en cours » d'un détour ou d'un membre qui revient : seulement s'il y a un
 * premier import à suivre (ou un réseau sans différence : YouTube). Sinon (05/11) : le seul
 * « Récupération de vos contacts en cours… ». `changes` : 'error' → les barres, comme avant ; null →
 * pas encore lu : sans barre pour l'instant. Sans job visible (job du détour pas encore créé) : idem.
 */
export function runningBarsWanted(jobs: readonly Pick<AppSyncJob, 'provider'>[], changes: readonly SyncChanges[] | 'error' | null): boolean {
  if (changes === 'error') return true
  if (jobs.some((job) => !isChangesProvider(job.provider))) return true
  if (jobs.length === 0 || changes === null) return false
  return jobs.some((job) => returningChanges(changes, job.provider) === null)
}

/**
 * Le bandeau de fin n'a rien à dire : aucun échec, et chaque réseau récupéré est un réseau déjà
 * importé sans changement. Il ne s'affiche pas (ses jobs sont tout de même marqués vus).
 */
export function finishedBannerSilent(
  succeeded: readonly Pick<AppSyncJob, 'provider'>[],
  failed: readonly unknown[],
  changes: readonly SyncChanges[] | null,
): boolean {
  if (failed.length > 0 || succeeded.length === 0 || !changes) return false
  return succeeded.every((job) => {
    const row = returningChanges(changes, job.provider)
    return row !== null && syncChangesEmpty(row)
  })
}

/**
 * Une récupération finie apporte-t-elle des contacts à suivre (17/12 : « tout suivre » relancé pour un
 * membre en reconnexion automatique) ? Une archive X ; un sync Bluesky ou Mastodon, premier import ou
 * différence inconnue, ou qui a changé quelque chose. YouTube et LinkedIn : pas de contacts à suivre.
 */
export function syncDoneBringsContacts(
  succeeded: readonly Pick<AppSyncJob, 'provider'>[],
  changes: readonly SyncChanges[] | null,
): boolean {
  return succeeded.some((job) => {
    if (job.provider === 'twitter') return true
    if (!isChangesProvider(job.provider)) return false
    const row = returningChanges(changes, job.provider)
    return row === null || !syncChangesEmpty(row)
  })
}

/** L'onglet de Relations où mène le bandeau d'un membre qui revient (05/11). */
export type ChangesTab = 'followers' | 'following'

/**
 * L'onglet de ce qui a changé : « Vous suit » si des abonnés sont arrivés ou partis, sinon « Suivi »
 * si des abonnements ont changé ; les deux → « Vous suit » (05/11). Rien : null (l'onglet
 * d'arrivée de Relations).
 */
export function changesTab(rows: readonly (SyncChanges | null | undefined)[]): ChangesTab | null {
  const changed = (count: SyncChanges['followers']) => count.added > 0 || !!count.removed
  if (rows.some((row) => row && changed(row.followers))) return 'followers'
  if (rows.some((row) => row && changed(row.followings))) return 'following'
  return null
}

/** `/app/network`, ouvert sur cet onglet. */
export function relationsTabPath(tab: ChangesTab | null): string {
  return tab ? `${V3_APP_NETWORK_PATH}?${V3_RELATIONS_TAB_PARAM}=${tab}` : V3_APP_NETWORK_PATH
}
