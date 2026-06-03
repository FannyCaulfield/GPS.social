/**
 * Repository Redis pour les opérations de matching
 * Gère la récupération des handles Bluesky/Mastodon depuis les mappings Redis
 */

import redis from '../redis'
import logger from '../log_utils'
import { queryPublic } from '../database'

export interface SocialHandles {
  twitterId: string
  bluesky?: {
    username: string
    id?: string
  }
  mastodon?: {
    id: string
    username: string
    instance: string
  }
}

export const redisMatchingRepository = {
  /**
   * Fallback DB pour les IDs manquants dans Redis.
   * Lit directement depuis identity.platform_accounts (source canonique).
   */
  async fetchMissingFromIdentity(
    missingIds: string[]
  ): Promise<Map<string, { bluesky?: string; mastodon?: any }>> {
    if (missingIds.length === 0) return new Map()

    const result = await queryPublic(
      `SELECT
         t.platform_account_id as twitter_id,
         b.platform_username as bluesky_username,
         m.platform_username as mastodon_username,
         m.platform_account_id as mastodon_id,
         m.platform_instance as mastodon_instance
       FROM identity.platform_accounts t
       LEFT JOIN identity.platform_accounts b
         ON b.identity_id = t.identity_id AND b.platform = 'bluesky'
       LEFT JOIN identity.platform_accounts m
         ON m.identity_id = t.identity_id AND m.platform = 'mastodon'
       WHERE t.platform = 'twitter'
         AND t.platform_account_id = ANY($1)
         AND (b.id IS NOT NULL OR m.id IS NOT NULL)`,
      [missingIds]
    )

    const map = new Map<string, { bluesky?: string; mastodon?: any }>()
    for (const row of result.rows) {
      const entry: { bluesky?: string; mastodon?: any } = {}
      if (row.bluesky_username) {
        entry.bluesky = row.bluesky_username
      }
      if (row.mastodon_username && row.mastodon_instance) {
        entry.mastodon = {
          id: String(row.mastodon_id),
          username: row.mastodon_username,
          instance: row.mastodon_instance,
        }
      }
      if (entry.bluesky || entry.mastodon) {
        map.set(String(row.twitter_id), entry)
      }
    }
    return map
  },

  /**
   * Récupère les handles Bluesky/Mastodon pour une liste de Twitter IDs
   * Utilise le pipeline Redis pour des performances optimales,
   * avec fallback sur identity.platform_accounts si Redis est incomplet.
   *
   * @param twitterIds - Liste des Twitter IDs
   * @returns Map<twitterId, SocialHandles>
   */
  async getHandlesFromTwitterIds(twitterIds: string[]): Promise<Map<string, SocialHandles>> {
    try {
      if (twitterIds.length === 0) {
        return new Map()
      }

      console.log(
        'Repository',
        'redisMatchingRepository.getHandlesFromTwitterIds',
        `Fetching handles for ${twitterIds.length} Twitter IDs`
      )

      // Utiliser la méthode existante de redis.ts
      const rawMappings = await redis.batchGetSocialMappings(twitterIds)

      // Fallback vers identity.platform_accounts pour les IDs manquants
      const missingIds = twitterIds.filter(id => !rawMappings.has(id))
      if (missingIds.length > 0) {
        console.log(
          'Repository',
          'redisMatchingRepository.getHandlesFromTwitterIds',
          `Fallback to DB for ${missingIds.length} missing IDs`
        )
        const dbMappings = await redisMatchingRepository.fetchMissingFromIdentity(missingIds)
        for (const [id, mapping] of dbMappings) {
          rawMappings.set(id, mapping)
        }
      }

      // Transformer en format SocialHandles
      const result = new Map<string, SocialHandles>()
      
      for (const [twitterId, mapping] of rawMappings) {
        const handles: SocialHandles = { twitterId }
        
        if (mapping.bluesky) {
          // Le format peut être juste le username ou un objet
          if (typeof mapping.bluesky === 'string') {
            handles.bluesky = { username: mapping.bluesky }
          } else {
            handles.bluesky = mapping.bluesky
          }
        }
        
        if (mapping.mastodon) {
          handles.mastodon = {
            id: mapping.mastodon.id,
            username: mapping.mastodon.username,
            instance: mapping.mastodon.instance,
          }
        }
        
        result.set(twitterId, handles)
      }

      console.log(
        'Repository',
        'redisMatchingRepository.getHandlesFromTwitterIds',
        `Found handles for ${result.size}/${twitterIds.length} Twitter IDs`
      )

      return result
    } catch (error) {
      const errorString = error instanceof Error ? error.message : String(error)
      logger.logError(
        'Repository',
        'redisMatchingRepository.getHandlesFromTwitterIds',
        errorString,
        'system',
        { twitterIdsCount: twitterIds.length }
      )
      throw error
    }
  },

  /**
   * Récupère les handles pour un seul Twitter ID
   * 
   * @param twitterId - Twitter ID
   * @returns SocialHandles ou null si non trouvé
   */
  async getHandlesFromTwitterId(twitterId: string): Promise<SocialHandles | null> {
    const result = await redisMatchingRepository.getHandlesFromTwitterIds([twitterId])
    return result.get(twitterId) || null
  },

  /**
   * Filtre une liste de Twitter IDs pour ne garder que ceux qui ont des handles
   * 
   * @param twitterIds - Liste des Twitter IDs
   * @param platform - Optionnel: filtrer par plateforme
   * @returns Liste des Twitter IDs avec handles
   */
  async filterTwitterIdsWithHandles(
    twitterIds: string[],
    platform?: 'bluesky' | 'mastodon'
  ): Promise<string[]> {
    const handles = await redisMatchingRepository.getHandlesFromTwitterIds(twitterIds)
    
    const filtered: string[] = []
    for (const [twitterId, socialHandles] of handles) {
      if (!platform) {
        // Garder si au moins une plateforme
        if (socialHandles.bluesky || socialHandles.mastodon) {
          filtered.push(twitterId)
        }
      } else if (platform === 'bluesky' && socialHandles.bluesky) {
        filtered.push(twitterId)
      } else if (platform === 'mastodon' && socialHandles.mastodon) {
        filtered.push(twitterId)
      }
    }
    
    return filtered
  },
}
