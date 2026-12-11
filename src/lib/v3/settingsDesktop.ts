import {
  V3_APP_SETTINGS_PATH,
  V3_SETTINGS_ARCHIVE_PATH,
  V3_SETTINGS_CONSENT_PATH,
  V3_SETTINGS_IDENTITY_PATH,
  V3_SETTINGS_CHANGELOG_PATH,
  V3_SETTINGS_LEGAL_PATH,
  V3_SETTINGS_NEWSLETTERS_PATH,
  V3_SETTINGS_HISTORY_PATH,
  V3_SETTINGS_BOOKMARKS_PATH,
  V3_SETTINGS_SUPPORT_PATH,
} from './routes'

/**
 * La page Réglages desktop (DK8, esquisse D10 `146:10221` ; état : `docs/etat/ETAT_desktop.md`).
 *
 * À partir de 1024px, les Réglages restent une page à part, sans carte ni panneau (06/11) :
 * le titre et le thème en haut, **les sections à gauche**, à droite **la section choisie, seule**
 * (06/11 : un clic sur « Mes réseaux » n'affiche que Mes réseaux ; le défilement jusqu'à la
 * carte faisait une animation bizarre). Les sections sont **celles du mobile, telles quelles**
 * (06/11, plutôt que les sept entrées de l'esquisse) — mêmes titres, mêmes lignes —,
 * Mes réseaux et Mes archives sous une seule entrée, « Réseaux et archives » (06/11 : seule,
 * la section des archives paraissait vide ; comme D10). Sous le seuil, rien ne change : toutes les
 * sections, l'une sous l'autre.
 */
/** « À propos » en dernier (10/11), comme sur mobile ; ses sous-pages : Mentions légales, Historique des versions (11/12). */
export const SETTINGS_SECTIONS = ['networks', 'data', 'account', 'about'] as const
export type SettingsSectionKey = (typeof SETTINGS_SECTIONS)[number]

/** La section montrée sans choix (l'arrivée sur les Réglages) : la première. */
export const DEFAULT_SETTINGS_SECTION: SettingsSectionKey = 'networks'

/** Le paramètre d'adresse de la section choisie (`/app/settings?section=data`). */
export const SETTINGS_SECTION_PARAM = 'section'

/** La section d'une adresse ; absente ou inconnue : la première. */
export function settingsSectionFromParam(value: string | null | undefined): SettingsSectionKey {
  return SETTINGS_SECTIONS.find((section) => section === value) ?? DEFAULT_SETTINGS_SECTION
}

/** L'adresse d'une section : la page des Réglages, la section choisie (d'une sous-page aussi). */
export function settingsSectionHref(section: SettingsSectionKey): string {
  return `${V3_APP_SETTINGS_PATH}?${SETTINGS_SECTION_PARAM}=${section}`
}

/** L'ancre d'une section dans la page des Réglages (`id` de sa `SettingsSection`, la première de l'entrée). */
export function settingsSectionAnchorId(section: SettingsSectionKey): string {
  return `settings-${section}`
}

/**
 * Le lien vers une section, d'ailleurs que des Réglages (la prise de Relations vers « Mes données »,
 * 16/11) : desktop, `?section=` l'affiche seule ; mobile, l'ancre fait défiler jusqu'à elle (le
 * saut à l'ancre du navigateur et du routeur, aucune mesure).
 */
export function settingsSectionLink(section: SettingsSectionKey): string {
  return `${settingsSectionHref(section)}#${settingsSectionAnchorId(section)}`
}

/** Umami (06/11) : un nom par entrée du menu. */
export const SETTINGS_NAV_EVENTS = {
  networks: 'settings_nav_networks_click',
  data: 'settings_nav_data_click',
  account: 'settings_nav_account_click',
  about: 'settings_nav_about_click',
} as const satisfies Record<SettingsSectionKey, string>

/** La section d'où s'ouvre une sous-page : son entrée reste allumée pendant qu'on y est. */
const SUB_PAGE_SECTIONS: ReadonlyArray<readonly [string, SettingsSectionKey]> = [
  [V3_SETTINGS_CONSENT_PATH, 'data'],
  [V3_SETTINGS_SUPPORT_PATH, 'data'],
  [V3_SETTINGS_NEWSLETTERS_PATH, 'data'],
  [V3_SETTINGS_HISTORY_PATH, 'data'],
  [V3_SETTINGS_BOOKMARKS_PATH, 'data'],
  [V3_SETTINGS_IDENTITY_PATH, 'account'],
  [V3_SETTINGS_ARCHIVE_PATH, 'networks'],
  [V3_SETTINGS_LEGAL_PATH, 'about'],
  [V3_SETTINGS_CHANGELOG_PATH, 'about'],
]

/**
 * Où l'on est dans les Réglages : `main` (la page principale), `sub` (une sous-page ; `section` :
 * celle d'où elle s'ouvre), null hors des Réglages.
 */
export function settingsPlace(pathname: string): { kind: 'main' } | { kind: 'sub'; section: SettingsSectionKey | null } | null {
  const path = pathname.replace(/\/+$/, '')
  if (path === V3_APP_SETTINGS_PATH) return { kind: 'main' }
  if (!path.startsWith(`${V3_APP_SETTINGS_PATH}/`)) return null
  const match = SUB_PAGE_SECTIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))
  return { kind: 'sub', section: match ? match[1] : null }
}

/**
 * « Votre historique » a son entrée dans le menu de gauche desktop, sous « Mes données »
 * (13/11) : un lien vers la sous-page, allumé quand on y est (et « Mes données » ne l'est pas).
 */
export const SETTINGS_NAV_HISTORY_EVENT = 'settings_nav_history_click' as const

export function isSettingsHistoryPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '')
  return path === V3_SETTINGS_HISTORY_PATH || path.startsWith(`${V3_SETTINGS_HISTORY_PATH}/`)
}

/** « Mes signets » a aussi son entrée sous « Mes données » (26/11), comme « Mon historique ». */
export const SETTINGS_NAV_BOOKMARKS_EVENT = 'settings_nav_bookmarks_click' as const

export function isSettingsBookmarksPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '')
  return path === V3_SETTINGS_BOOKMARKS_PATH || path.startsWith(`${V3_SETTINGS_BOOKMARKS_PATH}/`)
}
