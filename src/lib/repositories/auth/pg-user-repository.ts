import { queryNextAuth, transactionNextAuth } from '../../database'
import type { DBUser } from '../../types/database'
import logger from '../../log_utils'

type SupportedProvider = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin'

/** Ce que la session lit d'un utilisateur (`getSessionUser`). */
export type SessionDBUser = Pick<
  DBUser,
  | 'id' | 'name' | 'email' | 'email_verified' | 'image' | 'created_at' | 'updated_at' | 'has_onboarded'
  | 'hqx_newsletter' | 'oep_accepted' | 'automatic_reconnect' | 'research_accepted' | 'have_seen_newsletter' | 'have_seen_v2'
>

/**
 * Repository pour les opérations sur les utilisateurs (schéma next-auth)
 */
export const pgUserRepository = {
  /**
   * Récupère un utilisateur par son ID
   */
  async getUser(userId: string): Promise<DBUser | null> {
    try {
      const result = await queryNextAuth<DBUser>(
        'SELECT * FROM "next-auth".users WHERE id = $1',
        [userId]
      )
      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.getUser', 'Error fetching user', userId, { error })
      throw error
    }
  },

  /**
   * L'utilisateur que relit chaque `auth()` (rappel `session`, auth.config.ts) : les seules colonnes
   * dont la session a besoin, pas les anciennes colonnes par réseau de la table (charge, 15/12/2026).
   */
  async getSessionUser(userId: string): Promise<SessionDBUser | null> {
    try {
      const result = await queryNextAuth<SessionDBUser>(
        `SELECT id, name, email, email_verified, image, created_at, updated_at, has_onboarded,
                hqx_newsletter, oep_accepted, automatic_reconnect, research_accepted,
                have_seen_newsletter, have_seen_v2
         FROM "next-auth".users WHERE id = $1`,
        [userId]
      )
      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.getSessionUser', 'Error fetching session user', userId, { error })
      throw error
    }
  },

  /**
   * Récupère un utilisateur par email
   */
  async getUserByEmail(email: string): Promise<DBUser | null> {
    try {
      const result = await queryNextAuth<DBUser>(
        'SELECT * FROM "next-auth".users WHERE email = $1',
        [email]
      )
      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.getUserByEmail', 'Error fetching user by email', undefined, { email, error })
      throw error
    }
  },

  /**
   * Récupère un utilisateur par provider ID
   */
  async getUserByProviderId(
    provider: SupportedProvider,
    providerId: string,
    instance?: string
  ): Promise<DBUser | null> {
    try {


      const normalizedInstance = instance ?? ''
      const result = provider === 'mastodon'
        ? await queryNextAuth<DBUser>(
            `SELECT u.*
             FROM "next-auth".social_accounts sa
             INNER JOIN "next-auth".users u ON u.id = sa.user_id
             WHERE sa.provider = $1
               AND sa.provider_account_id = $2
               AND sa.instance = $3
             LIMIT 1`,
            [provider, providerId, normalizedInstance]
          )
        : await queryNextAuth<DBUser>(
            `SELECT u.*
             FROM "next-auth".social_accounts sa
             INNER JOIN "next-auth".users u ON u.id = sa.user_id
             WHERE sa.provider = $1
               AND sa.provider_account_id = $2
             LIMIT 1`,
            [provider, providerId]
          )

      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.getUserByProviderId', 'Error fetching user by provider', undefined, {
        provider,
        providerId,
        instance,
        error
      })
      throw error
    }
  },

  /**
   * Crée un nouvel utilisateur
   */
  async createUser(userData: Partial<DBUser>): Promise<DBUser> {
    try {
      const fields = Object.keys(userData).filter(key => key !== 'id')
      const values = fields.map(field => userData[field as keyof DBUser])
      const placeholders = fields.map((_, i) => `$${i + 1}`).join(', ')
      
      const sql = `
        INSERT INTO "next-auth".users (${fields.join(', ')})
        VALUES (${placeholders})
        RETURNING *
      `
      
      const result = await queryNextAuth<DBUser>(sql, values)
      
      if (!result.rows[0]) {
        throw new Error('Failed to create user')
      }
      
      return result.rows[0]
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.createUser', 'Error creating user', undefined, { userData, error })
      throw error
    }
  },

  /**
   * Met à jour un utilisateur
   */
  async updateUser(userId: string, updates: Partial<DBUser>): Promise<DBUser> {
    try {
      const fields = Object.keys(updates).filter(key => key !== 'id')
      const setClauses = fields.map((field, i) => `${field} = $${i + 2}`).join(', ')
      const values = [userId, ...fields.map(field => updates[field as keyof DBUser])]
      
      const sql = `
        UPDATE "next-auth".users
        SET ${setClauses}, updated_at = NOW()
        WHERE id = $1
        RETURNING *
      `
      
      const result = await queryNextAuth<DBUser>(sql, values)
      
      if (!result.rows[0]) {
        throw new Error('User not found')
      }
      
      return result.rows[0]
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.updateUser', 'Error updating user', userId, { updates, error })
      throw error
    }
  },

  async touchLastSeen(userId: string, throttleMinutes = 15): Promise<boolean> {
    try {
      // Sans attendre le disque (synchronous_commit off, pour cette transaction seulement) : une
      // présence perdue sur un arrêt brutal est sans conséquence, et l'attente du journal tenait
      // une connexion du pool nextAuth, celui qui relit la session à chaque requête.
      const result = await transactionNextAuth(async (client) => {
        await client.query('SET LOCAL synchronous_commit = off')
        return client.query<{ id: string }>(
        // previous_seen_at (052) : une nouvelle visite commence après 30 min sans appel ; la visite
        // précédente est alors l'ancien last_seen_at (frontière « Nouveaux depuis votre dernière
        // visite » d'À suivre). Les deux dans le même UPDATE : pas de course.
        `UPDATE "next-auth".users
         SET previous_seen_at = CASE
               WHEN last_seen_at IS NOT NULL AND last_seen_at < NOW() - interval '30 minutes' THEN last_seen_at
               ELSE previous_seen_at
             END,
             last_seen_at = NOW(), updated_at = NOW()
         WHERE id = $1
           AND (
             last_seen_at IS NULL
             OR last_seen_at < NOW() - ($2::text || ' minutes')::interval
           )
         RETURNING id`,
        [userId, String(throttleMinutes)]
        )
      })

      return Boolean(result.rows[0])
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.touchLastSeen', 'Error touching user last_seen_at', userId, {
        throttleMinutes,
        error,
      })
      throw error
    }
  },

  /**
   * Passe `has_onboarded` à true, une seule fois. Renvoie true si la ligne a basculé.
   *
   * Le `AND has_onboarded = false` compte : c'est la bascule false → true qui déclenche
   * `handle_waiting_tasks_on_onboard` (tâches en attente relancées, cache de stats rafraîchi).
   * Un second appel ne touche rien, pas même `updated_at`.
   */
  async markOnboarded(userId: string): Promise<boolean> {
    try {
      const result = await queryNextAuth<{ id: string }>(
        `UPDATE "next-auth".users
         SET has_onboarded = true, updated_at = NOW()
         WHERE id = $1
           AND has_onboarded = false
         RETURNING id`,
        [userId]
      )

      return Boolean(result.rows[0])
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.markOnboarded', 'Error marking user as onboarded', userId, { error })
      throw error
    }
  },

  /**
   * Supprime un utilisateur
   */
  async deleteUser(userId: string): Promise<void> {
    try {
      await queryNextAuth('DELETE FROM "next-auth".users WHERE id = $1', [userId])
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.deleteUser', 'Error deleting user', userId, { error })
      throw error
    }
  },

  /**
   * Vérifie si un utilisateur a des share events
   */
  async hasShareEvents(userId: string): Promise<boolean> {
    try {
      const result = await queryNextAuth<{ count: string }>(
        'SELECT COUNT(*) as count FROM share_events WHERE source_id = $1',
        [userId]
      )
      return result.rows[0] ? parseInt(result.rows[0].count, 10) > 0 : false
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.hasShareEvents', 'Error checking share events', userId, { error })
      throw error
    }
  },

  /**
   * Récupère les consentements actifs d'un utilisateur
   */
  async getUserActiveConsents(userId: string): Promise<Record<string, boolean>> {
    try {
      const result = await queryNextAuth<{ consent_type: string; consent_value: boolean }>(
        'SELECT consent_type, consent_value FROM consent.newsletter_consents WHERE user_id = $1 AND is_active = true',
        [userId]
      )

      const consents: Record<string, boolean> = {}
      result.rows.forEach((row) => {
        consents[row.consent_type] = row.consent_value
      })

      return consents
    } catch (error) {
      logger.logError('Repository', 'pgUserRepository.getUserActiveConsents', 'Error fetching user consents', userId, { error })
      throw error
    }
  },
}
