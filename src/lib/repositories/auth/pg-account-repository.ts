import { queryNextAuth } from '../../database'
import type { DBAccount } from '../../types/database'
import logger from '../../log_utils'
import { encrypt, decrypt } from '../../encryption'

/**
 * Le compte est déjà rattaché à un autre membre. Une écriture ne déplace jamais une ligne d'un
 * membre à un autre ; elle est refusée. Clé : (provider, provider_account_id, instance) (160, 161) ;
 * `instance` n'est rempli que pour Mastodon, dont l'id n'est unique que sur son instance.
 */
export class AccountLinkedToAnotherUserError extends Error {
  constructor(public readonly provider: string) {
    super(`Account already linked to another user (${provider})`)
    this.name = 'AccountLinkedToAnotherUserError'
  }
}

/**
 * Helper pour parser expires_at qui est retourné comme string par PostgreSQL bigint
 */
/** Violation d'unicité Postgres. */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505'
}

/** Les colonnes que l'appelant peut écrire, chiffrées ; jamais `id`. */
function storableFields(accountData: Partial<DBAccount>): { fields: string[]; values: unknown[] } {
  const accountDataForStorage = {
    ...accountData,
    access_token: accountData.access_token ? encrypt(accountData.access_token) : accountData.access_token,
    refresh_token: accountData.refresh_token ? encrypt(accountData.refresh_token) : accountData.refresh_token,
    id_token: accountData.id_token ? encrypt(accountData.id_token) : accountData.id_token,
  }
  // `instance` : posée par chaque requête elle-même (Mastodon) ou laissée à '' (les autres).
  const fields = Object.keys(accountDataForStorage).filter(key => key !== 'id' && key !== 'instance')
  return { fields, values: fields.map(field => accountDataForStorage[field as keyof DBAccount]) }
}

function parseAccount(account: any): DBAccount {
  return {
    ...account,
    expires_at: account.expires_at ? parseInt(account.expires_at, 10) : null
  }
}

/**
 * Helper pour décrypter les tokens sensibles.
 * Fail closed (H2): on ne retourne JAMAIS le ciphertext en clair. En cas d'échec
 * de déchiffrement (token altéré, clé incorrecte), on retourne null pour forcer
 * une ré-authentification plutôt que d'exposer/utiliser une valeur invalide.
 */
function decryptTokens(account: DBAccount): DBAccount {
  const safeDecrypt = (token: string | null): string | null => {
    if (!token) return null
    try {
      const decrypted = decrypt(token)
      return decrypted || null
    } catch (error) {
      // Sérialiser explicitement l'erreur : les props d'un Error sont non-énumérables,
      // donc { error } seul donne {} après JSON.stringify et masque la cause réelle.
      // Un message GCM "Unsupported state or unable to authenticate data" = mismatch de clé.
      const err = error instanceof Error ? error : new Error(String(error))
      logger.logError('Repository', 'pgAccountRepository.decryptTokens', 'Failed to decrypt token (failing closed)', account.user_id, {
        errorName: err.name,
        errorMessage: err.message,
        scheme: token.startsWith('v2:') ? 'v2-gcm' : 'legacy-cbc',
        stack: err.stack,
      })
      return null
    }
  }

  return {
    ...account,
    access_token: safeDecrypt(account.access_token),
    refresh_token: safeDecrypt(account.refresh_token),
    id_token: safeDecrypt(account.id_token),
  }
}

/**
 * Mastodon : l'id du compte n'est unique que sur son instance (`42` sur piaille.fr n'est pas `42`
 * sur mastodon.social). D'abord la ligne de CE membre pour cet id (celle de cette instance si elle
 * existe, sinon la plus récente) : son instance est posée si on la connaît. Pas d'égalité exigée sur
 * l'instance pour la retrouver : d'anciennes lignes l'écrivent sans `https://` (`piaille.fr`), et
 * une reconnexion ne doit pas buter sur sa propre ligne. Sinon une ligne neuve, avec l'instance
 * connue (connexion Fediverse) ou '' (`linkAccount` de NextAuth, complétée par setMastodonInstance).
 * Un autre membre qui a ce compte à cette instance : AccountLinkedToAnotherUserError.
 */
async function upsertMastodonAccount(accountData: Partial<DBAccount>): Promise<DBAccount> {
  const instance = accountData.instance ?? ''
  const { fields, values } = storableFields(accountData)

  // 1. La ligne existante de ce membre (seuls les paramètres lus par la requête sont envoyés).
  const updatable = fields.filter(f => f !== 'provider' && f !== 'provider_account_id' && f !== 'user_id' && f !== 'updated_at')
  const updateParams: unknown[] = updatable.map(f => values[fields.indexOf(f)])
  const setClauses = updatable.map((f, i) => `${f} = $${i + 1}`)
  const n = updateParams.length
  const userParam = `$${n + 1}::uuid`
  const idParam = `$${n + 2}::text`
  const instanceParam = `$${n + 3}::text`
  updateParams.push(accountData.user_id, accountData.provider_account_id, instance)
  const updated = await queryNextAuth<DBAccount>(
    `UPDATE "next-auth".accounts
     SET ${[...setClauses, `instance = CASE WHEN ${instanceParam} <> '' THEN ${instanceParam} ELSE instance END`, 'updated_at = NOW()'].join(', ')}
     WHERE id = (
       SELECT id FROM "next-auth".accounts
       WHERE provider = 'mastodon' AND user_id = ${userParam} AND provider_account_id = ${idParam}
       ORDER BY (instance = ${instanceParam} AND ${instanceParam} <> '') DESC, updated_at DESC NULLS LAST
       LIMIT 1
     )
     RETURNING *`,
    updateParams
  )
  if (updated.rows[0]) return decryptTokens(parseAccount(updated.rows[0]))

  // 2. Une ligne neuve ; un autre membre qui a déjà ce compte à cette instance garde le sien.
  const insertFields = [...fields, 'instance']
  const insertValues = [...values, instance]
  const updateClauses = fields
    .filter(f => f !== 'provider' && f !== 'provider_account_id' && f !== 'updated_at')
    .map(field => `${field} = EXCLUDED.${field}`)
  const inserted = await queryNextAuth<DBAccount>(
    `INSERT INTO "next-auth".accounts (${insertFields.join(', ')})
     VALUES (${insertFields.map((_, i) => `$${i + 1}`).join(', ')})
     ON CONFLICT (provider, provider_account_id, instance)
     DO UPDATE SET ${[...updateClauses, 'updated_at = NOW()'].join(', ')}
     WHERE "next-auth".accounts.user_id = EXCLUDED.user_id
     RETURNING *`,
    insertValues
  )
  if (!inserted.rows[0]) throw new AccountLinkedToAnotherUserError('mastodon')
  return decryptTokens(parseAccount(inserted.rows[0]))
}

/**
 * Repository pour les opérations sur les comptes OAuth (schéma next-auth)
 */
export const pgAccountRepository = {
  /**
   * Récupère un compte par provider et provider_account_id
   */
  async getAccount(provider: string, providerAccountId: string, instance?: string): Promise<DBAccount | null> {
    try {
      // Mastodon : l'id n'est unique que sur son instance. Sans instance, la première ligne trouvée.
      const result = provider === 'mastodon' && instance !== undefined
        ? await queryNextAuth<DBAccount>(
            'SELECT * FROM "next-auth".accounts WHERE provider = $1 AND provider_account_id = $2 AND instance = $3',
            [provider, providerAccountId, instance]
          )
        : await queryNextAuth<DBAccount>(
            'SELECT * FROM "next-auth".accounts WHERE provider = $1 AND provider_account_id = $2',
            [provider, providerAccountId]
          )
      return result.rows[0] ? parseAccount(result.rows[0]) : null
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.getAccount', 'Error fetching account', undefined, {
        provider,
        providerAccountId,
        error
      })
      throw error
    }
  },

  /**
   * Récupère un compte par provider et user_id
   * Les tokens retournés sont DÉCRYPTÉS
   * Priorise les comptes avec access_token valide, puis les plus récents
   */
  async getProviderAccount(provider: string, userId: string): Promise<DBAccount | null> {
    try {
      // Order by: accounts with access_token first, then by most recent
      const result = await queryNextAuth<DBAccount>(
        `SELECT * FROM "next-auth".accounts 
         WHERE provider = $1 AND user_id = $2 
         ORDER BY 
           CASE WHEN access_token IS NOT NULL THEN 0 ELSE 1 END,
           updated_at DESC NULLS LAST,
           created_at DESC NULLS LAST
         LIMIT 1`,
        [provider, userId]
      )
      if (!result.rows[0]) return null
      const account = parseAccount(result.rows[0])
      return decryptTokens(account)
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.getProviderAccount', 'Error fetching provider account', userId, {
        provider,
        error
      })
      throw error
    }
  },

  /**
   * Récupère tous les comptes d'un utilisateur
   */
  async getAccountsByUserId(userId: string): Promise<DBAccount[]> {
    try {
      const result = await queryNextAuth<DBAccount>(
        'SELECT * FROM "next-auth".accounts WHERE user_id = $1',
        [userId]
      )
      return result.rows.map(parseAccount)
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.getAccountsByUserId', 'Error fetching accounts', userId, { error })
      throw error
    }
  },

  /**
   * Crée ou met à jour un compte (upsert). Ne met à jour que la ligne du même membre : si le compte
   * appartient à quelqu'un d'autre, rien n'est écrit et AccountLinkedToAnotherUserError est levée.
   * Clé : (provider, provider_account_id, instance) ; Mastodon passe par upsertMastodonAccount.
   */
  async upsertAccount(accountData: Partial<DBAccount>): Promise<DBAccount> {
    try {
      if (accountData.provider === 'mastodon') {
        return await upsertMastodonAccount(accountData)
      }

      // Hors Mastodon, `instance` vaut toujours '' (la valeur par défaut de la colonne).
      const { fields, values } = storableFields(accountData)
      const placeholders = fields.map((_, i) => `$${i + 1}`).join(', ')
      const updateClauses = fields
        .filter(f => f !== 'provider' && f !== 'provider_account_id' && f !== 'updated_at')
        .map(field => `${field} = EXCLUDED.${field}`)
        .join(', ')

      const sql = `
        INSERT INTO "next-auth".accounts (${fields.join(', ')})
        VALUES (${placeholders})
        ON CONFLICT (provider, provider_account_id, instance)
        DO UPDATE SET ${updateClauses}, updated_at = NOW()
        WHERE "next-auth".accounts.user_id = EXCLUDED.user_id
        RETURNING *
      `

      const result = await queryNextAuth<DBAccount>(sql, values)
      if (!result.rows[0]) {
        throw new AccountLinkedToAnotherUserError(String(accountData.provider))
      }
      return decryptTokens(parseAccount(result.rows[0]))
    } catch (error) {
      // Jamais `accountData` entier : il porte les jetons en clair.
      logger.logError('Repository', 'pgAccountRepository.upsertAccount', 'Error upserting account', accountData.user_id, {
        provider: accountData.provider,
        error: error instanceof Error ? error.message : String(error),
      })
      if (isUniqueViolation(error)) throw new AccountLinkedToAnotherUserError(String(accountData.provider))
      throw error
    }
  },

  /**
   * Connexion Mastodon par NextAuth : `linkAccount` ne connaît pas l'instance, la ligne est écrite
   * avec '' ; l'instance confirmée lui est donnée ici, quand le profil est lu. Jamais sur une ligne
   * d'un autre membre, jamais si la même personne a déjà ce compte rangé à cette instance.
   * Rend vrai si la ligne a été complétée.
   */
  async setMastodonInstance(userId: string, providerAccountId: string, instance: string): Promise<boolean> {
    if (!instance) return false
    const result = await queryNextAuth(
      `UPDATE "next-auth".accounts a
       SET instance = $3, updated_at = NOW()
       WHERE a.provider = 'mastodon' AND a.user_id = $1 AND a.provider_account_id = $2 AND a.instance = ''
         AND NOT EXISTS (
           SELECT 1 FROM "next-auth".accounts b
           WHERE b.provider = 'mastodon' AND b.provider_account_id = $2 AND b.instance = $3
         )`,
      [userId, providerAccountId, instance]
    )
    return (result.rowCount ?? 0) > 0
  },

  /**
   * Reconnexion d'un compte DÉJÀ lié à cette personne : remplace son jeton d'accès et les droits
   * qu'il porte (F10 : NextAuth ne rappelle pas linkAccount pour un compte déjà lié, le jeton
   * resterait celui de la première liaison, sans les droits demandés depuis).
   * Filtré sur `user_id` : l'id d'un compte Mastodon n'est unique que sur son instance, un upsert
   * sur (provider, provider_account_id) pourrait écrire sur le compte de quelqu'un d'autre.
   * Rend false si aucune ligne ne correspond.
   */
  async replaceAccessToken(
    provider: string,
    userId: string,
    providerAccountId: string,
    token: { access_token: string; scope: string | null; token_type: string | null }
  ): Promise<boolean> {
    try {
      const result = await queryNextAuth(
        `UPDATE "next-auth".accounts
         SET access_token = $4, scope = $5, token_type = $6, updated_at = NOW()
         WHERE provider = $1 AND user_id = $2 AND provider_account_id = $3`,
        [provider, userId, providerAccountId, encrypt(token.access_token), token.scope, token.token_type]
      )
      return (result.rowCount ?? 0) > 0
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.replaceAccessToken', 'Error replacing access token', userId, {
        provider,
        providerAccountId,
        error
      })
      throw error
    }
  },

  /**
   * Met à jour les tokens d'un compte
   * Les tokens passés en paramètre sont ENCRYPTÉS avant insertion
   * Les tokens retournés sont DÉCRYPTÉS
   */
  async updateTokens(
    provider: string,
    providerAccountId: string,
    tokens: {
      access_token?: string | null
      refresh_token?: string | null
      expires_at?: number | null
      id_token?: string | null
    }
  ): Promise<DBAccount> {
    try {
      // Encrypt sensitive tokens before update
      const encryptedTokens = {
        ...tokens,
        access_token: tokens.access_token ? encrypt(tokens.access_token) : null,
        refresh_token: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        id_token: tokens.id_token ? encrypt(tokens.id_token) : null,
      }
      
      const fields = Object.keys(encryptedTokens)
      const setClauses = fields.map((field, i) => `${field} = $${i + 3}`).join(', ')
      const values = [provider, providerAccountId, ...fields.map(field => encryptedTokens[field as keyof typeof encryptedTokens])]
      
      const sql = `
        UPDATE "next-auth".accounts
        SET ${setClauses}, updated_at = NOW()
        WHERE provider = $1 AND provider_account_id = $2
        RETURNING *
      `
      
      const result = await queryNextAuth<DBAccount>(sql, values)
      
      if (!result.rows[0]) {
        throw new Error('Account not found')
      }
      
      const account = parseAccount(result.rows[0])
      return decryptTokens(account)
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.updateTokens', 'Error updating tokens', undefined, {
        provider,
        providerAccountId,
        error
      })
      throw error
    }
  },

  /**
   * Supprime le compte de CE membre (filtré par `user_id` : la clé seule pourrait viser le compte
   * d'un autre membre au même id sur une autre instance).
   */
  async deleteAccount(provider: string, providerAccountId: string, userId: string): Promise<void> {
    try {
      await queryNextAuth(
        'DELETE FROM "next-auth".accounts WHERE provider = $1 AND provider_account_id = $2 AND user_id = $3',
        [provider, providerAccountId, userId]
      )
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.deleteAccount', 'Error deleting account', undefined, {
        provider,
        providerAccountId,
        error
      })
      throw error
    }
  },

  /**
   * Supprime tous les comptes d'un utilisateur
   */
  async deleteAccountsByUserId(userId: string): Promise<void> {
    try {
      await queryNextAuth('DELETE FROM "next-auth".accounts WHERE user_id = $1', [userId])
    } catch (error) {
      logger.logError('Repository', 'pgAccountRepository.deleteAccountsByUserId', 'Error deleting accounts', userId, { error })
      throw error
    }
  },
}
