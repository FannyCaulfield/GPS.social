import { queryNetwork } from '../../database'
import type { MemberYoutubeRow } from '../../v3/memberYoutube'

/**
 * La chaîne YouTube d'un membre (03/11) : la clé `youtube` de
 * `identity.platform_accounts.metadata`, écrite par le worker à chaque synchro YouTube (`916fe17`).
 * SELECT déjà ouvert à nexus_app_runtime (037) : pas de fonction. Ni `platform_username` (l'e-mail)
 * ni `platform_account_id` (le `sub` Google) ne sont lus. Pour des lignes déjà servies seulement.
 */
export const pgMemberYoutubeRepository = {
  async findByIdentities(identityIds: readonly string[]): Promise<MemberYoutubeRow[]> {
    if (identityIds.length === 0) return []
    const result = await queryNetwork<MemberYoutubeRow>(
      `SELECT DISTINCT ON (a.identity_id)
              a.identity_id::text AS identity_id,
              a.metadata -> 'youtube' ->> 'youtube_channel_id' AS channel_id,
              a.metadata -> 'youtube' ->> 'custom_url' AS custom_url,
              a.metadata -> 'youtube' ->> 'title' AS title,
              a.metadata -> 'youtube' ->> 'video_count' AS video_count
       FROM identity.platform_accounts a
       JOIN identity.identities i ON i.id = a.identity_id AND i.app_user_id IS NOT NULL
       WHERE a.identity_id = ANY($1::uuid[])
         AND a.platform = 'youtube'
         AND a.platform_instance = ''
         AND jsonb_typeof(a.metadata -> 'youtube') = 'object'
       ORDER BY a.identity_id, a.metadata -> 'youtube' ->> 'recorded_at' DESC NULLS LAST, a.updated_at DESC`,
      [identityIds]
    )
    return result.rows
  },
}
