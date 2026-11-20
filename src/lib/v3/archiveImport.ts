import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive'
import {
  V3_APP_NETWORK_PATH,
  V3_APP_SETTINGS_PATH,
  V3_ARCHIVE_FROM_PARAM,
  V3_ARCHIVE_NETWORK_PARAM,
  V3_SETTINGS_ARCHIVE_PATH,
} from '@/lib/v3/routes'

/**
 * Import d'une archive X ou LinkedIn par un membre, depuis l'app (04/11) — règles pures.
 * Deux entrées : le bandeau d'« À suivre » de Relations (tant qu'une archive reste à importer, une
 * croix retenue sur l'appareil) et les lignes « Mes archives » des Réglages ; un seul écran de
 * dépôt, dans l'app (`/app/settings/archive`). La fin de l'import : le bandeau du haut de l'app.
 */

export const ARCHIVE_NETWORKS: readonly ArchiveNetwork[] = ['twitter', 'linkedin']

/** Le dernier import d'une archive, dans la forme de useArchiveImportProgress. */
export type ArchiveImportState = { network: ArchiveNetwork; progress: { state: string } }

/**
 * - `none` : jamais importée ; `failed` : le dernier import a échoué (à refaire) ;
 * - `running` : un import tourne ; `imported` : le dernier import a réussi.
 * X : une seule archive (la route refuse la deuxième) ; LinkedIn : la route en accepte une autre.
 */
export type ArchiveStatus = 'none' | 'running' | 'imported' | 'failed'

export function archiveStatus(archives: readonly ArchiveImportState[], network: ArchiveNetwork): ArchiveStatus {
  const archive = archives.find((candidate) => candidate.network === network)
  if (!archive) return 'none'
  switch (archive.progress.state) {
    case 'done':
      return 'imported'
    case 'error':
      return 'failed'
    default:
      return 'running'
  }
}

/** Les archives à proposer (bandeau de Relations) : ni importées, ni en cours. */
export function archivesToOffer(archives: readonly ArchiveImportState[]): ArchiveNetwork[] {
  return ARCHIVE_NETWORKS.filter((network) => {
    const status = archiveStatus(archives, network)
    return status === 'none' || status === 'failed'
  })
}

/** Une ligne des Réglages mène-t-elle à l'écran de dépôt ? X importée : non ; LinkedIn : à nouveau. */
export function archiveCanImport(network: ArchiveNetwork, status: ArchiveStatus): boolean {
  if (status === 'running') return false
  return !(network === 'twitter' && status === 'imported')
}

export type ArchiveFrom = 'relations' | 'settings'

/** L'écran de dépôt, pour un réseau (null : l'un ou l'autre) et d'où l'on vient. */
export function archivePagePath(network: ArchiveNetwork | null, from: ArchiveFrom): string {
  const params = new URLSearchParams()
  if (network) params.set(V3_ARCHIVE_NETWORK_PARAM, network)
  if (from === 'relations') params.set(V3_ARCHIVE_FROM_PARAM, from)
  const query = params.toString()
  return query ? `${V3_SETTINGS_ARCHIVE_PATH}?${query}` : V3_SETTINGS_ARCHIVE_PATH
}

export function parseArchiveNetwork(value: unknown): ArchiveNetwork | null {
  return value === 'twitter' || value === 'linkedin' ? value : null
}

export function parseArchiveFrom(value: unknown): ArchiveFrom {
  return value === 'relations' ? 'relations' : 'settings'
}

/** Où revient l'écran de dépôt : Relations ou les Réglages. */
export function archiveReturnPath(from: ArchiveFrom): string {
  return from === 'relations' ? V3_APP_NETWORK_PATH : V3_APP_SETTINGS_PATH
}

const BANNER_DISMISSED_KEY = 'op.v3.archiveBannerDismissed'

/** La croix du bandeau de Relations, retenue sur l'appareil (04/11). */
export function readArchiveBannerDismissed(): boolean {
  try {
    return window.localStorage.getItem(BANNER_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function dismissArchiveBanner() {
  try {
    window.localStorage.setItem(BANNER_DISMISSED_KEY, '1')
  } catch {
    // Stockage bloqué : le bandeau reviendra à la visite suivante.
  }
}
