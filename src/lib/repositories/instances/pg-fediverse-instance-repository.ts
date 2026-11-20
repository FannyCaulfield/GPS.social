import { queryInstances } from '../../database'
import logger from '../../log_utils'

export interface DBFediverseInstance {
  id: string
  host: string
  instance_type: string
  client_id: string
  client_secret: string | null
  authorization_endpoint: string | null
  token_endpoint: string | null
  userinfo_endpoint: string | null
  scopes: string[] | null
  created_at: Date
  updated_at: Date
}

interface CreateFediverseInstanceInput {
  host: string
  instance_type: string
  client_id: string
  client_secret?: string | null
  authorization_endpoint?: string | null
  token_endpoint?: string | null
  userinfo_endpoint?: string | null
  scopes?: string[] | null
}

export const pgFediverseInstanceRepository = {
  async getInstance(host: string): Promise<DBFediverseInstance | null> {
    try {
      const result = await queryInstances<DBFediverseInstance>(
        'SELECT * FROM instances.fediverse_instances WHERE host = $1',
        [host.toLowerCase()]
      )

      return result.rows[0] || null
    } catch (error) {
      logger.logError('Repository', 'pgFediverseInstanceRepository.getInstance', 'Error fetching fediverse instance', undefined, {
        host,
        error,
      })
      throw error
    }
  },

  /**
   * Enregistre l'application OAuth créée sur une instance, ou rend celle déjà enregistrée.
   *
   * `ON CONFLICT (host) DO NOTHING` et non `DO UPDATE` (21/09/2026) : `init` n'appelle ceci que si
   * l'instance est inconnue, un conflit n'arrive donc que si deux personnes démarrent en même temps
   * sur la même instance neuve — on garde alors la première application enregistrée, et on la
   * relit. Surtout, `DO UPDATE` exige le droit UPDATE même sans conflit : sous le rôle applicatif de
   * la migration 037 (SELECT, INSERT sur cette table), il échouait dès la première instance
   * (42501 permission denied, constaté sur le dev).
   */
  async registerInstance(input: CreateFediverseInstanceInput): Promise<DBFediverseInstance> {
    const host = input.host.toLowerCase()
    try {
      const inserted = await queryInstances<DBFediverseInstance>(
        `INSERT INTO instances.fediverse_instances (
           host,
           instance_type,
           client_id,
           client_secret,
           authorization_endpoint,
           token_endpoint,
           userinfo_endpoint,
           scopes,
           updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (host) DO NOTHING
         RETURNING *`,
        [
          host,
          input.instance_type,
          input.client_id,
          input.client_secret ?? null,
          input.authorization_endpoint ?? null,
          input.token_endpoint ?? null,
          input.userinfo_endpoint ?? null,
          input.scopes ?? null,
        ]
      )
      if (inserted.rows[0]) return inserted.rows[0]

      // Enregistrée entre-temps par quelqu'un d'autre : c'est celle-là qui sert.
      const existing = await this.getInstance(host)
      if (!existing) throw new Error('Failed to register fediverse instance')
      return existing
    } catch (error) {
      // Jamais le client_secret ni le client_id dans les journaux.
      logger.logError('Repository', 'pgFediverseInstanceRepository.registerInstance', 'Error registering fediverse instance', undefined, {
        host,
        instance_type: input.instance_type,
        error,
      })
      throw error
    }
  },
}
