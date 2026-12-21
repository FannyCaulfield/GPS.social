import { queryNetwork } from '../../database'
import type { MemberProofsRow, PublicAccountProofsRow } from '../../v3/memberBadge'

/** Un émetteur de certifications qui certifie au moins un de nos comptes (200). */
export type CertifierRow = {
  issuer_did: string
  handle: string | null
  display_name: string | null
  trusted: boolean
  certified_accounts: number
}

/** Ce qu'un membre a changé au défaut des certificateurs (200). */
export type CertifierChoiceRow = { issuer_did: string; shown: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Les certifications collectées en forme de preuves (`{ certifications: [...] }`, chacune avec `trusted`) :
 * le même chemin que les preuves gardées (`toMemberBadge`). Plus récentes d'abord, dix au plus par compte
 * (comme les preuves gardées).
 */
const COLLECTED_PROOFS = `jsonb_build_object('certifications', (
         array_agg(jsonb_build_object('issuer_did', f.issuer_did, 'issuer_name', f.display_name, 'issuer_handle', f.handle,
                                      'at', c.certified_at, 'trusted', f.trusted)
                   ORDER BY f.trusted DESC, c.certified_at DESC NULLS LAST))[1:10])`

/**
 * Les certificateurs (Fanny, 17/12 et 21/12 ; migration 200) : les certifications Bluesky de tous les
 * émetteurs, collectées chaque nuit par `src/scripts/certifications-collecte.mjs`, et le choix de chaque
 * membre. Lève sans 200 : les services retombent sur le badge d'avant et le défaut.
 */
export const pgCertifierRepository = {
  /** Les certifications collectées des comptes Bluesky de ces membres, une ligne par membre. */
  async findMemberCollected(userIds: readonly string[]): Promise<MemberProofsRow[]> {
    const ids = [...new Set(userIds)].filter(id => UUID.test(id))
    if (ids.length === 0) return []
    const result = await queryNetwork<MemberProofsRow>(
      `SELECT i.app_user_id::text AS user_id, 'bluesky' AS network, '' AS instance, ${COLLECTED_PROOFS} AS proofs
       FROM identity.identities i
       JOIN identity.platform_accounts a ON a.identity_id = i.id AND a.platform = 'bluesky'
       JOIN network.bluesky_certifications c ON c.subject_did = a.platform_account_id
       JOIN network.bluesky_certifiers f ON f.issuer_did = c.issuer_did
       WHERE i.app_user_id = ANY ($1::uuid[])
       GROUP BY i.app_user_id`,
      [ids]
    )
    return result.rows
  },

  /** Les certifications collectées des personnes morales, retrouvées comme leurs preuves (179). */
  async findPublicAccountCollected(query: {
    ids?: readonly string[]
    twitterIds?: readonly string[]
    twitterUsernames?: readonly string[]
  }): Promise<PublicAccountProofsRow[]> {
    const ids = [...new Set(query.ids ?? [])].filter(id => UUID.test(id))
    const twitterIds = [...new Set(query.twitterIds ?? [])].filter(id => /^\d{1,20}$/.test(id))
    const usernames = [...new Set((query.twitterUsernames ?? []).map(name => name.toLowerCase()))]
    if (ids.length === 0 && twitterIds.length === 0 && usernames.length === 0) return []
    const result = await queryNetwork<PublicAccountProofsRow>(
      `SELECT pa.id::text AS public_account_id, pa.twitter_id::text AS twitter_id,
              nullif(lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')), '') AS twitter_username,
              'bluesky' AS network, '' AS instance, ${COLLECTED_PROOFS} AS proofs
       FROM network.bluesky_certifications c
       JOIN network.bluesky_certifiers f ON f.issuer_did = c.issuer_did
       JOIN consent.public_accounts pa ON pa.id = c.public_account_id
       WHERE pa.id = ANY ($1::uuid[])
          OR pa.twitter_id = ANY ($2::bigint[])
          OR lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')) = ANY ($3::text[])
       GROUP BY pa.id, pa.twitter_id, pa.twitter_username`,
      [ids, twitterIds, usernames]
    )
    return result.rows
  },

  /** Ce que ce membre a changé au défaut. */
  async findChoices(userId: string): Promise<CertifierChoiceRow[]> {
    if (!UUID.test(userId)) return []
    const result = await queryNetwork<CertifierChoiceRow>(
      `SELECT issuer_did, shown FROM network.certifier_choices WHERE user_id = $1::uuid`,
      [userId]
    )
    return result.rows
  },

  /** Tous les certificateurs connus : les reconnus d'abord, puis par nombre de nos comptes certifiés. */
  async listCertifiers(): Promise<CertifierRow[]> {
    const result = await queryNetwork<CertifierRow>(
      `SELECT issuer_did, handle, display_name, trusted, certified_accounts
       FROM network.bluesky_certifiers
       WHERE certified_accounts > 0
       ORDER BY trusted DESC, certified_accounts DESC, lower(coalesce(display_name, handle, issuer_did))`
    )
    return result.rows
  },

  /** Un certificateur connu, ou null. */
  async findCertifier(issuerDid: string): Promise<CertifierRow | null> {
    const result = await queryNetwork<CertifierRow>(
      `SELECT issuer_did, handle, display_name, trusted, certified_accounts
       FROM network.bluesky_certifiers WHERE issuer_did = $1`,
      [issuerDid]
    )
    return result.rows[0] ?? null
  },

  /** Garde le choix (`shown`), ou l'efface (`null` : revenu au défaut). */
  async saveChoice(userId: string, issuerDid: string, shown: boolean | null): Promise<void> {
    if (shown === null) {
      await queryNetwork(`DELETE FROM network.certifier_choices WHERE user_id = $1::uuid AND issuer_did = $2`, [userId, issuerDid])
      return
    }
    await queryNetwork(
      `INSERT INTO network.certifier_choices (user_id, issuer_did, shown, updated_at) VALUES ($1::uuid, $2, $3, now())
       ON CONFLICT (user_id, issuer_did) DO UPDATE SET shown = EXCLUDED.shown, updated_at = now()`,
      [userId, issuerDid, shown]
    )
  },
}
