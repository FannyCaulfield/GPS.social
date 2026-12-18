import { describe, expect, it } from 'vitest'
import { queryNetwork } from '@/lib/database'
import { DISCOVER_SEARCH_CANDIDATES } from '@/lib/types/discover'
import { searchNorm } from '@/lib/v3/search'

/**
 * Migration 142 sur une vraie base, en lecture seule (« Explorer incognito », `/discover`) :
 * - les comptes influents publics d'une communauté sont des noms de la carte de la MÊME communauté
 *   (network.map_names, 074 : les mêmes personnes, consentement relu à chaque appel) ;
 * - ils ne sortent que par une clé `i:` / `x:` ;
 * - la position publique ne répond qu'aux personnes morales ;
 * - la recherche accepte les 20 candidats que l'app trie (26/11) ; chaque compte trouvé (personne
 *   morale ou, depuis 166, membre visible) a une position publique ;
 * - 197 : chaque mot de la saisie, dans n'importe quel ordre (sauté sans 197).
 * Sauté sans base (`TEST_SKIP_DB=1`) ou sans 142. Rien n'est écrit.
 */

const canRun = process.env.TEST_SKIP_DB !== '1' && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.public_top_accounts(integer,text,integer)') IS NOT NULL
            AND to_regprocedure('network.public_legal_account(text)') IS NOT NULL
            AND to_regprocedure('network.map_names(integer)') IS NOT NULL AS ok`,
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

describe.skipIf(!canRun)('142 : les fonctions publiques sur la vraie base', () => {
  it('les comptes influents de la plus grosse communauté sont tous des noms de la carte dans cette communauté', async () => {
    const { rows: [big] } = await queryNetwork<{ community: number }>(
      'SELECT community FROM graph.graph_current GROUP BY 1 ORDER BY count(*) DESC LIMIT 1',
    )
    const { rows: top } = await queryNetwork<{ person_key: string }>(
      'SELECT person_key FROM network.public_top_accounts($1::integer, NULL, 20)', [big.community],
    )
    for (const row of top) expect(row.person_key).toMatch(/^(i:[0-9a-f-]{36}|x:-?[0-9]{1,19})$/)
    const { rows: missing } = await queryNetwork<{ person_key: string }>(
      `SELECT t.person_key FROM network.public_top_accounts($1::integer, NULL, 20) t
       WHERE NOT EXISTS (SELECT 1 FROM network.map_names(1000000) n WHERE n.person_key = t.person_key AND n.community = $1::integer)`,
      [big.community],
    )
    expect(missing).toEqual([])
  }, 60_000)

  it('la position publique ne répond pas à un membre qui n’est pas une personne morale', async () => {
    // Le test tourne sous le rôle de l'app : pas de fonction interne (network.my_network_twitter_id
    // lui est fermée, 041) — sa conversion de l'id X est écrite ici.
    const { rows } = await queryNetwork<{ members: number; leaked: number }>(
      `WITH m AS (
         SELECT n.person_key,
                EXISTS (
                  SELECT 1 FROM identity.platform_accounts tw
                  JOIN consent.public_accounts pa
                    ON pa.twitter_id = CASE WHEN tw.platform_account_id ~ '^-?[0-9]{1,19}$' THEN tw.platform_account_id::bigint END
                  WHERE tw.identity_id = substr(n.person_key, 3)::uuid AND tw.platform = 'twitter' AND tw.platform_instance = ''
                ) AS legal
         FROM (SELECT person_key FROM network.map_names(4000) WHERE person_key LIKE 'i:%' LIMIT 200) n
       )
       SELECT count(*) FILTER (WHERE NOT m.legal)::integer AS members,
              count(*) FILTER (WHERE NOT m.legal AND EXISTS (SELECT 1 FROM network.public_legal_account(m.person_key)))::integer AS leaked
       FROM m`,
    )
    // Des membres qui ne sont pas des personnes morales dans l'échantillon, et aucun n'a de position publique.
    expect(rows[0].members).toBeGreaterThan(0)
    expect(rows[0].leaked).toBe(0)
  }, 60_000)

  it('la recherche des personnes morales rend les 20 candidats que l’app trie par nom affiché (26/11)', async () => {
    // L'app demande DISCOVER_SEARCH_CANDIDATES (20, la borne de 142) puis garde les 4 noms affichés les plus courts.
    const { rows } = await queryNetwork<{ person_key: string; name: string }>(
      'SELECT person_key, name FROM network.public_accounts_search($1::text, $2::integer)', ['fra', DISCOVER_SEARCH_CANDIDATES],
    )
    expect(rows.length).toBeLessThanOrEqual(DISCOVER_SEARCH_CANDIDATES)
    for (const row of rows) {
      expect(row.person_key).toMatch(/^(i:[0-9a-f-]{36}|x:-?[0-9]{1,19})$/)
      expect(row.name.trim()).not.toBe('')
    }
    await expect(queryNetwork('SELECT * FROM network.public_accounts_search($1::text, 21)', ['fra'])).rejects.toThrow(/limit out of range/)
  }, 60_000)

  it('166 : chaque compte trouvé, personne morale ou membre visible, a une position publique (118)', async () => {
    const { rows } = await queryNetwork<{ missing: number }>(
      `SELECT count(*)::integer AS missing FROM network.public_accounts_search('france', 20) s
       WHERE NOT EXISTS (SELECT 1 FROM network.map_account(s.person_key))`,
    )
    expect(rows[0].missing).toBe(0)
  }, 60_000)

  it('197 : chaque mot, dans n’importe quel ordre — un nom à l’envers est retrouvé, et chaque compte trouvé a toujours une position publique', async (ctx) => {
    const { rows: [signed] } = await queryNetwork<{ ok: boolean }>(
      `SELECT strpos(pg_get_functiondef('network.public_accounts_search(text, integer)'::regprocedure), '197 :') > 0 AS ok`,
    )
    if (!signed?.ok) ctx.skip()
    // Des noms de deux mots ou plus parmi ce que la recherche rend déjà (personnes morales et membres visibles).
    const { rows: found } = await queryNetwork<{ person_key: string; name: string }>(
      'SELECT person_key, name FROM network.public_accounts_search($1::text, 20)', ['fra'],
    )
    const named = found
      .map((row) => ({ key: row.person_key, words: searchNorm(row.name).split(/\s+/).filter((word) => /^[a-z]{3,}$/.test(word)) }))
      .filter((row) => row.words.length >= 2)
      .slice(0, 5)
    let checked = 0
    for (const { key, words } of named) {
      const reversed = `${words[1]} ${words[0]}`
      const { rows } = await queryNetwork<{ person_key: string }>(
        'SELECT person_key FROM network.public_accounts_search($1::text, 20)', [reversed],
      )
      // 20 lignes : la liste est pleine, la personne peut être plus loin (plus petit degré) ; sinon elle y est.
      if (rows.length < 20) {
        expect(rows.map((row) => row.person_key)).toContain(key)
        checked += 1
      }
      // Toujours les mêmes personnes : visibles sur le graphe ou personnes morales, placées (118). Un membre non
      // visible n'est jamais trouvé, quel que soit l'ordre des mots.
      const { rows: [placed] } = await queryNetwork<{ missing: number }>(
        `SELECT count(*)::integer AS missing FROM network.public_accounts_search($1::text, 20) s
         WHERE NOT EXISTS (SELECT 1 FROM network.map_account(s.person_key))`, [reversed],
      )
      expect(placed.missing).toBe(0)
    }
    if (named.length > 0) expect(checked).toBeGreaterThan(0)
  }, 60_000)
})
