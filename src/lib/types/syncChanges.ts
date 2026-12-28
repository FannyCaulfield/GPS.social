/**
 * GET /api/network-sync/changes — ce qui a changé sur Bluesky ou Mastodon depuis la connexion d'avant,
 * synchros d'activité comprises (migrations 120 et 211, `network.get_sync_changes`). Le bandeau de fin de récupération de l'app s'en
 * sert pour un membre qui revient (05/11/2026).
 */
export type SyncChangeCount = {
  added: number
  /** null : la lecture de ce sens a été coupée par le plafond de pages du worker, le compte serait faux. */
  removed: number | null
}

export type SyncChanges = {
  provider: 'bluesky' | 'mastodon'
  /** Aucune relation de ce réseau vue avant ce sync : c'est un premier import, pas une différence. */
  firstImport: boolean
  followings: SyncChangeCount
  followers: SyncChangeCount
}

export type SyncChangesResponse = { changes: SyncChanges[] }
