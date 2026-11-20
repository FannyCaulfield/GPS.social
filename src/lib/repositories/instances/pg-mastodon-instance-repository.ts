import { queryInstances } from '../../database'
import type { DBMastodonInstance } from '../../types/database'
import logger from '../../log_utils'
import { isUndefinedColumnError } from '../../auth/app-origin'

export const pgMastodonInstanceRepository = {
  async getInstance(instance: string): Promise<DBMastodonInstance | null> {
    try {
      const result = await queryInstances<DBMastodonInstance>(
        'SELECT * FROM instances.mastodon_instances WHERE instance = $1',
        [instance.toLowerCase()]
      )
      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.getInstance', 'Error fetching instance', undefined, {
        instance,
        error
      })
      throw error
    }
  },

  async getAllInstances(): Promise<DBMastodonInstance[]> {
    try {
      const result = await queryInstances<DBMastodonInstance>(
        'SELECT * FROM instances.mastodon_instances ORDER BY instance ASC'
      )
      return result.rows
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.getAllInstances', 'Error fetching all instances', undefined, { error })
      throw error
    }
  },

  async createInstance(instanceData: {
    instance: string
    client_id: string
    client_secret: string
    /** Droits de l'application enregistrée (migration 058). Omis : la valeur par défaut de la colonne. */
    scopes?: string
    /** Adresse de retour de l'application (migration 158). Sans 158, la ligne s'écrit sans elle. */
    redirect_uri?: string | null
  }): Promise<DBMastodonInstance> {
    const insert = (withRedirect: boolean) => {
      const columns = ['instance', 'client_id', 'client_secret']
      const values: unknown[] = [instanceData.instance.toLowerCase(), instanceData.client_id, instanceData.client_secret]
      if (instanceData.scopes !== undefined) {
        columns.push('scopes')
        values.push(instanceData.scopes)
      }
      if (withRedirect && instanceData.redirect_uri !== undefined) {
        columns.push('redirect_uri')
        values.push(instanceData.redirect_uri)
      }
      const placeholders = values.map((_, i) => `$${i + 1}`).join(', ')
      return queryInstances<DBMastodonInstance>(
        `INSERT INTO instances.mastodon_instances (${columns.join(', ')})
         VALUES (${placeholders})
         RETURNING *`,
        values
      )
    }

    try {
      let result
      try {
        result = await insert(true)
      } catch (error) {
        if (instanceData.redirect_uri === undefined || !isUndefinedColumnError(error)) throw error
        result = await insert(false)
      }

      if (!result.rows[0]) {
        throw new Error('Failed to create instance')
      }

      return result.rows[0]
    } catch (error) {
      // Jamais le client_secret dans les journaux.
      logger.logError('Repository', 'pgMastodonInstanceRepository.createInstance', 'Error creating instance', undefined, {
        instance: instanceData.instance,
        error
      })
      throw error
    }
  },

  /**
   * Remplace l'application de l'instance par une nouvelle (droits ou adresse de retour qui ont
   * changé), SEULEMENT si la ligne porte encore `previousClientId`. Si quelqu'un l'a remplacée
   * entre-temps, sa ligne gagne : on la relit et c'est elle qui sert (le départ et le retour d'une
   * même connexion utilisent ainsi la même application). `redirect_uri` omis : colonne absente
   * (base sans 158).
   */
  async replaceApp(
    instance: string,
    previousClientId: string,
    app: { client_id: string; client_secret: string; scopes: string; redirect_uri?: string }
  ): Promise<DBMastodonInstance> {
    const lcInstance = instance.toLowerCase()
    try {
      const sets = ['client_id = $3', 'client_secret = $4', 'scopes = $5']
      const values: unknown[] = [lcInstance, previousClientId, app.client_id, app.client_secret, app.scopes]
      if (app.redirect_uri !== undefined) {
        sets.push('redirect_uri = $6')
        values.push(app.redirect_uri)
      }
      const result = await queryInstances<DBMastodonInstance>(
        `UPDATE instances.mastodon_instances
         SET ${sets.join(', ')}
         WHERE instance = $1 AND client_id = $2
         RETURNING *`,
        values
      )
      if (result.rows[0]) return result.rows[0]

      const current = await this.getInstance(lcInstance)
      if (!current) throw new Error('Instance not found')
      return current
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.replaceApp', 'Error replacing instance app', undefined, {
        instance: lcInstance,
        error
      })
      throw error
    }
  },

  async updateInstance(
    instance: string,
    updates: {
      client_id?: string
      client_secret?: string
      scopes?: string
    }
  ): Promise<DBMastodonInstance> {
    try {
      const fields = Object.keys(updates)
      const setClauses = fields.map((field, i) => `${field} = $${i + 2}`).join(', ')
      const values = [instance.toLowerCase(), ...fields.map(field => updates[field as keyof typeof updates])]

      const sql = `
        UPDATE instances.mastodon_instances
        SET ${setClauses}
        WHERE instance = $1
        RETURNING *
      `

      const result = await queryInstances<DBMastodonInstance>(sql, values)

      if (!result.rows[0]) {
        throw new Error('Instance not found')
      }

      return result.rows[0]
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.updateInstance', 'Error updating instance', undefined, {
        instance,
        updates,
        error
      })
      throw error
    }
  },

  async deleteInstance(instance: string): Promise<void> {
    try {
      await queryInstances('DELETE FROM instances.mastodon_instances WHERE instance = $1', [instance.toLowerCase()])
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.deleteInstance', 'Error deleting instance', undefined, {
        instance,
        error
      })
      throw error
    }
  },

  async getOrCreateInstance(
    instance: string,
    creator: () => Promise<{ client_id: string; client_secret: string; scopes?: string }>
  ): Promise<DBMastodonInstance> {
    try {
      const existing = await this.getInstance(instance)
      if (existing) {
        return existing
      }

      const credentials = await creator()
      return await this.createInstance({
        instance,
        client_id: credentials.client_id,
        client_secret: credentials.client_secret,
        scopes: credentials.scopes,
      })
    } catch (error) {
      logger.logError('Repository', 'pgMastodonInstanceRepository.getOrCreateInstance', 'Error in getOrCreate', undefined, {
        instance,
        error
      })
      throw error
    }
  },
}
