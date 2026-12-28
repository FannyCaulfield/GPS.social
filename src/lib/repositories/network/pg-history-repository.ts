import type { PoolClient } from 'pg'
import { queryNetwork, transactionNetwork } from '../../database'
import type { HistoryCategory } from '../../v3/history'
import { HISTORY_CONSENT_TYPES } from '../../v3/history'

/**
 * « Votre historique » (H1) : la lecture de tout ce que la base garde des gestes d'une personne,
 * une page à la fois, du plus récent au plus ancien. Une seule requête, une branche par source :
 *
 * - consents : consent.newsletter_consents — sans les valeurs semées à la création du compte
 *   (`consent_origin = 'default'`) ni les lignes `bluesky_dm` / `mastodon_dm` à false écrites par
 *   le déclencheur 032 (même `created_at` qu'une ligne `personalized_support` de la personne : même
 *   transaction) ; une ligne active modifiée sur place plus tard (`upsertConsent`, ancien chemin)
 *   est datée de sa modification ; et consent.consent_names (visibilité du nom) ;
 * - follows : jobs.follow_jobs (un job = une entrée, comptée par réseau), jobs.unfollow_jobs, et
 *   les suivis d'avant les jobs du v3 (network.legacy_follows, 183 : copiés une fois des archives X,
 *   sources_targets de la personne et sources_followers où elle est le follower, sans les lignes
 *   écrites à l'envers par l'ancien worker ; supprimer une archive n'y touche pas), regroupés par
 *   réseau et par jour de Paris, sans ce qu'un job du v3 a déjà fait (même cible, même réseau) ni
 *   doublon entre contact de l'archive et membre suivi ;
 * - posts : network.member_history (♡ ↻, 136), network.feed_published_posts (une entrée par
 *   rédaction, un lien par réseau) ;
 * - accounts : network.member_history (comptes liés / déliés, Mon nom et ma photo, connexions — 139,
 *   gardées un an), jobs.import_jobs, jobs.network_sync_jobs (la récupération d'un réseau, par
 *   réseau et par jour de Paris ; sans les synchros d'activité : la personne n'a rien fait) ;
 * - reports : network.feed_reports (`reporter_user_id`), « reçu » ou « traité », jamais la décision.
 *
 * Chaque branche filtre sur la personne (paramètre $1) et sur la catégorie demandée ($6) ; le tri
 * et le curseur se font sur (date, clé) — la date rendue en texte à la microseconde, pour que le
 * curseur ne saute ni ne répète une ligne. Plafonnée (statement_timeout) : au-delà, 57014.
 */

export const HISTORY_TIMEOUT_MS = 5_000

export type HistoryRow = {
  at: string
  key: string
  category: HistoryCategory
  type: string
  data: Record<string, unknown>
}

const AT = (column: string) => `to_char((${column}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

/** Ce que les jobs du v3 ont suivi pour la personne : (id X de la cible, réseau). */
const V3_FOLLOWED = `
  SELECT DISTINCT i.node_id, i.network
  FROM jobs.follow_jobs j
  JOIN jobs.follow_job_items i ON i.job_id = j.id
  WHERE j.user_id = $1::uuid AND i.status = 'followed'`

/**
 * Les suivis d'avant les jobs du v3, un compte par ligne : (réseau, date, clé de la cible, compte).
 * `x:<id X>` pour un contact de l'archive, `u:<membre>` pour un membre suivi sans archive
 * (network.legacy_follows, 183). Partagé par la page (regroupée) et le dépli d'un groupe.
 */
export const LEGACY_FOLLOWS = `
  legacy_raw AS (
    SELECT lf.network, lf.followed_at AS at, lf.target_key AS target, lf.target_x_id AS x_id, lf.handle, lf.instance
    FROM network.legacy_follows lf
    WHERE lf.user_id = $1::uuid
  ),
  legacy AS (
    SELECT r.network, r.at, r.target, r.handle, r.instance
    FROM legacy_raw r
    WHERE NOT EXISTS (SELECT 1 FROM v3_followed v WHERE v.network = r.network AND v.node_id = r.x_id)
      -- Un membre suivi sans archive ET présent dans l'archive de la personne : compté une fois (archive).
      AND NOT (r.target LIKE 'u:%' AND r.x_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM legacy_raw a WHERE a.target = 'x:' || r.x_id AND a.network = r.network))
  )`

const PARIS_DAY = (column: string) => `to_char((${column}) AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD')`

const PAGE_SQL = `
WITH v3_followed AS (${V3_FOLLOWED}),
${LEGACY_FOLLOWS},
entries AS (
  -- Consentements
  SELECT CASE WHEN n.is_active AND n.updated_at > n.created_at + interval '5 seconds' THEN n.updated_at
              ELSE coalesce(n.created_at, n.consent_timestamp) END AS at,
         'c:' || n.id AS key, 'consents' AS category, 'consent' AS type,
         jsonb_build_object('consent', CASE WHEN n.consent_type = 'hqx_newsletter' THEN 'email_newsletter' ELSE n.consent_type END,
                            'value', n.consent_value, 'ua', n.user_agent) AS data
  FROM consent.newsletter_consents n
  WHERE 'consents' = ANY($5::text[]) AND n.user_id = $1::uuid
    AND n.consent_origin <> 'default'
    AND (n.consent_type = ANY($6::text[]) OR n.consent_type = 'hqx_newsletter')
    AND NOT (n.consent_type IN ('bluesky_dm', 'mastodon_dm') AND n.consent_value = false AND EXISTS (
      SELECT 1 FROM consent.newsletter_consents p
      WHERE p.user_id = n.user_id AND p.consent_type = 'personalized_support' AND p.created_at = n.created_at))
  UNION ALL
  SELECT CASE WHEN cn.is_active AND cn.updated_at > cn.created_at + interval '5 seconds' THEN cn.updated_at
              ELSE coalesce(cn.created_at, cn.consent_timestamp) END,
         'n:' || cn.id, 'consents', 'graph_visibility',
         jsonb_build_object('value', cn.consent_value, 'ua', cn.user_agent)
  FROM consent.consent_names cn
  WHERE 'consents' = ANY($5::text[]) AND cn.user_id = $1::uuid
  UNION ALL
  -- Suivis par les jobs du v3 : un job = une entrée
  SELECT j.created_at, 'f:' || j.id, 'follows', 'follow_job',
         jsonb_build_object('id', j.id, 'trigger', j.triggered_by, 'status', j.status, 'counts', c.counts)
  FROM jobs.follow_jobs j
  CROSS JOIN LATERAL (
    SELECT count(*) AS total,
           coalesce(jsonb_agg(jsonb_build_object('network', x.network, 'followed', x.followed, 'failed', x.failed, 'pending', x.pending)
                              ORDER BY x.network) FILTER (WHERE x.followed + x.failed + x.pending > 0), '[]'::jsonb) AS counts
    FROM (
      SELECT i.network,
             count(*) FILTER (WHERE i.status = 'followed') AS followed,
             count(*) FILTER (WHERE i.status IN ('unavailable', 'failed_retry')) AS failed,
             count(*) FILTER (WHERE i.status = 'pending') AS pending
      FROM jobs.follow_job_items i
      WHERE i.job_id = j.id
      GROUP BY i.network
    ) x
  ) c
  WHERE 'follows' = ANY($5::text[]) AND j.user_id = $1::uuid AND c.total > 0
  UNION ALL
  -- Retraits (« Ne plus suivre ») : une personne, un ou deux comptes
  SELECT j.created_at, 'u:' || j.id, 'follows', 'unfollow_job',
         jsonb_build_object('status', j.status, 'accounts', coalesce((
           SELECT jsonb_agg(jsonb_build_object('network', i.network, 'handle', i.target_handle, 'instance', i.target_instance, 'status', i.status)
                            ORDER BY i.network)
           FROM jobs.unfollow_job_items i WHERE i.job_id = j.id), '[]'::jsonb))
  FROM jobs.unfollow_jobs j
  WHERE 'follows' = ANY($5::text[]) AND j.user_id = $1::uuid
  UNION ALL
  -- Suivis d'avant les jobs du v3 : par réseau et par jour de Paris
  SELECT max(l.at), 'l:' || l.network || ':' || ${PARIS_DAY('l.at')}, 'follows', 'legacy_follow',
         jsonb_build_object('network', l.network, 'day', ${PARIS_DAY('l.at')}, 'count', count(DISTINCT l.target))
  FROM legacy l
  WHERE 'follows' = ANY($5::text[])
  GROUP BY l.network, ${PARIS_DAY('l.at')}
  UNION ALL
  -- Le journal (136)
  SELECT h.created_at, 'h:' || h.id,
         CASE WHEN h.kind IN ('like', 'unlike', 'repost', 'unrepost', 'bookmark', 'unbookmark') THEN 'posts' ELSE 'accounts' END,
         'journal',
         jsonb_build_object('kind', h.kind, 'platform', h.platform, 'url', h.url, 'author', h.author, 'detail', h.detail)
  FROM network.member_history h
  WHERE h.user_id = $1::uuid
    AND (CASE WHEN h.kind IN ('like', 'unlike', 'repost', 'unrepost', 'bookmark', 'unbookmark') THEN 'posts' ELSE 'accounts' END) = ANY($5::text[])
  UNION ALL
  -- Posts publiés : une rédaction = une entrée, un lien par réseau
  SELECT min(p.created_at), 'p:' || p.compose_id, 'posts', 'published',
         -- reply_root (170) lu par to_jsonb : sans la colonne, NULL, jamais une erreur.
         jsonb_build_object('images', max(p.images),
                            'root', max(to_jsonb(p) ->> 'reply_root'),
                            'links', jsonb_agg(jsonb_build_object('network', p.platform, 'url', p.url, 'uri', p.uri) ORDER BY p.platform))
  FROM network.feed_published_posts p
  WHERE 'posts' = ANY($5::text[]) AND p.user_id = $1::uuid
  GROUP BY p.compose_id
  UNION ALL
  -- Imports d'archive
  SELECT ij.created_at, 'i:' || ij.id, 'accounts', 'import',
         jsonb_build_object('jobType', ij.job_type, 'status', ij.status,
                            'followers', ij.stats -> 'followers', 'following', ij.stats -> 'following')
  FROM jobs.import_jobs ij
  WHERE 'accounts' = ANY($5::text[]) AND ij.user_id = $1::uuid
  UNION ALL
  -- Récupérations du réseau (une à chaque connexion, par réseau) : par réseau et par jour de Paris
  SELECT max(s.created_at), 's:' || s.provider || ':' || ${PARIS_DAY('s.created_at')}, 'accounts', 'network_sync',
         jsonb_build_object('network', s.provider,
           'status', CASE
             WHEN bool_or(s.status IN ('success', 'partial')) THEN 'done'
             WHEN bool_or(s.status IN ('pending', 'running', 'retrying')) THEN 'running'
             WHEN bool_or(s.status = 'needs_reauth') THEN 'reauth'
             ELSE 'failed' END)
  FROM jobs.network_sync_jobs s
  WHERE 'accounts' = ANY($5::text[]) AND s.user_id = $1::uuid AND s.triggered_by <> 'user_activity'
  GROUP BY s.provider, ${PARIS_DAY('s.created_at')}
  UNION ALL
  -- Signalements : reçu ou traité, jamais la décision
  SELECT r.created_at, 'r:' || r.id, 'reports', 'report',
         jsonb_build_object('platform', r.platform, 'url', r.post_url, 'author', r.author, 'reason', r.reason,
                            'handled', r.status <> 'new')
  FROM network.feed_reports r
  WHERE 'reports' = ANY($5::text[]) AND r.reporter_user_id = $1::uuid
)
SELECT ${AT('e.at')} AS at, e.key, e.category, e.type, e.data
FROM entries e
WHERE e.at IS NOT NULL
  AND ($2::timestamptz IS NULL OR (e.at, e.key) < ($2::timestamptz, $3::text))
ORDER BY e.at DESC, e.key DESC
LIMIT $4::int`

export type HistoryGroupRow = { key: string; network: string; handle: string | null; instance: string | null; status: string; error_code: string | null }

async function capped<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  return transactionNetwork(async (client) => {
    await client.query(`SET LOCAL statement_timeout = ${HISTORY_TIMEOUT_MS}`)
    return run(client)
  })
}

export const pgHistoryRepository = {
  /** Une page (`limit` lignes au plus), après le curseur (date, clé) s'il y en a un. */
  async page(userId: string, categories: HistoryCategory[], limit: number, after: { at: string; key: string } | null): Promise<HistoryRow[]> {
    return capped(async (client) => {
      const result = await client.query<HistoryRow>(PAGE_SQL, [
        userId,
        after?.at ?? null,
        after?.key ?? null,
        limit,
        categories,
        [...HISTORY_CONSENT_TYPES],
      ])
      return result.rows
    })
  },

  /**
   * Les comptes d'un job de suivi de la personne, par id croissant. null : job inconnu ou d'une
   * autre personne (la même réponse).
   */
  async jobAccounts(userId: string, jobId: string, limit: number, afterId: number | null): Promise<HistoryGroupRow[] | null> {
    return capped(async (client) => {
      const owner = await client.query(`SELECT 1 FROM jobs.follow_jobs WHERE id = $1::uuid AND user_id = $2::uuid`, [jobId, userId])
      if (owner.rowCount === 0) return null
      const result = await client.query<HistoryGroupRow>(
        `SELECT i.id::text AS key, i.network, i.target_handle AS handle, i.target_instance AS instance, i.status, i.error_code
         FROM jobs.follow_job_items i
         WHERE i.job_id = $1::uuid AND i.user_id = $2::uuid AND ($3::bigint IS NULL OR i.id > $3::bigint)
         ORDER BY i.id
         LIMIT $4::int`,
        [jobId, userId, afterId, limit]
      )
      return result.rows
    })
  },

  /** Les comptes suivis d'avant le v3, un jour (de Paris) et un réseau, par clé de cible. */
  async legacyAccounts(userId: string, network: 'bluesky' | 'mastodon', day: string, limit: number, afterKey: string | null): Promise<HistoryGroupRow[]> {
    return capped(async (client) => {
      const result = await client.query<HistoryGroupRow>(
        `WITH v3_followed AS (${V3_FOLLOWED}),
         ${LEGACY_FOLLOWS}
         SELECT l.target AS key, l.network, max(l.handle) AS handle, max(l.instance) AS instance,
                'followed'::text AS status, NULL::text AS error_code
         FROM legacy l
         WHERE l.network = $2 AND ${PARIS_DAY('l.at')} = $3 AND ($4::text IS NULL OR l.target > $4::text)
         GROUP BY l.target, l.network
         ORDER BY l.target
         LIMIT $5::int`,
        [userId, network, day, afterKey, limit]
      )
      return result.rows
    })
  },

  /**
   * Où commencent le journal (136 : sa première ligne, toutes personnes confondues — par l'id, sans
   * parcourir la table) et l'historique de la reconnexion automatique (12/11 : la première ligne
   * `automatic_reconnect` qui n'est pas une valeur semée).
   */
  async since(): Promise<{ journal: string | null; automaticReconnect: string | null; signIns: string | null }> {
    const result = await queryNetwork<{ journal: string | null; automatic_reconnect: string | null; sign_ins: string | null }>(
      `SELECT (SELECT ${AT('h.created_at')} FROM network.member_history h ORDER BY h.id LIMIT 1) AS journal,
              (SELECT ${AT('min(h.created_at)')} FROM network.member_history h WHERE h.kind = 'sign_in') AS sign_ins,
              (SELECT ${AT('min(n.created_at)')} FROM consent.newsletter_consents n
               WHERE n.consent_type = 'automatic_reconnect' AND n.consent_origin <> 'default') AS automatic_reconnect`
    )
    return {
      journal: result.rows[0]?.journal ?? null,
      automaticReconnect: result.rows[0]?.automatic_reconnect ?? null,
      signIns: result.rows[0]?.sign_ins ?? null,
    }
  },
}
