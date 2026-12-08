import { queryNetwork, queryNextAuth } from '../../database'
import type { MemberProofsRow } from '../../v3/memberBadge'
import type {
  AccountOwnerRow,
  IdentityChoiceChange,
  IdentityChoiceSaved,
  MemberIdentityAccountRow,
  MemberIdentityRow,
  StoredAccountProfile,
} from '../../v3/memberIdentity'

/**
 * L'identité d'un membre (29/10 ; migration 102).
 *
 * - L'écriture : à chaque connexion Bluesky ou Mastodon, le nom et la photo du compte dans la clé
 *   `profile` de `identity.platform_accounts.metadata` (ligne écrite par le déclencheur de
 *   `social_accounts`, dont l'ON CONFLICT ne touche pas `metadata` ; un compte délié supprime la
 *   ligne). Comme le nom LinkedIn (101). Ne dépend pas de 102.
 * - La lecture : `network.member_identity` (SECURITY DEFINER), LE seul endroit où la règle se
 *   calcule, pour des personnes déjà servies ; `network.member_identity_accounts` pour les choix
 *   des Réglages (la personne elle-même).
 * - Le choix des Réglages : `identity.identities` (102), écrit seulement si le compte désigné est un
 *   compte lié de la personne (vérifié par member_identity_accounts, dans la même requête).
 */
export const pgMemberIdentityRepository = {
  /**
   * Garde le nom et la photo de ce compte ; false si sa ligne n'existe pas. `instance` : celle de
   * `social_accounts` pour Mastodon (l'origine `https://…`), '' pour Bluesky.
   */
  async recordProfile(
    userId: string,
    network: 'bluesky' | 'mastodon',
    accountId: string,
    instance: string,
    profile: StoredAccountProfile,
    keepProofs = false,
  ): Promise<boolean> {
    // `keepProofs` : la connexion n'a pas dit si le compte est certifié (profil lu sans la
    // donnée) — les preuves déjà gardées restent ; sinon le profil écrit les remplace (badge, 07/12).
    const result = await queryNextAuth(
      `UPDATE identity.platform_accounts a
       SET metadata = jsonb_set(a.metadata, '{profile}',
         CASE WHEN $6::boolean AND a.metadata -> 'profile' ? 'proofs'
              THEN $5::jsonb || jsonb_build_object('proofs', a.metadata -> 'profile' -> 'proofs')
              ELSE $5::jsonb END)
       FROM identity.identities i
       WHERE i.id = a.identity_id
         AND i.app_user_id = $1::uuid
         AND a.platform = $2
         AND a.platform_account_id = $3
         AND a.platform_instance = $4`,
      [userId, network, accountId, network === 'mastodon' ? instance : '',
        JSON.stringify({ ...profile, recorded_at: new Date().toISOString() }), keepProofs]
    )
    return (result.rowCount ?? 0) > 0
  },

  /** L'identité de ces membres (`"next-auth".users.id`) ; aucune ligne pour un membre sans compte lié. */
  async findByUsers(userIds: readonly string[]): Promise<MemberIdentityRow[]> {
    if (userIds.length === 0) return []
    const result = await queryNetwork<MemberIdentityRow>(
      `SELECT user_id, identity_id, separate, name, name_is_handle, name_network, name_account_id,
              avatar_url, avatar_network, avatar_account_id
       FROM network.member_identity($1::uuid[])`,
      [userIds]
    )
    return result.rows
  },

  /**
   * L'identité des membres derrière ces identités (lignes de Relations, cartes, recherche, noms de
   * la carte) ; rien pour une identité sans membre (un contact garde la règle d'aujourd'hui).
   */
  async findByIdentities(identityIds: readonly string[]): Promise<MemberIdentityRow[]> {
    if (identityIds.length === 0) return []
    const result = await queryNetwork<MemberIdentityRow>(
      `SELECT m.user_id, m.identity_id, m.separate, m.name, m.name_is_handle, m.name_network, m.name_account_id,
              m.avatar_url, m.avatar_network, m.avatar_account_id
       FROM network.member_identity(ARRAY(
         SELECT i.app_user_id FROM identity.identities i
         WHERE i.id = ANY ($1::uuid[]) AND i.app_user_id IS NOT NULL)) m`,
      [identityIds]
    )
    return result.rows
  },

  /**
   * Les preuves gardées des comptes Bluesky et Mastodon de ces membres (badge, 07/12 :
   * `metadata.profile.proofs`, écrites à la connexion). Un compte délié supprime sa ligne, et ses
   * preuves avec. Lu avec le rôle de l'app, comme l'écriture : pas de migration.
   */
  async findProofs(userIds: readonly string[]): Promise<MemberProofsRow[]> {
    if (userIds.length === 0) return []
    const result = await queryNextAuth<MemberProofsRow>(
      `SELECT i.app_user_id AS user_id, a.platform AS network, a.platform_instance AS instance,
              a.metadata -> 'profile' -> 'proofs' AS proofs
       FROM identity.identities i
       JOIN identity.platform_accounts a ON a.identity_id = i.id
       WHERE i.app_user_id = ANY ($1::uuid[])
         AND a.platform IN ('bluesky', 'mastodon')
         AND a.metadata -> 'profile' ? 'proofs'`,
      [userIds]
    )
    return result.rows
  },

  /**
   * Le membre à qui sont ces comptes auteurs de posts : Bluesky par DID, Mastodon par pseudo (sans
   * casse) — l'instance se compare ensuite (`instance` rendue telle que `social_accounts` la garde).
   * Seulement des comptes LIÉS : un compte du dictionnaire n'est pas un membre.
   */
  async findAccountOwners(dids: readonly string[], mastodonUsernames: readonly string[]): Promise<AccountOwnerRow[]> {
    if (dids.length === 0 && mastodonUsernames.length === 0) return []
    const result = await queryNextAuth<AccountOwnerRow>(
      `SELECT s.user_id, s.provider, s.provider_account_id, s.username, s.instance
       FROM "next-auth".social_accounts s
       WHERE (s.provider = 'bluesky' AND s.provider_account_id = ANY ($1::text[]))
          OR (s.provider = 'mastodon' AND lower(s.username) = ANY ($2::text[]))`,
      [dids, mastodonUsernames.map(name => name.toLowerCase())]
    )
    return result.rows
  },

  /**
   * La sheet « Un seul nom pour vos comptes » a-t-elle été vue (103) ? Sans identité : vrai (rien à
   * montrer). Lève sans 103 (42703).
   */
  async noticeSeen(userId: string): Promise<boolean> {
    const result = await queryNextAuth<{ seen: boolean }>(
      `SELECT identity_notice_seen_at IS NOT NULL AS seen FROM identity.identities WHERE app_user_id = $1::uuid`,
      [userId]
    )
    return result.rows[0]?.seen ?? true
  },

  /** Note la sheet vue (103) ; false si la personne n'a pas d'identité. */
  async markNoticeSeen(userId: string): Promise<boolean> {
    const result = await queryNextAuth(
      `UPDATE identity.identities SET identity_notice_seen_at = now()
       WHERE app_user_id = $1::uuid AND identity_notice_seen_at IS NULL`,
      [userId]
    )
    return (result.rowCount ?? 0) > 0
  },

  /** Les comptes liés de la personne (X, Bluesky, Mastodon), avec leur nom, identifiant et photo. */
  async findAccounts(userId: string): Promise<MemberIdentityAccountRow[]> {
    const result = await queryNetwork<MemberIdentityAccountRow>(
      `SELECT user_id, identity_id, account_id, network, identifier, name, avatar_url, linked_at
       FROM network.member_identity_accounts(ARRAY[$1::uuid])`,
      [userId]
    )
    return result.rows
  },

  /**
   * Enregistre un choix des Réglages. null : rien d'écrit — le compte n'est pas un compte lié de
   * la personne (ou n'a ni nom ni identifiant ; pour la photo : pas Bluesky ou Mastodon, ou sans
   * photo), ou la personne n'a pas d'identité. Sinon `before` : la valeur d'avant l'écriture (le
   * journal de « Votre historique » n'écrit qu'un vrai changement, 136).
   */
  async saveChoice(userId: string, change: IdentityChoiceChange): Promise<IdentityChoiceSaved | null> {
    if ('separate' in change) {
      const result = await queryNextAuth<{ before: boolean | null }>(
        `UPDATE identity.identities i SET accounts_separate = $2
         FROM identity.identities prev
         WHERE i.app_user_id = $1::uuid AND prev.id = i.id
         RETURNING prev.accounts_separate AS before`,
        [userId, change.separate]
      )
      return result.rows[0] ? { before: result.rows[0].before } : null
    }
    const isName = 'nameAccountId' in change
    const result = await queryNextAuth<{ before: string | null }>(
      isName
        ? `UPDATE identity.identities i SET shown_name_account_id = $2::uuid
           FROM identity.identities prev
           WHERE i.app_user_id = $1::uuid AND prev.id = i.id
             AND EXISTS (SELECT 1 FROM network.member_identity_accounts(ARRAY[$1::uuid]) c
                         WHERE c.account_id = $2::uuid AND coalesce(c.name, c.identifier) IS NOT NULL)
           RETURNING prev.shown_name_account_id::text AS before`
        : `UPDATE identity.identities i SET shown_photo_account_id = $2::uuid
           FROM identity.identities prev
           WHERE i.app_user_id = $1::uuid AND prev.id = i.id
             AND EXISTS (SELECT 1 FROM network.member_identity_accounts(ARRAY[$1::uuid]) c
                         WHERE c.account_id = $2::uuid AND c.network IN ('bluesky', 'mastodon')
                           AND c.avatar_url IS NOT NULL)
           RETURNING prev.shown_photo_account_id::text AS before`,
      [userId, isName ? change.nameAccountId : change.photoAccountId]
    )
    return result.rows[0] ? { before: result.rows[0].before } : null
  },
}
