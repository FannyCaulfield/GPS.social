import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'

/**
 * Migration 190 sur une vraie base : network.showable_identities avec une liste d'identités lit ce
 * qui les concerne au lieu de tout calculer, et doit rendre EXACTEMENT les lignes de la version
 * sans liste, filtrées. Lecture seule, sur les données de la base : rien n'est écrit.
 *
 * Le rôle de l'app n'exécute pas la fonction (interne) : rôle de fixture. Sauté sans lui ou sans 190.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canConnect = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

let fixture: Client
let has190 = false

type Diff = { missing: number; extra: number; n: number }

/** Les lignes de la version par identité contre celles de la version complète, pour les mêmes identités. */
async function compare(idsSql: string): Promise<Diff> {
  const res = await fixture.query<{ missing: string; extra: string; n: string }>(
    `WITH ids AS (${idsSql}),
          tout AS (SELECT f.* FROM ids, network.showable_identities(NULL) f WHERE f.identity_id = ANY (ids.a)),
          part AS (SELECT p.* FROM ids, network.showable_identities(ids.a) p)
     SELECT (SELECT count(*) FROM (SELECT * FROM tout EXCEPT SELECT * FROM part) d) AS missing,
            (SELECT count(*) FROM (SELECT * FROM part EXCEPT SELECT * FROM tout) d) AS extra,
            (SELECT count(*) FROM part) AS n`
  )
  const row = res.rows[0]
  return { missing: Number(row.missing), extra: Number(row.extra), n: Number(row.n) }
}

describe.skipIf(!canConnect)('showable_identities par identité (190)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    has190 = (await fixture.query<{ ok: boolean }>(
      `SELECT strpos(pg_get_functiondef('network.showable_identities(uuid[])'::regprocedure), '190 :') > 0 AS ok`
    )).rows[0]?.ok === true
  })

  afterAll(async () => {
    await fixture?.end()
  })

  it('montrables et non montrables tirées au hasard : les mêmes lignes (niveau, feed, propriétaire du feed)', async (ctx) => {
    if (!has190) ctx.skip()
    const diff = await compare(
      `SELECT array_agg(id) AS a FROM (
         (SELECT s.identity_id AS id FROM network.showable_identities(NULL) s ORDER BY random() LIMIT 500)
         UNION
         (SELECT i.id FROM identity.identities i ORDER BY random() LIMIT 500)) t`
    )
    expect(diff).toMatchObject({ missing: 0, extra: 0 })
    expect(diff.n).toBeGreaterThan(0)
  })

  it('toutes les personnes morales qui ont une identité : niveau `legal` (ou plus) des deux côtés', async (ctx) => {
    if (!has190) ctx.skip()
    const diff = await compare(
      `SELECT array_agg(x.identity_id) AS a
       FROM consent.public_accounts pa
       JOIN identity.platform_accounts x
         ON x.platform = 'twitter' AND x.platform_instance = '' AND x.platform_account_id = pa.twitter_id::text`
    )
    expect(diff).toMatchObject({ missing: 0, extra: 0 })
  })

  it('liste vide : aucune ligne ; identité inconnue : aucune ligne', async (ctx) => {
    if (!has190) ctx.skip()
    const empty = await fixture.query(`SELECT * FROM network.showable_identities('{}'::uuid[])`)
    expect(empty.rows).toEqual([])
    const unknown = await fixture.query(
      `SELECT * FROM network.showable_identities(ARRAY['00000000-0000-4000-8000-000000000000'::uuid])`
    )
    expect(unknown.rows).toEqual([])
  })
})
