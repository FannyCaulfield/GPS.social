export interface PlatformStats {
  total: number;
  hasFollowed: number;
  notFollowed: number;
}

export interface UserCompleteStats {
  connections: {
    followers: number;
    following: number;
    totalEffectiveFollowers: number;
  };
  matches: {
    bluesky: PlatformStats;
    mastodon: PlatformStats;
  };
  updated_at: string;
}

export interface GlobalStats {
  users: {
    total: number;
    onboarded: number;
  };
  connections: {
    followers: number;
    following: number;
    withHandle: number;
    withHandleBluesky: number;
    withHandleMastodon: number;
    followedOnBluesky: number;
    followedOnMastodon: number;
    /**
     * Relations vues pour la première fois dans les dernières 24 h, tous comptes confondus
     * (`network.count_new_relations_24h()`, migration 042). Porté par `/api/stats/total` seulement ;
     * absent de `/api/stats/public` et des événements SSE `stats:global`. Omis quand le nombre est inconnu.
     */
    newLast24h?: number;
  };
  /** Porté par `/api/stats/total` et `/api/stats/public`. Absent des événements SSE `stats:global`. */
  communities?: {
    total: number;
  };
  updated_at: string;
}

export interface ReconnectionStats {
  connections: number;
  blueskyMappings: number;
  sources: number;
}

export interface RawStatsData {
  count: number;
}

export interface StatsError {
  error: string;
  status: number;
}

export interface StatsResponse {
  total_followers: number;
  total_following: number;
  total_sources: number;
}

export type UserStats = {
  following: number;
  followers: number;
}
/**
 * GET /api/stats/relations — « Mes relations (133/332) » de l'écran Relations v3 (29/09/2026).
 * Même univers que l'onglet À suivre : une personne = un suivi de l'archive X dont l'identité a un
 * compte Bluesky et/ou Mastodon. Calcul : network.my_relations_counts (migration 047).
 */
export interface RelationsCounts {
  /** Reconnexions effectives : suivies via GPS.social sur au moins un réseau (le 133). */
  reconnected: number;
  /** Reconnexions possibles au maximum, comptes introuvables exclus, réseau lié ou non (le 332). */
  reconnectable: number;
}
