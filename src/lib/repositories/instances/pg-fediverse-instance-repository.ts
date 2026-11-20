import { queryInstances } from '../../database'
import logger from '../../log_utils'
import { isUndefinedColumnError } from '../../auth/app-origin'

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
  /**
   * Adresse de retour pour laquelle l'application a été enregistrée (migration 158). Absente (clé
   * manquante) tant que 158 n'est pas appliquée ; `null` = application d'avant 158, adresse inconnue.
   */
  redirect_uri?: string | null
  created_at: Date
  updated_at: Date
}

export interface CreateFediverseInstanceInput {
  host: string
  instance_type: string
  client_id: string
  client_secret?: string | null
  authorization_endpoint?: string | null
  token_endpoint?: string | null
  userinfo_endpoint?: string | null
  scopes?: string[] | null
  /** Adresse de retour de l'application (migration 158). Sans 158, la ligne s'écrit sans elle. */
  redirect_uri?: string | null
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
   * (42501 permission denied, constaté sur le dev). Le remplacement d'une application passe par
   * `replaceApp` (droit UPDATE de 158).
   */
  async registerInstance(input: CreateFediverseInstanceInput): Promise<DBFediverseInstance> {
    const host = input.host.toLowerCase()
    const insert = (withRedirect: boolean) => {
      const columns = ['host', 'instance_type', 'client_id', 'client_secret', 'authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'scopes']
      const values: unknown[] = [
        host,
        input.instance_type,
        input.client_id,
        input.client_secret ?? null,
        input.authorization_endpoint ?? null,
        input.token_endpoint ?? null,
        input.userinfo_endpoint ?? null,
        input.scopes ?? null,
      ]
      if (withRedirect && input.redirect_uri !== undefined) {
        columns.push('redirect_uri')
        values.push(input.redirect_uri)
      }
      const placeholders = values.map((_, i) => `$${i + 1}`).join(', ')
      return queryInstances<DBFediverseInstance>(
        `INSERT INTO instances.fediverse_instances (${columns.join(', ')}, updated_at)
         VALUES (${placeholders}, NOW())
         ON CONFLICT (host) DO NOTHING
         RETURNING *`,
        values
      )
    }

    try {
      let inserted
      try {
        inserted = await insert(true)
      } catch (error) {
        if (input.redirect_uri === undefined || !isUndefinedColumnError(error)) throw error
        inserted = await insert(false)
      }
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

  /**
   * Remplace l'application d'une instance déjà connue par une nouvelle, enregistrée pour l'adresse
   * de retour d'aujourd'hui (le domaine de l'app a changé : l'ancienne refuserait le retour).
   * SEULEMENT si la ligne porte encore `previousClientId` : si quelqu'un l'a remplacée entre-temps,
   * sa ligne gagne et on la relit (le départ et le retour d'une connexion gardent la même
   * application). Exige le droit UPDATE de la migration 158.
   */
  async replaceApp(host: string, previousClientId: string, input: CreateFediverseInstanceInput): Promise<DBFediverseInstance> {
    const lcHost = host.toLowerCase()
    try {
      const values: unknown[] = [
        lcHost,
        previousClientId,
        input.instance_type,
        input.client_id,
        input.client_secret ?? null,
        input.authorization_endpoint ?? null,
        input.token_endpoint ?? null,
        input.userinfo_endpoint ?? null,
        input.scopes ?? null,
      ]
      const sets = [
        'instance_type = $3',
        'client_id = $4',
        'client_secret = $5',
        'authorization_endpoint = $6',
        'token_endpoint = $7',
        'userinfo_endpoint = $8',
        'scopes = $9',
        'updated_at = NOW()',
      ]
      if (input.redirect_uri !== undefined) {
        values.push(input.redirect_uri)
        sets.push(`redirect_uri = $${values.length}`)
      }
      const updated = await queryInstances<DBFediverseInstance>(
        `UPDATE instances.fediverse_instances
         SET ${sets.join(', ')}
         WHERE host = $1 AND client_id = $2
         RETURNING *`,
        values
      )
      if (updated.rows[0]) return updated.rows[0]

      const current = await this.getInstance(lcHost)
      if (!current) throw new Error('Fediverse instance not found')
      return current
    } catch (error) {
      // Jamais le client_secret ni le client_id dans les journaux.
      logger.logError('Repository', 'pgFediverseInstanceRepository.replaceApp', 'Error replacing fediverse instance app', undefined, {
        host: lcHost,
        instance_type: input.instance_type,
        error,
      })
      throw error
    }
  },
}
