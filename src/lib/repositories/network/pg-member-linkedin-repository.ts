import { queryNetwork, queryNextAuth } from '../../database'
import type { MemberLinkedinRow, StoredLinkedinName } from '../../v3/memberLinkedin'

/**
 * Le LinkedIn d'un membre sur ses cartes de profil (28/10 ; migration 101).
 *
 * - L'écriture : à chaque connexion LinkedIn, le nom OIDC dans la clé `linkedin` de
 *   `identity.platform_accounts.metadata` (ligne écrite par le déclencheur de `social_accounts`,
 *   dont l'ON CONFLICT ne touche pas `metadata`). Ni `username` (l'e-mail) ni le déclencheur ne
 *   changent : la prod les lit. Ne dépend pas de 101.
 * - La lecture : `network.member_linkedin` (SECURITY DEFINER : nexus_app_runtime ne lit pas
 *   `linkedin_*`), pour des lignes déjà servies seulement.
 */
export const pgMemberLinkedinRepository = {
  /** Garde le nom de la connexion LinkedIn de ce membre ; false si sa ligne `linkedin` n'existe pas. */
  async recordName(userId: string, sub: string, name: StoredLinkedinName): Promise<boolean> {
    const result = await queryNextAuth(
      `UPDATE identity.platform_accounts a
       SET metadata = jsonb_set(a.metadata, '{linkedin}', $3::jsonb)
       FROM identity.identities i
       WHERE i.id = a.identity_id
         AND i.app_user_id = $1::uuid
         AND a.platform = 'linkedin'
         AND a.platform_account_id = $2
         AND a.platform_instance = ''`,
      [userId, sub, JSON.stringify({ ...name, recorded_at: new Date().toISOString() })]
    )
    return (result.rowCount ?? 0) > 0
  },

  /** Le nom et, s'il est sans ambiguïté, la page LinkedIn des membres parmi ces identités. */
  async findByIdentities(identityIds: readonly string[]): Promise<MemberLinkedinRow[]> {
    if (identityIds.length === 0) return []
    const result = await queryNetwork<MemberLinkedinRow>(
      `SELECT identity_id, name, profile_slug FROM network.member_linkedin($1::uuid[])`,
      [identityIds]
    )
    return result.rows
  },
}
