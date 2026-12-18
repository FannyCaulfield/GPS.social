import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'

/**
 * Deuxième lot d'optimisations de charge, sur une vraie base : chaque migration rend EXACTEMENT ce que
 * rendait le calcul d'avant.
 *   - 192 : le search_path du rôle de l'app couvre celui de chacun de ses pools ;
 *   - 193 : my_network_to_follow_first = my_network_to_follow_page + my_network_to_follow_unlinked +
 *     my_relations_counts ;
 *   - 194 : la recherche par saisie (search_accounts_page, liste `all`) avec la copie des montrables
 *     = sans elle (copie vieillie, donc ignorée) ;
 *   - 195 : le classement « pertinent » (search_ranking) avec la copie = sans elle ;
 *   - 196 : community_top_accounts_among en une requête = le corps ligne à ligne de 189, recopié ici.
 * Chaque comparaison tourne dans une transaction annulée : les écritures des fonctions (062 : suivis par
 * identité ; 052 : arrivées d'À suivre) ne restent pas. Rôle de fixture (les fonctions internes ne sont
 * pas ouvertes à l'app). Chaque bloc est sauté sans sa migration.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canConnect = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

let fixture: Client

async function signed(signature: string, mark: string): Promise<boolean> {
  const res = await fixture.query<{ ok: boolean | null }>(
    `SELECT CASE WHEN to_regprocedure($1) IS NULL THEN false
                 ELSE strpos(pg_get_functiondef(to_regprocedure($1)), $2) > 0 END AS ok`,
    [signature, mark]
  )
  return res.rows[0]?.ok === true
}

/** Lance `run` dans une transaction annulée à la fin, quoi qu'il arrive. */
async function rolledBack<T>(run: () => Promise<T>): Promise<T> {
  await fixture.query('BEGIN')
  try {
    return await run()
  } finally {
    await fixture.query('ROLLBACK')
  }
}

async function rows(sql: string, params: unknown[] = []): Promise<unknown[]> {
  return (await fixture.query<{ r: unknown }>(sql, params)).rows.map((row) => row.r)
}

beforeAll(async () => {
  if (!canConnect) return
  fixture = new Client({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'nexus',
    user: fixtureUser,
    password: process.env.TEST_DB_FIXTURE_PASSWORD,
  })
  await fixture.connect()
})

afterAll(async () => {
  await fixture?.end()
})

// Les chemins des pools de src/lib/database.ts (un par pool).
const POOL_SEARCH_PATHS = [
  '"next-auth", public',
  'public',
  'consent, public',
  'jobs, public',
  'network, graph, public, "next-auth"',
  'instances, public',
  'graph, consent, network, public, "next-auth"',
  'cache, public',
]

describe.skipIf(!canConnect)('192 : le search_path du rôle de l\'app', () => {
  it('couvre le chemin de chaque pool', async (ctx) => {
    const { roleSearchPathSchemas, roleCoversSearchPath } = await import('../../database')
    const res = await fixture.query<{ rolconfig: string[] | null }>(
      `SELECT rolconfig FROM pg_catalog.pg_roles WHERE rolname = 'nexus_app'`
    )
    const schemas = roleSearchPathSchemas(res.rows[0]?.rolconfig)
    if (!schemas) ctx.skip()
    for (const path of POOL_SEARCH_PATHS) {
      expect(roleCoversSearchPath(schemas, path), path).toBe(true)
    }
  })
})

describe.skipIf(!canConnect)('193 : À suivre, première page en un appel', () => {
  let has193 = false
  beforeAll(async () => {
    has193 = await signed('network.my_network_to_follow_first(uuid, integer, boolean, boolean, integer)', 'to_follow_cand_of')
  })

  it('même page, mêmes blocs « Connectez-vous », mêmes chiffres que les trois fonctions d\'avant', async (ctx) => {
    if (!has193) ctx.skip()
    const users = (await fixture.query<{ id: string }>(
      `(SELECT u.id FROM "next-auth".users u ORDER BY random() LIMIT 4)
       UNION
       (SELECT st.source_id FROM network.sources_targets st
        WHERE st.source_id IN (SELECT u.id FROM "next-auth".users u ORDER BY random() LIMIT 200)
        GROUP BY st.source_id ORDER BY count(*) DESC LIMIT 2)`
    )).rows.map((row) => row.id)
    expect(users.length).toBeGreaterThan(0)

    for (const user of users) {
      for (const [linkedB, linkedM] of [[true, false], [false, false], [true, true]] as const) {
        const before = await rolledBack(async () => ({
          page: await rows(
            `SELECT to_jsonb(p) AS r FROM network.my_network_to_follow_page($1::uuid, NULL, NULL, 51, $2, $3) p`,
            [user, linkedB, linkedM]),
          unlinked: await rows(
            `SELECT to_jsonb(u) AS r FROM network.my_network_to_follow_unlinked($1::uuid, $2, $3, 3) u`,
            [user, linkedB, linkedM]),
          counts: await rows(`SELECT to_jsonb(n) AS r FROM network.my_relations_counts($1::uuid) n`, [user]),
        }))
        const after = await rolledBack(async () => {
          const all = (await fixture.query<{ part: string; r: Record<string, unknown> }>(
            `SELECT a.part, to_jsonb(a) AS r
             FROM network.my_network_to_follow_first($1::uuid, 51, $2, $3, 3) a`,
            [user, linkedB, linkedM])).rows
          const pick = (r: Record<string, unknown>, drop: string[]) =>
            Object.fromEntries(Object.entries(r).filter(([key]) => !drop.includes(key)))
          return {
            page: all.filter((x) => x.part === 'main')
              .map((x) => pick(x.r, ['part', 'unlinked_network', 'unlinked_total', 'reconnectable', 'reconnected'])),
            unlinked: all.filter((x) => x.part === 'unlinked')
              .map((x) => pick(x.r, ['part', 'new_count', 'reconnectable', 'reconnected'])),
            counts: all.filter((x) => x.part === 'counts')
              .map((x) => ({ reconnectable: x.r.reconnectable, reconnected: x.r.reconnected })),
          }
        })
        expect(after, `${user} ${linkedB} ${linkedM}`).toEqual(before)
      }
    }
  }, 180_000)
})

describe.skipIf(!canConnect)('194 et 195 : la copie des montrables de la recherche', () => {
  let has194 = false
  let has195 = false
  beforeAll(async () => {
    has194 = await signed('network.search_accounts_page(uuid, text, text, integer, text[], text)', '194 :')
    has195 = await signed('network.search_ranking(uuid, text)', '195 :')
  })

  /** Sans la copie : son horodatage vieilli d'une heure, les fonctions reprennent le calcul d'avant. */
  async function ageCache(): Promise<void> {
    await fixture.query(`UPDATE network.search_showable_cache_state SET refreshed_at = now() - interval '1 hour'`)
  }

  it('194 : saisies tirées des noms eux-mêmes, même résultat avec et sans la copie', async (ctx) => {
    if (!has194) ctx.skip()
    const { user, queries } = await rolledBack(async () => {
      await fixture.query(`SELECT network.refresh_search_showable_cache()`)
      const u = (await fixture.query<{ id: string }>(
        `SELECT id FROM "next-auth".users ORDER BY random() LIMIT 1`)).rows[0]?.id
      // Une saisie fait 3 à 64 caractères (064 : en dessous, la fonction refuse, avec ou sans la copie).
      const q = (await fixture.query<{ v: string }>(
        `SELECT DISTINCT v FROM (
           SELECT btrim(substr(t, 1 + length(t) / 3, 4)) AS v
           FROM (SELECT split_part(search_text, chr(1), 1) AS t
                 FROM network.search_showable_cache ORDER BY random() LIMIT 30) x
           WHERE length(t) >= 6) y
         WHERE length(v) >= 3`)).rows.map((row) => row.v)
      return { user: u, queries: q }
    })
    expect(user).toBeTruthy()
    expect(queries.length).toBeGreaterThan(0)

    const search = (q: string) => rows(
      `SELECT to_jsonb(r) AS r FROM network.search_accounts_page($1::uuid, 'all', $2, 20, NULL, NULL) r`, [user, q])
    for (const q of [...queries, 'media', 'les', 'ame']) {
      const after = await rolledBack(async () => {
        await fixture.query(`SELECT network.refresh_search_showable_cache()`)
        return search(q)
      })
      const before = await rolledBack(async () => {
        await ageCache()
        return search(q)
      })
      expect(after, q).toEqual(before)
    }
  }, 300_000)

  it('195 : même classement « pertinent » (clés, rang, chiffre) avec et sans la copie', async (ctx) => {
    if (!has195) ctx.skip()
    const users = (await fixture.query<{ user_id: string }>(
      `SELECT user_id FROM (SELECT DISTINCT user_id FROM network.user_following_identities) u
       ORDER BY random() LIMIT 8`)).rows.map((row) => row.user_id)
    expect(users.length).toBeGreaterThan(0)

    const ranking = (user: string) => rows(
      `SELECT to_jsonb(r) AS r FROM network.search_ranking($1::uuid, 'relevant') r`, [user])
    for (const user of users) {
      const after = await rolledBack(async () => {
        await fixture.query(`SELECT network.refresh_search_showable_cache()`)
        return ranking(user)
      })
      const before = await rolledBack(async () => {
        await ageCache()
        return ranking(user)
      })
      expect(after, user).toEqual(before)
    }
  }, 300_000)
})

// Le corps de network.community_top_accounts_among tel que 189 l'a posé (ligne à ligne), sous un autre
// nom, dans pg_temp : la référence de 196.
const AMONG_189 = `
CREATE FUNCTION pg_temp.community_top_accounts_among_189(
  p_user        uuid,
  p_communities integer[],
  p_identities  uuid[],
  p_followers   integer[],
  p_limit       integer
)
RETURNS TABLE (
  person_key       text,
  identity_id      uuid,
  name             text,
  avatar_url       text,
  community        integer,
  relation         text,      -- 'follows_you' | 'following' | 'mutual' | NULL (aucune)
  accounts         jsonb,     -- les comptes, pour les icônes
  follow           jsonb,     -- { identityId, nodeId, targets: [{ network, accountId, handle, instance, status }] }
  handle           text,      -- le pseudo à afficher : le premier, Bluesky avant Mastodon
  handle_network   text,      -- 'bluesky' | 'mastodon'
  level            text,      -- 'graph' | 'legal'
  common_relations integer,   -- NULL : suivis inconnus de l'un des deux (062)
  followers        integer,   -- membres de GPS.social qui suivent la personne (062), tel que reçu
  handle_avatar_url text      -- 069 : l'avatar du compte dont \`handle\` est le pseudo, et d'aucun autre
)
LANGUAGE plpgsql VOLATILE
SECURITY DEFINER
SET search_path = ''
SET jit = off
AS $$
#variable_conflict use_column
DECLARE
  v_n         integer;
  v_my_ids    uuid[];
  v_mine      boolean;
  v_counts    integer[] := '{}';
  c           record;
  t           record;
  k           network.my_network_key;
  r           network.my_network_row;
  v_targets   jsonb;
  v_follower  boolean;
  v_following boolean;
  v_common    integer;
BEGIN
  IF p_user IS NULL THEN
    RAISE EXCEPTION 'community: user required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 20 THEN
    RAISE EXCEPTION 'community: limit out of range (1..20)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_n := COALESCE(cardinality(p_identities), 0);
  IF COALESCE(cardinality(p_communities), 0) <> v_n OR COALESCE(cardinality(p_followers), 0) <> v_n THEN
    RAISE EXCEPTION 'community: candidate arrays of different lengths' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- 40 candidats par communauté, une centaine de communautés au plus.
  IF v_n > 4000 THEN
    RAISE EXCEPTION 'community: too many candidates (%)', v_n USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_n = 0 THEN
    RETURN;
  END IF;

  -- Mes suivis par identité, si mon empreinte de jobs a changé (062) : pour « Communs ». Une fois.
  PERFORM network.refresh_user_following_identities(p_user);
  v_mine := EXISTS (SELECT 1 FROM network.user_following_identities m WHERE m.user_id = p_user);

  -- Mes identités (les deux chemins de 059) : jamais dans la liste.
  SELECT COALESCE(array_agg(o.id), '{}'::uuid[]) INTO v_my_ids
  FROM (
    SELECT i.id FROM identity.identities i WHERE i.app_user_id = p_user
    UNION
    SELECT a.identity_id
    FROM "next-auth".social_accounts s
    JOIN identity.platform_accounts a ON a.auth_social_account_id = s.id
    WHERE s.user_id = p_user
  ) o;

  FOR c IN
    WITH input AS (
      SELECT u.community, u.identity_id, u.followers, u.ord
      FROM unnest(p_communities, p_identities, p_followers) WITH ORDINALITY AS u(community, identity_id, followers, ord)
      WHERE u.identity_id IS NOT NULL AND u.community IS NOT NULL AND u.community >= 0
    ),
    -- Le droit d'apparaître, relu maintenant, sur ces identités seulement : la liste reçue a pu être
    -- calculée il y a une heure.
    shown AS MATERIALIZED (
      SELECT s.identity_id, s.level
      FROM network.showable_identities((SELECT array_agg(DISTINCT i.identity_id) FROM input i)) s
      WHERE s.level IN ('graph', 'legal')
    ),
    cand AS (
      SELECT i.community, i.identity_id, i.followers, i.ord, s.level
      FROM input i
      JOIN shown s ON s.identity_id = i.identity_id
      WHERE i.identity_id <> ALL (v_my_ids)
    ),
    -- Les comptes de chaque candidat, relus : \`b\` / \`m\` = un pseudo Bluesky / Mastodon affichable et
    -- suivable (les règles de 064).
    acc AS (
      SELECT cd.community, cd.identity_id, cd.level, cd.followers, cd.ord, a.kind, a.created_at, a.handle
      FROM cand cd
      JOIN LATERAL (
        SELECT pa.created_at,
               CASE
                 WHEN COALESCE(pa.platform_username, '') = '' THEN NULL  -- 070 : un compte modéré compte comme les autres
                 WHEN pa.platform = 'bluesky' AND pa.platform_instance = '' AND pa.platform_username NOT LIKE 'did:%' THEN 'b'
                 WHEN pa.platform = 'mastodon' AND network.my_network_norm_instance(pa.platform_instance) <> '' THEN 'm'
               END AS kind,
               CASE pa.platform
                 WHEN 'mastodon' THEN ltrim(pa.platform_username, '@') || '@' || network.my_network_norm_instance(pa.platform_instance)
                 ELSE pa.platform_username
               END AS handle
        FROM identity.platform_accounts pa
        WHERE pa.identity_id = cd.identity_id
      ) a ON true
    ),
    -- Une ligne par personne et par communauté : le pseudo rendu est le premier, Bluesky avant Mastodon.
    picked AS (
      SELECT DISTINCT ON (w.community, w.identity_id)
             w.community, w.identity_id, w.level, w.followers, w.ord, w.handle,
             CASE w.kind WHEN 'b' THEN 'bluesky' ELSE 'mastodon' END AS handle_network
      FROM acc w
      WHERE w.kind IN ('b', 'm')
      ORDER BY w.community, w.identity_id, w.kind, w.created_at
    )
    SELECT p.community, p.identity_id, p.level, p.handle, p.handle_network, p.followers
    FROM picked p
    ORDER BY p.ord
  LOOP
    CONTINUE WHEN COALESCE(v_counts[c.community + 1], 0) >= p_limit;

    SELECT * INTO t FROM network.feed_author_targets(p_user, c.identity_id);
    -- Mon compte Mastodon sous une autre écriture de l'instance (050) : pas dans v_my_ids.
    CONTINUE WHEN t.is_self;

    IF t.node_id IS NOT NULL THEN
      k := ROW('x', t.node_id::text, c.identity_id, t.node_id, NULL, NULL, NULL, NULL)::network.my_network_key;
    ELSE
      k := ROW('gps', c.identity_id::text, c.identity_id, NULL, NULL, NULL, NULL, NULL)::network.my_network_key;
    END IF;
    r := network.my_network_build(p_user, 'to_follow', k);

    -- La communauté rendue est celle que my_network_build lit : si ce n'est pas celle du candidat
    -- (personne à plusieurs comptes X, compte X changé depuis le calcul de la liste), pas de ligne.
    CONTINUE WHEN r.community IS DISTINCT FROM c.community;

    v_targets := '[]'::jsonb;
    IF t.b_did IS NOT NULL THEN
      v_targets := v_targets || jsonb_build_object(
        'network', 'bluesky', 'accountId', t.b_did, 'handle', t.b_handle, 'instance', NULL,
        'status', t.b_status);
    END IF;
    IF t.m_id IS NOT NULL THEN
      v_targets := v_targets || jsonb_build_object(
        'network', 'mastodon', 'accountId', t.m_id, 'handle', ltrim(t.m_user, '@'), 'instance', t.m_inst,
        'status', t.m_status);
    END IF;

    v_follower  := network.my_network_is_follower(p_user, c.identity_id, NULL, NULL, NULL);
    v_following := COALESCE(
                     t.b_status = 'followed' OR t.m_status = 'followed'
                     OR network.my_network_identity_in(p_user, c.identity_id, 'following', ARRAY['twitter']),
                     false);

    SELECT CASE
             WHEN NOT v_mine OR i.app_user_id IS NULL THEN NULL
             WHEN NOT EXISTS (SELECT 1 FROM network.user_following_identities th WHERE th.user_id = i.app_user_id) THEN NULL
             ELSE (
               SELECT count(*)::integer
               FROM network.user_following_identities theirs
               JOIN network.user_following_identities mine
                 ON mine.user_id = p_user AND mine.identity_id = theirs.identity_id
               WHERE theirs.user_id = i.app_user_id)
           END
      INTO v_common
    FROM identity.identities i
    WHERE i.id = c.identity_id;

    person_key       := 'i:' || c.identity_id::text;
    identity_id      := c.identity_id;
    name             := r.name;
    avatar_url       := r.avatar_url;
    community        := r.community;
    relation         := CASE WHEN v_follower AND v_following THEN 'mutual'
                             WHEN v_following THEN 'following'
                             WHEN v_follower THEN 'follows_you' END;
    -- Niveaux \`graph\` et \`legal\` : le compte X est rendu (064).
    accounts         := COALESCE(r.accounts, '[]'::jsonb);
    follow           := jsonb_build_object('identityId', c.identity_id::text, 'nodeId', t.node_id::text, 'targets', v_targets);
    handle           := c.handle;
    handle_network   := c.handle_network;
    level            := c.level;
    common_relations := v_common;
    followers        := c.followers;
    handle_avatar_url := network.search_handle_avatar(c.identity_id, c.handle_network, c.handle);
    v_counts[c.community + 1] := COALESCE(v_counts[c.community + 1], 0) + 1;
    RETURN NEXT;
  END LOOP;
END;
$$;
`

describe.skipIf(!canConnect)('196 : comptes influents en une requête', () => {
  let has196 = false
  beforeAll(async () => {
    has196 = await signed('network.community_top_accounts_among(uuid, integer[], uuid[], integer[], integer)', '196 :')
  })

  it('mêmes lignes, dans le même ordre, que le corps de 189', async (ctx) => {
    if (!has196) ctx.skip()
    await rolledBack(async () => {
      await fixture.query(AMONG_189)
      // La liste commune de quelques grandes communautés (comme l'app : 16 candidats chacune), plus des
      // identités montrables rangées dans une communauté qui n'est pas la leur (lignes à écarter).
      await fixture.query(
        `CREATE TEMP TABLE cands ON COMMIT DROP AS
         SELECT c.community, t.identity_id, t.followers, row_number() OVER (ORDER BY c.community, t.followers DESC, t.identity_id) AS ord
         FROM (SELECT g.community FROM graph.graph_current g WHERE g.community IS NOT NULL
               GROUP BY g.community ORDER BY count(*) DESC LIMIT 4) c
         CROSS JOIN LATERAL network.community_top_candidates(c.community, 16) t`)
      await fixture.query(
        `INSERT INTO cands
         SELECT (SELECT min(community) FROM cands), s.identity_id, 1, 1000 + row_number() OVER ()
         FROM (SELECT identity_id FROM network.showable_identities(NULL) WHERE level IN ('graph', 'legal')
               ORDER BY random() LIMIT 20) s`)
      const users = (await fixture.query<{ id: string }>(
        `(SELECT u.id FROM "next-auth".users u ORDER BY random() LIMIT 6)
         UNION
         (SELECT i.app_user_id FROM identity.identities i
          WHERE i.id IN (SELECT identity_id FROM cands) AND i.app_user_id IS NOT NULL LIMIT 2)`
      )).rows.map((row) => row.id)
      expect(users.length).toBeGreaterThan(0)

      let total = 0
      for (const user of users) {
        for (const limit of [8, 3]) {
          const call = (fn: string) => rows(
            `SELECT to_jsonb(x) AS r
             FROM (SELECT array_agg(community ORDER BY ord) AS cs, array_agg(identity_id ORDER BY ord) AS ids,
                          array_agg(followers ORDER BY ord) AS fs FROM cands) a,
                  ${fn}($1::uuid, a.cs, a.ids, a.fs, $2) x`, [user, limit])
          const before = await call('pg_temp.community_top_accounts_among_189')
          const after = await call('network.community_top_accounts_among')
          expect(after, `${user} ${limit}`).toEqual(before)
          total += after.length
        }
      }
      expect(total).toBeGreaterThan(0)
    })
  }, 300_000)
})
