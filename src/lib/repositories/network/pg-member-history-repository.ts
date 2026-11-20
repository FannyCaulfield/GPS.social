import { queryNetwork } from '../../database'
import type { MemberHistoryEntry } from '../../v3/memberHistory'

/**
 * network.member_history (migration 136) : le journal de « Votre historique » (13/11/2026)
 * — likes, partages et leurs annulations faits depuis l'app, comptes liés et déliés, changements
 * de Mon nom et ma photo. Gardé tant que le compte existe, effacé avec lui ; l'app ne fait
 * qu'ajouter (droits `SELECT, INSERT`). Jamais le texte d'un post.
 *
 * On n'écrit pas ici directement : `recordMemberHistory` (services/memberHistoryService.ts) ne
 * lève jamais, une action ne doit pas échouer pour son journal.
 */
export const pgMemberHistoryRepository = {
  async record(entry: MemberHistoryEntry): Promise<void> {
    await queryNetwork(
      `INSERT INTO network.member_history (user_id, kind, platform, uri, url, author, detail)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        entry.userId,
        entry.kind,
        entry.platform ?? null,
        entry.uri ?? null,
        entry.url ?? null,
        entry.author ?? null,
        entry.detail ? JSON.stringify(entry.detail) : null,
      ]
    )
  },
}
