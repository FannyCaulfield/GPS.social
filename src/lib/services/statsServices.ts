import { StatsRepository } from "@/lib/repositories/statsRepository";
import { UserCompleteStats, GlobalStats, ReconnectionStats } from "@/lib/types/stats";
import { communityCatalogService } from "@/lib/services/communityCatalogService";

// `getCommunitiesTotal` et `getNewRelationsLast24h` n'existent que sur `pgStatsRepository` ;
// l'ancien `StatsRepository` reste accepté.
type StatsSource = StatsRepository & {
  getCommunitiesTotal?: () => Promise<number | null>;
  getNewRelationsLast24h?: () => Promise<number | null>;
};

export class StatsService {
    private repository: StatsSource;
    
    constructor(repository: StatsSource) {
      this.repository = repository;
    }
    
    async getGlobalStats(): Promise<GlobalStats> {
      return this.repository.getGlobalStats();
    }

    /**
     * Les stats globales, plus `communities.total`. Le champ est omis quand le nombre est
     * inconnu : un 0 affiché serait un mensonge.
     *
     * Le nombre de communautés est celui du catalogue de la version en cours du graphe
     * (`communityCatalogService`, le même que la carte et `/discover` ; 16/11 : la Landing
     * et `/discover` disaient deux chiffres différents) ; `cache.global_stats_cache.communities_total`
     * (calculé sur l'ancien graphe) ne sert plus que si le catalogue est illisible.
     */
    async getGlobalStatsWithCommunities(): Promise<GlobalStats> {
      const [stats, catalog] = await Promise.all([
        this.repository.getGlobalStats(),
        communityCatalogService.current().catch(() => null),
      ]);
      const fromCatalog = catalog && catalog.communities.length > 0 ? catalog.communities.length : null;
      const communitiesTotal = fromCatalog ?? (await (this.repository.getCommunitiesTotal?.() ?? Promise.resolve(null)));

      return {
        ...stats,
        ...(communitiesTotal !== null ? { communities: { total: communitiesTotal } } : {}),
      };
    }

    /**
     * Les stats de `/api/stats/total` : les précédentes, plus `connections.newLast24h`. Le champ
     * est omis quand le nombre est inconnu (migration 042 absente, base en échec). Pas sur
     * `/api/stats/public`, qui garde `getGlobalStatsWithCommunities`.
     */
    async getGlobalStatsWithNewRelations(): Promise<GlobalStats> {
      const [stats, newLast24h] = await Promise.all([
        this.getGlobalStatsWithCommunities(),
        this.repository.getNewRelationsLast24h?.() ?? Promise.resolve(null),
      ]);

      if (newLast24h === null) return stats;
      return { ...stats, connections: { ...stats.connections, newLast24h } };
    }

    async getUserStats(userId: string, has_onboard: boolean): Promise<UserCompleteStats> {
      return this.repository.getUserCompleteStats(userId, has_onboard);
    }

    async getReconnectionStats(): Promise<ReconnectionStats> {
      const globalStats = await this.repository.getGlobalStats();
      
      return {
        connections: globalStats.connections.followers + globalStats.connections.following,
        blueskyMappings: globalStats.connections.withHandle,
        sources: globalStats.users.total
      };
    }

    async refreshUserStats(userId: string, has_onboard: boolean): Promise<void> {
      return this.repository.refreshUserStatsCache(userId, has_onboard);
    }

    async refreshGlobalStats(): Promise<void> {
      return this.repository.refreshGlobalStatsCache();
    }
}