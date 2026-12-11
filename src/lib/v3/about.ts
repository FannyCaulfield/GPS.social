import { PRIVACY_POLICY_PATH, PUBLIC_DONATE_PATH, PUBLIC_HOWTO_PATH, PUBLIC_LEGAL_PATH, V3_SETTINGS_CHANGELOG_PATH, V3_SETTINGS_LEGAL_PATH } from './routes'
import type { UmamiEvent } from './umami'

/**
 * « À propos » (10/11 ; esquisses F1 `173:8909` et M1 `174:9023`, fichier des maquettes,
 * section `124:7408` ; état : `docs/etat/ETAT_a_propos.md`) : un seul contenu, deux emballages —
 * la carte ouverte depuis le bas de la barre latérale desktop (`DesktopRailAbout`) et la section
 * « À propos » des Réglages, mobile et desktop (`SettingsAboutRows`).
 *
 * Cinq liens, dans cet ordre : la politique de confidentialité (la page publique de l'ancien
 * front, dans un nouvel onglet : la carte et le panneau restent où ils sont), les mentions légales
 * (une sous-page des Réglages), le code source (GitLab, dans un nouvel onglet), l'historique des
 * versions (une sous-page des Réglages, 11/12 ; `src/lib/v3/changelog.ts`), « Contacter
 * l'équipe » (la SupportSheet du v3, sans code d'erreur joint).
 */
export const ABOUT_LINKS = ['privacy', 'legal', 'source', 'changelog', 'contact'] as const
export type AboutLink = (typeof ABOUT_LINKS)[number]

/** Le dépôt public du code, sur le GitLab de l'IN2P3 (depuis le 10/11). */
export const SOURCE_CODE_URL = 'https://gitlab.in2p3.fr/iscpif/openportability/openportability-app'

/** Les versions du dépôt public (ses tags), citées par l'historique des versions (11/12). */
export const SOURCE_CODE_TAGS_URL = `${SOURCE_CODE_URL}/-/tags`

export type AboutTarget =
  | { kind: 'page'; href: string }
  | { kind: 'newTab'; href: string }
  | { kind: 'contact' }

/** Où mène chaque lien : une page de l'app, un nouvel onglet, ou la SupportSheet. */
export const ABOUT_TARGETS: Record<AboutLink, AboutTarget> = {
  privacy: { kind: 'newTab', href: PRIVACY_POLICY_PATH },
  legal: { kind: 'page', href: V3_SETTINGS_LEGAL_PATH },
  source: { kind: 'newTab', href: SOURCE_CODE_URL },
  changelog: { kind: 'page', href: V3_SETTINGS_CHANGELOG_PATH },
  contact: { kind: 'contact' },
}

/** Umami (10/11 ; l'historique des versions le 11/12) : un nom par lien et par endroit. L'ouverture de la carte : `rail_about_click`. */
export const ABOUT_EVENTS = {
  rail: {
    privacy: 'rail_about_privacy_click',
    legal: 'rail_about_legal_click',
    source: 'rail_about_source_click',
    changelog: 'rail_about_changelog_click',
    contact: 'rail_about_contact_click',
  },
  settings: {
    privacy: 'settings_about_privacy_click',
    legal: 'settings_about_legal_click',
    source: 'settings_about_source_click',
    changelog: 'settings_about_changelog_click',
    contact: 'settings_about_contact_click',
  },
} as const satisfies Record<'rail' | 'settings', Record<AboutLink, UmamiEvent>>

/**
 * Les liens vers les pages sans compte (26/11 ; `PublicLinks`) : « Comment ça marche » (le tutoriel,
 * 10/12), « Soutenir », « Confidentialité », « Mentions légales », côte à côte, dans cet ordre — sous
 * « Explorer incognito » de la Landing, et dans `/discover` (le panneau desktop, sous le bouton du bas sur mobile).
 */
export const PUBLIC_LINKS = ['howto', 'donate', 'privacy', 'legal'] as const
export type PublicLink = (typeof PUBLIC_LINKS)[number]

export const PUBLIC_LINK_TARGETS: Record<PublicLink, string> = {
  howto: PUBLIC_HOWTO_PATH,
  donate: PUBLIC_DONATE_PATH,
  privacy: PRIVACY_POLICY_PATH,
  legal: PUBLIC_LEGAL_PATH,
}

/** Umami (26/11 ; « Comment ça marche » le 10/12) : un nom par lien et par page d'origine. */
export const PUBLIC_LINK_EVENTS = {
  landing: { howto: 'landing_howto_click', donate: 'landing_donate_click', privacy: 'landing_privacy_click', legal: 'landing_legal_click' },
  discover: { howto: 'discover_howto_click', donate: 'discover_donate_click', privacy: 'discover_privacy_click', legal: 'discover_legal_click' },
} as const satisfies Record<'landing' | 'discover', Record<PublicLink, UmamiEvent>>
