/**
 * Les réglages de la carte posés dans `/admin` › Réglages › La carte (réunion du 17/12, Fanny :
 * « deux réglages dans /admin pour tester sur la beta ») — pur, lu par le serveur (le layout de `/app`,
 * la page `/discover`) et par la carte. Les valeurs par défaut = la carte d'avant (rien ne change tant
 * que personne n'y touche).
 *
 * - `sizeDegree` : le degré qui fait la taille des comptes — `none` (tous à 4 px, l'opacité selon le
 *   degré Twitter : la carte d'avant), `twitter` (la colonne `degree`, liens des archives X), `bm` (les
 *   liens Bluesky + Mastodon, 199). Avec un degré : 4 px pour les petits, 8 px pour les gros à
 *   l'arrivée, le zoom double tout (jusqu'à 16 px), même opacité pour tous (Fanny, 18/12).
 * - `minPx`, `maxPx` (Fanny, 18/12 : « rendre modifiable la taille minimum et maxi des nodes ») : le diamètre
 *   des plus petits et des plus gros comptes à l'arrivée, avec un degré (4 et 8 px par défaut, de 1 à 24 px,
 *   le plus petit jamais au-dessus du plus gros) ; le zoom double tout. Sans degré (`none`), sans effet.
 * - `accountsFrom` : l'échelle où les comptes apparaissent — `network` (l'échelle Réseau, avant) ou
 *   `clusters` (dès l'échelle des sous-communautés, par-dessus leurs bulles ; à l'échelle Communautés,
 *   les bulles seules). La limite du dézoom ne bouge pas.
 *
 * - `layout`, `stretch` (réunion du 17/12 : l'étirement fixe, le même partout ; Fanny, 21/12 : « faudrait tester en
 *   vrai, un sélecteur dans le panneau admin ») : la disposition de la carte, à comparer sur la beta avant d'écrire
 *   quoi que ce soit en base — `auto` (aujourd'hui : tournée partout, desktop étiré selon l'écran, `autoMapStretch`,
 *   mobile non étiré), `turned` (A : tournée partout, étirée de `stretch` partout), `mixed` (B : étirée de `stretch`
 *   partout, droite sur mobile, tournée sur desktop), `real` (C : sans étirement, tournée sur mobile, droite sur
 *   desktop). `stretch` de 1 à 5, sans effet pour `auto` et `real`. Le mode expert garde l'aspect réel (étirement 1),
 *   dans la rotation de la disposition.
 *
 * Gardés dans Redis sans expiration (`mapSettingsService`) ; une valeur illisible = la valeur par défaut.
 */
import type { MapDegreeSource } from '@/lib/types/graphMap'

export const MAP_SIZE_DEGREES = ['none', 'twitter', 'bm'] as const
export type MapSizeDegree = (typeof MAP_SIZE_DEGREES)[number]

export const MAP_ACCOUNTS_FROM = ['network', 'clusters'] as const
export type MapAccountsFrom = (typeof MAP_ACCOUNTS_FROM)[number]

export const MAP_LAYOUTS = ['auto', 'turned', 'mixed', 'real'] as const
export type MapLayout = (typeof MAP_LAYOUTS)[number]

/** Les bornes de l'étirement fixe (A et B), comme `?etirement=` (view.ts, `MAX_MAP_STRETCH`). */
export const MAP_STRETCH_RANGE = { min: 1, max: 5 } as const

/** Les bornes du diamètre d'un compte réglable dans `/admin`, en pixels (entiers). */
export const MAP_NODE_PX = { min: 1, max: 24 } as const

export type MapDisplaySettings = {
  sizeDegree: MapSizeDegree
  accountsFrom: MapAccountsFrom
  minPx: number
  maxPx: number
  layout: MapLayout
  stretch: number
}

export const DEFAULT_MAP_SETTINGS: MapDisplaySettings = {
  sizeDegree: 'none',
  accountsFrom: 'network',
  minPx: 4,
  maxPx: 8,
  layout: 'auto',
  stretch: 2,
}

/** Un étirement fixe réglable : un nombre de 1 à 5. */
export function isMapStretch(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MAP_STRETCH_RANGE.min && value <= MAP_STRETCH_RANGE.max
}

/** Un diamètre réglable : un entier dans les bornes. */
export function isNodePx(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= MAP_NODE_PX.min && (value as number) <= MAP_NODE_PX.max
}

/** Une valeur lue (Redis, corps d'une requête) : champ par champ, la valeur par défaut si illisible. */
export function parseMapSettings(raw: unknown): MapDisplaySettings {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const sizeDegree = (MAP_SIZE_DEGREES as readonly unknown[]).includes(value.sizeDegree)
    ? (value.sizeDegree as MapSizeDegree)
    : DEFAULT_MAP_SETTINGS.sizeDegree
  const accountsFrom = (MAP_ACCOUNTS_FROM as readonly unknown[]).includes(value.accountsFrom)
    ? (value.accountsFrom as MapAccountsFrom)
    : DEFAULT_MAP_SETTINGS.accountsFrom
  // Les deux tailles vont ensemble : l'une illisible, ou la plus petite au-dessus de la plus grosse → celles par défaut.
  const sizesOk = isNodePx(value.minPx) && isNodePx(value.maxPx) && value.minPx <= value.maxPx
  const minPx = sizesOk ? (value.minPx as number) : DEFAULT_MAP_SETTINGS.minPx
  const maxPx = sizesOk ? (value.maxPx as number) : DEFAULT_MAP_SETTINGS.maxPx
  const layout = (MAP_LAYOUTS as readonly unknown[]).includes(value.layout) ? (value.layout as MapLayout) : DEFAULT_MAP_SETTINGS.layout
  const stretch = isMapStretch(value.stretch) ? value.stretch : DEFAULT_MAP_SETTINGS.stretch
  return { sizeDegree, accountsFrom, minPx, maxPx, layout, stretch }
}

/**
 * La rotation et l'étirement d'une carte, selon la disposition réglée : `desktop` = la carte du layout desktop
 * (`DesktopMapStage`) ou `/discover` sur desktop ; `expert` = le mode expert (l'aspect réel, Fanny, 18/12).
 * `stretch: 'auto'` : le facteur qui remplit l'écran (`autoMapStretch`), calculé par la carte à l'arrivée.
 */
export function mapFrameOf(
  settings: Pick<MapDisplaySettings, 'layout' | 'stretch'>,
  { desktop, expert }: { desktop: boolean; expert: boolean },
): { stretch: number | 'auto'; turned: boolean } {
  const turned = settings.layout === 'mixed' ? desktop : settings.layout === 'real' ? !desktop : true
  if (expert || settings.layout === 'real') return { stretch: 1, turned }
  if (settings.layout === 'auto') return { stretch: desktop ? 'auto' : 1, turned }
  return { stretch: settings.stretch, turned }
}

/** Les rayons des comptes à l'arrivée (`sizedNodeRadius`), depuis les diamètres réglés. */
export function nodeSizesOf(settings: Pick<MapDisplaySettings, 'minPx' | 'maxPx'>): { minRadiusPx: number; maxRadiusPx: number } {
  return { minRadiusPx: settings.minPx / 2, maxRadiusPx: settings.maxPx / 2 }
}

/** Le degré à demander aux routes du fond et des tuiles : `bm` seulement quand il fait la taille. */
export function degreeSourceOf(settings: MapDisplaySettings): MapDegreeSource {
  return settings.sizeDegree === 'bm' ? 'bm' : 'twitter'
}

/** Le paramètre d'URL du degré (`&deg=bm`), vide pour le degré Twitter : l'URL d'avant, son cache. */
export function degreeQuery(settings: MapDisplaySettings): string {
  return degreeSourceOf(settings) === 'bm' ? '&deg=bm' : ''
}
