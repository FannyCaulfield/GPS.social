import { queryConsent, transactionConsent } from '../../database'
import logger from '../../log_utils'
import type { ConsentOriginStored, FeedConsentState } from '../../consent/feedConsentPolicy'
import type { AutomaticReconnectState } from '../../types/followJob'

/**
 * Options d'écriture d'un consentement (F13, 060).
 * - `origin` : d'où vient la ligne (`settings` par défaut : toute écriture d'avant F13 en vient).
 * - `markNewsletterSeen` : poser `users.have_seen_newsletter = true` (vrai par défaut, comme
 *   avant). La ligne `default` semée à la création du compte le laisse à `false`, sinon la modale
 *   newsletter de l'ancien front ne s'afficherait plus.
 */
export type ConsentWriteOptions = {
  origin?: ConsentOriginStored
  markNewsletterSeen?: boolean
}

export interface NewsletterConsent {
  id?: string
  user_id: string
  consent_type: string
  consent_value: boolean
  ip_address?: string | null
  user_agent?: string | null
  ip_address_full?: string | null
  consent_timestamp?: string
  is_active?: boolean
  created_at?: string
  updated_at?: string
}

export interface ConsentHistoryItem {
  consent_type: string
  consent_value: boolean
  consent_timestamp: string
  is_active: boolean
}

export const pgConsentRepository = {
  async getUserActiveConsents(userId: string): Promise<Record<string, boolean>> {
    try {
      const result = await queryConsent<{ consent_type: string; consent_value: boolean }>(
        `SELECT consent_type, consent_value 
         FROM consent.newsletter_consents 
         WHERE user_id = $1 AND is_active = true`,
        [userId]
      )

      const consents: Record<string, boolean> = {}
      result.rows.forEach((item: { consent_type: string; consent_value: boolean }) => {
        consents[item.consent_type] = item.consent_value
      })

      return consents
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getUserActiveConsents', 'Error fetching active consents', userId, { error })
      throw error
    }
  },

  async getConsentHistory(userId: string, consentType?: string): Promise<ConsentHistoryItem[]> {
    try {
      let query = `SELECT consent_type, consent_value, consent_timestamp, is_active 
                   FROM consent.newsletter_consents 
                   WHERE user_id = $1`
      const params: any[] = [userId]

      if (consentType) {
        query += ` AND consent_type = $2`
        params.push(consentType)
      }

      query += ` ORDER BY consent_timestamp DESC`

      const result = await queryConsent<ConsentHistoryItem>(query, params)
      return result.rows
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getConsentHistory', 'Error fetching consent history', userId, { consentType, error })
      throw error
    }
  },

  async updateConsent(
    userId: string,
    type: string,
    value: boolean,
    metadata?: {
      ip_address?: string
      user_agent?: string
    },
    options?: ConsentWriteOptions
  ): Promise<void> {
    const origin: ConsentOriginStored = options?.origin ?? 'settings'
    const markNewsletterSeen = options?.markNewsletterSeen ?? true
    try {
      let firstIpAddress: string | null = null
      let fullIpAddressChain: string | null = null

      if (metadata?.ip_address) {
        fullIpAddressChain = metadata.ip_address
        const ips = metadata.ip_address.split(',').map((ip) => ip.trim()).filter(Boolean)
        if (ips.length > 0) {
          firstIpAddress = ips[0]
        }
      }

      await transactionConsent(async (client) => {
        // Deux écritures du même type pour la même personne passent l'une après l'autre (V3-17) :
        // chacune désactive la ligne active puis insère la sienne, l'historique garde les deux.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text || ':' || $2::text))`, [userId, type])
        await client.query(
          `UPDATE consent.newsletter_consents
           SET is_active = false, updated_at = CURRENT_TIMESTAMP
           WHERE user_id = $1 AND consent_type = $2 AND is_active = true`,
          [userId, type]
        )

        try {
          await client.query(
            `INSERT INTO consent.newsletter_consents(
              user_id, consent_type, consent_value, ip_address, user_agent, is_active, ip_address_full, consent_origin, consent_timestamp, created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, true, $6, $7, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [userId, type, value, firstIpAddress, metadata?.user_agent || null, fullIpAddressChain, origin]
          )
        } catch (insertError: any) {
          if (insertError.code === '23505' && insertError.message?.includes('unique_active_consent')) {
            logger.logWarning(
              'Repository',
              'pgConsentRepository.updateConsent',
              `Ignoring duplicate consent update: ${insertError.message}`,
              userId
            )
            return
          }
          throw insertError
        }

        if (markNewsletterSeen) {
          await client.query(
            `UPDATE "next-auth".users
             SET have_seen_newsletter = true, updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND have_seen_newsletter = false`,
            [userId]
          )
        }
      })
    } catch (error) {
      if (!((error as any)?.code === '23505')) {
        logger.logError('Repository', 'pgConsentRepository.updateConsent', 'Error updating consent', userId, { type, origin, error })
        throw error
      }
    }
  },

  /**
   * La reconnexion automatique : `"next-auth".users.automatic_reconnect`
   * ET sa ligne d'historique `automatic_reconnect` dans consent.newsletter_consents, dans la même
   * transaction — jamais l'une sans l'autre. Même forme que les autres consentements (IP, user
   * agent, horodatage côté base, origine `settings` : écrit par la personne depuis l'app, quel que
   * soit l'écran), lisible un jour par une page « Mon historique ».
   * La ligne de la personne est verrouillée (`FOR UPDATE`) : deux bascules simultanées passent
   * l'une après l'autre, chacune avec sa ligne. Valeur déjà en place : rien n'est écrit
   * (`changed: false`) — une ligne d'historique = un changement réel. Personne inconnue : erreur.
   */
  async setAutomaticReconnect(
    userId: string,
    value: boolean,
    metadata: { ip_address: string | null; user_agent: string | null },
    origin: 'settings' | 'transfer' = 'settings'
  ): Promise<{ changed: boolean }> {
    try {
      return await transactionConsent(async (client) => {
        const current = await client.query<{ automatic_reconnect: boolean | null }>(
          `SELECT automatic_reconnect FROM "next-auth".users WHERE id = $1 FOR UPDATE`,
          [userId]
        )
        if (current.rows.length === 0) throw new Error('User not found')
        if ((current.rows[0].automatic_reconnect === true) === value) return { changed: false }

        await client.query(
          `UPDATE "next-auth".users SET automatic_reconnect = $2, updated_at = NOW() WHERE id = $1`,
          [userId, value]
        )
        await client.query(
          `UPDATE consent.newsletter_consents
           SET is_active = false, updated_at = CURRENT_TIMESTAMP
           WHERE user_id = $1 AND consent_type = 'automatic_reconnect' AND is_active = true`,
          [userId]
        )
        await client.query(
          `INSERT INTO consent.newsletter_consents(
            user_id, consent_type, consent_value, ip_address, user_agent, is_active, ip_address_full, consent_origin, consent_timestamp, created_at, updated_at
          )
          VALUES ($1, 'automatic_reconnect', $2, $3, $4, true, $5, $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          // Deux paramètres pour la même adresse : `ip_address` est `inet`, `ip_address_full` `text`
          // (un seul paramètre aux deux places = 42P08, « inconsistent types deduced »).
          [userId, value, metadata.ip_address, metadata.user_agent, metadata.ip_address, origin]
        )
        return { changed: true }
      })
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.setAutomaticReconnect', 'Error updating automatic reconnect', userId, { value, error })
      throw error
    }
  },

  /**
   * La reconnexion automatique d'une personne et sa ligne active d'historique (date, origine), en une
   * requête : la question « on continue ? » en dépend (`automaticFollowConfirmDue`, Fanny, 18/12). Personne
   * inconnue : null.
   */
  async getAutomaticReconnectState(userId: string): Promise<AutomaticReconnectState | null> {
    try {
      const result = await queryConsent<{ enabled: boolean | null; at: Date | string | null; origin: string | null; has_line: boolean }>(
        `SELECT u.automatic_reconnect AS enabled, nc.consent_timestamp AS at, nc.consent_origin AS origin, nc.user_id IS NOT NULL AS has_line
         FROM "next-auth".users u
         LEFT JOIN LATERAL (
           SELECT c.user_id, c.consent_timestamp, c.consent_origin FROM consent.newsletter_consents c
           WHERE c.user_id = u.id AND c.consent_type = 'automatic_reconnect' AND c.is_active = true
           ORDER BY c.consent_timestamp DESC NULLS LAST, c.updated_at DESC NULLS LAST LIMIT 1
         ) nc ON true
         WHERE u.id = $1`,
        [userId]
      )
      const row = result.rows[0]
      if (!row) return null
      const at = row.at instanceof Date ? row.at.toISOString() : row.at
      return { enabled: row.enabled === true, line: row.has_line ? { at, origin: row.origin } : null }
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getAutomaticReconnectState', 'Error reading automatic reconnect state', userId, { error })
      throw error
    }
  },

  /**
   * « Oui, continuer » (la question « on continue ? », Fanny, 18/12) : une nouvelle ligne d'historique
   * `automatic_reconnect` à true, datée de maintenant, origine `settings` — la question n'est plus due.
   * `setAutomaticReconnect` n'écrit rien quand la valeur ne change pas : méthode à part, même transaction et
   * même verrou. Réglage éteint entre-temps : rien n'est écrit (`confirmed: false`), il ne se rallume jamais ici.
   */
  async confirmAutomaticReconnect(
    userId: string,
    metadata: { ip_address: string | null; user_agent: string | null }
  ): Promise<{ confirmed: boolean }> {
    try {
      return await transactionConsent(async (client) => {
        const current = await client.query<{ automatic_reconnect: boolean | null }>(
          `SELECT automatic_reconnect FROM "next-auth".users WHERE id = $1 FOR UPDATE`,
          [userId]
        )
        if (current.rows.length === 0) throw new Error('User not found')
        if (current.rows[0].automatic_reconnect !== true) return { confirmed: false }

        await client.query(
          `UPDATE consent.newsletter_consents
           SET is_active = false, updated_at = CURRENT_TIMESTAMP
           WHERE user_id = $1 AND consent_type = 'automatic_reconnect' AND is_active = true`,
          [userId]
        )
        await client.query(
          `INSERT INTO consent.newsletter_consents(
            user_id, consent_type, consent_value, ip_address, user_agent, is_active, ip_address_full, consent_origin, consent_timestamp, created_at, updated_at
          )
          VALUES ($1, 'automatic_reconnect', true, $2, $3, true, $4, 'settings', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          // `ip_address` est `inet`, `ip_address_full` `text` : deux paramètres (voir setAutomaticReconnect).
          [userId, metadata.ip_address, metadata.user_agent, metadata.ip_address]
        )
        return { confirmed: true }
      })
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.confirmAutomaticReconnect', 'Error confirming automatic reconnect', userId, { error })
      throw error
    }
  },

  /**
   * État du consentement `feed` d'une personne (F13, 131) : la ligne active (valeur, origine) et
   * la date à laquelle la sheet d'information a été vue ou la personne a répondu elle-même. Une
   * seule requête. Sans ligne : `{ value: undefined, origin: undefined, seenAt: null }`.
   */
  async getFeedConsentState(userId: string): Promise<FeedConsentState> {
    try {
      const result = await queryConsent<{ consent_value: boolean | null; consent_origin: ConsentOriginStored | null; seen_at: Date | string | null }>(
        `SELECT
           (SELECT nc.consent_value FROM consent.newsletter_consents nc
             WHERE nc.user_id = $1 AND nc.consent_type = 'feed' AND nc.is_active
             ORDER BY nc.consent_timestamp DESC NULLS LAST, nc.updated_at DESC NULLS LAST LIMIT 1) AS consent_value,
           (SELECT nc.consent_origin FROM consent.newsletter_consents nc
             WHERE nc.user_id = $1 AND nc.consent_type = 'feed' AND nc.is_active
             ORDER BY nc.consent_timestamp DESC NULLS LAST, nc.updated_at DESC NULLS LAST LIMIT 1) AS consent_origin,
           -- 131 : la sheet d'information vue, ou une réponse de la personne (sheet, Réglages) — la
           -- plus ancienne des deux (LEAST ignore un NULL).
           LEAST(
             (SELECT u.feed_notice_seen_at FROM "next-auth".users u WHERE u.id = $1),
             (SELECT MIN(nc.consent_timestamp) FROM consent.newsletter_consents nc
               WHERE nc.user_id = $1 AND nc.consent_type = 'feed' AND nc.consent_origin IN ('sheet', 'settings', 'transfer'))
           ) AS seen_at`,
        [userId]
      )
      const row = result.rows[0]
      const seen = row?.seen_at ?? null
      return {
        value: row?.consent_value ?? undefined,
        origin: row?.consent_origin ?? undefined,
        seenAt: seen === null ? null : (seen instanceof Date ? seen.toISOString() : new Date(seen).toISOString()),
      }
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getFeedConsentState', 'Error fetching feed consent state', userId, { error })
      throw error
    }
  },

  /**
   * La sheet d'information du partage des posts a été vue (131, 10/11/2026) : pose
   * `"next-auth".users.feed_notice_seen_at` une fois. N'écrit aucun consentement.
   */
  async markFeedNoticeSeen(userId: string): Promise<void> {
    try {
      await queryConsent(
        `UPDATE "next-auth".users SET feed_notice_seen_at = now()
          WHERE id = $1 AND feed_notice_seen_at IS NULL`,
        [userId]
      )
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.markFeedNoticeSeen', 'Error marking the feed notice seen', userId, { error })
      throw error
    }
  },

  /**
   * Date (ISO) de la ligne `feed` active, celle que le worker envoie en `member.consent_timestamp`
   * (même tri). Le notifier l'envoie au service, qui ne laisse pas un envoi plus ancien changer le
   * consentement (le geste le plus récent gagne, 29/10/2026). `null` sans ligne active.
   */
  async getActiveFeedConsentTimestamp(userId: string): Promise<string | null> {
    try {
      const result = await queryConsent<{ consent_timestamp: Date | string | null }>(
        `SELECT nc.consent_timestamp FROM consent.newsletter_consents nc
          WHERE nc.user_id = $1 AND nc.consent_type = 'feed' AND nc.is_active
          ORDER BY nc.consent_timestamp DESC NULLS LAST, nc.updated_at DESC NULLS LAST LIMIT 1`,
        [userId]
      )
      const value = result.rows[0]?.consent_timestamp ?? null
      return value === null ? null : (value instanceof Date ? value.toISOString() : new Date(value).toISOString())
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getActiveFeedConsentTimestamp', 'Error fetching feed consent timestamp', userId, { error })
      throw error
    }
  },

  async insertConsent(consent: NewsletterConsent): Promise<NewsletterConsent> {
    try {
      const result = await queryConsent<NewsletterConsent>(
        `INSERT INTO consent.newsletter_consents(
          user_id, consent_type, consent_value, ip_address, user_agent, is_active, ip_address_full, consent_timestamp, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        RETURNING *`,
        [
          consent.user_id,
          consent.consent_type,
          consent.consent_value,
          consent.ip_address || null,
          consent.user_agent || null,
          consent.is_active !== false,
          consent.ip_address_full || null,
          consent.consent_timestamp || new Date().toISOString(),
        ]
      )

      if (!result.rows[0]) {
        throw new Error('Failed to insert consent')
      }

      return result.rows[0]
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.insertConsent', 'Error inserting consent', consent.user_id, { consent, error })
      throw error
    }
  },

  async upsertConsent(consent: NewsletterConsent): Promise<NewsletterConsent> {
    try {
      const result = await queryConsent<NewsletterConsent>(
        `INSERT INTO consent.newsletter_consents(
          user_id, consent_type, consent_value, ip_address, user_agent, is_active, ip_address_full, consent_timestamp, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (user_id, consent_type) WHERE is_active = true
        DO UPDATE SET
          consent_value = $3,
          ip_address = $4,
          user_agent = $5,
          ip_address_full = $7,
          updated_at = CURRENT_TIMESTAMP
        RETURNING *`,
        [
          consent.user_id,
          consent.consent_type,
          consent.consent_value,
          consent.ip_address || null,
          consent.user_agent || null,
          consent.is_active !== false,
          consent.ip_address_full || null,
          consent.consent_timestamp || new Date().toISOString(),
        ]
      )

      if (!result.rows[0]) {
        throw new Error('Failed to upsert consent')
      }

      return result.rows[0]
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.upsertConsent', 'Error upserting consent', consent.user_id, { consent, error })
      throw error
    }
  },

  async getConsent(userId: string, consentType: string): Promise<NewsletterConsent | null> {
    try {
      const result = await queryConsent<NewsletterConsent>(
        `SELECT * FROM consent.newsletter_consents 
         WHERE user_id = $1 AND consent_type = $2 AND is_active = true`,
        [userId, consentType]
      )

      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.getConsent', 'Error fetching consent', userId, { consentType, error })
      throw error
    }
  },

  async deleteUserConsents(userId: string): Promise<void> {
    try {
      await queryConsent(`DELETE FROM consent.newsletter_consents WHERE user_id = $1`, [userId])
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.deleteUserConsents', 'Error deleting user consents', userId, { error })
      throw error
    }
  },

  async deleteConsent(userId: string, consentType: string): Promise<void> {
    try {
      await queryConsent(
        `DELETE FROM consent.newsletter_consents WHERE user_id = $1 AND consent_type = $2`,
        [userId, consentType]
      )
    } catch (error) {
      logger.logError('Repository', 'pgConsentRepository.deleteConsent', 'Error deleting consent', userId, { consentType, error })
      throw error
    }
  },
}
