/**
 * Filtrer par plateforme (réunion du 17/12 ; Fanny, 17 et 18/12) : plusieurs plateformes à cocher, dans le
 * feed (Bluesky, Mastodon, YouTube) et dans Relations (X, Bluesky, Mastodon ; « À suivre » : Bluesky et
 * Mastodon). Règles pures, partagées par les deux écrans et par les routes.
 *
 * Une sélection est `null` (toutes les plateformes : pas de filtre) ou une liste non vide, sans doublon,
 * dans l'ordre de la liste de l'écran, qui ne les contient pas toutes. Une case au moins : la dernière
 * cochée ne se décoche pas. Retenue sur l'appareil (Fanny, 18/12), une clé par écran.
 */

export const FEED_FILTER_NETWORKS = ['bluesky', 'mastodon', 'youtube'] as const
export type FeedFilterNetwork = (typeof FEED_FILTER_NETWORKS)[number]

export const RELATIONS_FILTER_NETWORKS = ['twitter', 'bluesky', 'mastodon'] as const
export type RelationsFilterNetwork = (typeof RELATIONS_FILTER_NETWORKS)[number]

/** « À suivre » : on ne suit que sur Bluesky et Mastodon (jamais sur X). */
export const TO_FOLLOW_FILTER_NETWORKS = ['bluesky', 'mastodon'] as const

/** `/discover`, le feed des organisations (Fanny, 22/12) : il n'a pas de vidéo. */
export const DISCOVER_FILTER_NETWORKS = ['bluesky', 'mastodon'] as const
export type DiscoverFilterNetwork = (typeof DISCOVER_FILTER_NETWORKS)[number]

/** Une sélection : null = toutes. */
export type NetworkSelection<N extends string> = readonly N[] | null

/**
 * La sélection normalisée : dans l'ordre de `all`, sans doublon ni valeur inconnue ; null quand elle
 * est vide (rien de lisible) ou qu'elle contient tout `all`.
 */
export function normalizeNetworks<N extends string>(values: readonly string[] | null | undefined, all: readonly N[]): NetworkSelection<N> {
  if (!values) return null
  const wanted = new Set(values)
  const kept = all.filter((network) => wanted.has(network))
  if (kept.length === 0 || kept.length === all.length) return null
  return kept
}

/** La plateforme est-elle montrée ? (null = toutes) */
export function networkShown<N extends string>(selection: NetworkSelection<N>, network: N): boolean {
  return selection === null || selection.includes(network)
}

/**
 * Cocher ou décocher une case. Décocher la dernière cochée ne fait rien (une case au moins) : la même
 * sélection est rendue, l'écran la montre grisée.
 */
export function toggleNetwork<N extends string>(selection: NetworkSelection<N>, network: N, all: readonly N[]): NetworkSelection<N> {
  const current = selection ?? all
  if (current.includes(network)) {
    if (current.length === 1) return selection
    return normalizeNetworks(current.filter((value) => value !== network), all)
  }
  return normalizeNetworks([...current, network], all)
}

/** La case est-elle la dernière cochée (grisée, ne se décoche pas) ? */
export function isLastChecked<N extends string>(selection: NetworkSelection<N>, network: N, all: readonly N[]): boolean {
  const current = selection ?? all
  return current.length === 1 && current[0] === network
}

/** Le paramètre d'URL (`networks=bluesky,mastodon`) ; null quand il n'y a pas de filtre. */
export function networksParam<N extends string>(selection: NetworkSelection<N>): string | null {
  return selection && selection.length > 0 ? selection.join(',') : null
}

/** Motif du paramètre d'URL : des mots en minuscules séparés par des virgules (ni `=` ni `--`). */
export const NETWORKS_PARAM_PATTERN = /^[a-z]{1,16}(,[a-z]{1,16}){0,4}$/

/**
 * Lire le paramètre d'URL d'une route. `undefined` (absent) → null ; illisible, valeur inconnue ou
 * doublon → `invalid` (400 `ERR_SRV_VALIDATION`) ; toutes les plateformes → null.
 */
export function parseNetworksParam<N extends string>(raw: string | undefined, all: readonly N[]): NetworkSelection<N> | 'invalid' {
  if (raw === undefined) return null
  if (!NETWORKS_PARAM_PATTERN.test(raw)) return 'invalid'
  const values = raw.split(',')
  if (new Set(values).size !== values.length) return 'invalid'
  if (values.some((value) => !(all as readonly string[]).includes(value))) return 'invalid'
  return normalizeNetworks(values, all)
}

/**
 * La sélection réduite aux plateformes d'un sous-ensemble (« À suivre » : sans X). Une sélection qui
 * n'en garde aucune (X seul coché) ou les garde toutes vaut « toutes » pour ce sous-ensemble.
 */
export function restrictNetworks<N extends string, M extends N>(selection: NetworkSelection<N>, subset: readonly M[]): NetworkSelection<M> {
  return normalizeNetworks(selection, subset)
}

/**
 * Cocher ou décocher une case d'un sous-ensemble (« À suivre » : Bluesky, Mastodon). Les cases montrées sont la
 * sélection réduite au sous-ensemble ; les plateformes hors du sous-ensemble (X) gardent leur état : la
 * sélection rendue reste celle de tout l'écran. La dernière cochée du sous-ensemble ne se décoche pas.
 */
export function toggleNetworkInSubset<N extends string, M extends N>(
  selection: NetworkSelection<N>,
  network: M,
  subset: readonly M[],
  all: readonly N[],
): NetworkSelection<N> {
  const restricted = restrictNetworks(selection, subset)
  const next = toggleNetwork(restricted, network, subset)
  if (next === restricted) return selection
  const outside = (selection ?? all).filter((value) => !(subset as readonly string[]).includes(value))
  return normalizeNetworks([...outside, ...(next ?? subset)], all)
}

/* ── Mémoire sur l'appareil ─────────────────────────────────────────────── */

/** Clés `localStorage` (Fanny, 18/12 : retenu sur l'appareil). */
export const FEED_NETWORKS_STORAGE_KEY = 'op.v3.feedNetworks'
export const RELATIONS_NETWORKS_STORAGE_KEY = 'op.v3.relationsNetworks'

/** Événement de la fenêtre quand une sélection change (le panneau desktop et l'écran restent d'accord). */
export const NETWORKS_CHANGE_EVENT = 'op:v3-networks-change'

export function readStoredNetworks<N extends string>(key: string, all: readonly N[]): NetworkSelection<N> {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === 'string')) return null
    return normalizeNetworks(parsed as string[], all)
  } catch {
    return null
  }
}

export function writeStoredNetworks<N extends string>(key: string, selection: NetworkSelection<N>): void {
  if (typeof window === 'undefined') return
  try {
    if (selection === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(selection))
    window.dispatchEvent(new CustomEvent(NETWORKS_CHANGE_EVENT, { detail: { key } }))
  } catch {
    // Stockage refusé (navigation privée, quota) : le choix ne se pose pas, les cases restent comme avant.
  }
}

/* ── Relations ──────────────────────────────────────────────────────────── */

/** Le nombre de lectures de la base qu'une page filtrée s'autorise pour se remplir (choix de la session, 18/12). */
export const RELATIONS_FILTER_MAX_READS = 4

/**
 * Une ligne de Relations sous le filtre (Fanny, 18/12) : gardée quand la personne a un compte sur au moins une
 * plateforme cochée ; dans « À suivre », quand on peut la suivre sur une plateforme cochée (ses cibles Bluesky
 * ou Mastodon, quel que soit leur état : une ligne grisée reste dans sa plateforme).
 */
export function relationRowShown(
  tab: 'to_follow' | 'followers' | 'following' | 'mutual',
  row: { accounts: readonly { network: string }[]; follow: { targets: readonly { network: string }[] } | null },
  selection: NetworkSelection<RelationsFilterNetwork>,
): boolean {
  if (tab === 'to_follow') {
    const kept = restrictNetworks(selection, TO_FOLLOW_FILTER_NETWORKS)
    if (kept === null) return true
    return (row.follow?.targets ?? []).some((target) => (kept as readonly string[]).includes(target.network))
  }
  if (selection === null) return true
  return row.accounts.some((account) => (selection as readonly string[]).includes(account.network))
}
