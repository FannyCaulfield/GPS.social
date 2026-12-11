import { V3_APP_COMMUNITY_PATH, V3_APP_FEED_PATH, V3_APP_NETWORK_PATH, V3_APP_SEARCH_PATH } from './routes'
import { settingsSectionLink } from './settingsDesktop'
import type { UmamiEvent } from './umami'

/**
 * La page « Comment ça marche » (10/12/2026) :
 * six sections, chacune avec un lien « → » vers son écran quand on a un compte. Publique  :
 * `/comment-ca-marche` sans compte (ni liens, ni « Revoir les astuces »), `/app/comment-ca-marche` dans l'app.
 */
export const HOWTO_SECTIONS = ['contacts', 'map', 'follow', 'feed', 'search', 'data'] as const
export type HowtoSection = (typeof HOWTO_SECTIONS)[number]

/**
 * Où mène le lien « → » d'une section (chemins de `routes.ts`). « Retrouver vos contacts » : la section
 * « Réseaux et archives » des Réglages (ses « + Connecter » et le dépôt d'archive) ; « Vos données » : la
 * section « Mes données ».
 */
export const HOWTO_TARGETS: Record<HowtoSection, string> = {
  contacts: settingsSectionLink('networks'),
  map: V3_APP_COMMUNITY_PATH,
  follow: V3_APP_NETWORK_PATH,
  feed: V3_APP_FEED_PATH,
  search: V3_APP_SEARCH_PATH,
  data: settingsSectionLink('data'),
}

/** Umami  : `howto_<section>_click`. */
export function howtoSectionEvent(section: HowtoSection): UmamiEvent {
  return `howto_${section}_click` as UmamiEvent
}
