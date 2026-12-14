import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'

/**
 * Migration 191 sur une vraie base : consent.public_accounts.search_norm_text (les quatre textes d'une
 * personne morale normalisés une fois, séparés par chr(1)) doit dire « contient la saisie » exactement
 * quand l'ancienne écriture le disait (un des quatre textes normalisés la contient). Lecture seule, sur
 * les données de la base ; saisies tirées des textes eux-mêmes. Rôle de fixture (search_norm est
 * interne). Sauté sans lui ou sans 191.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canConnect = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

let fixture: Client
let has191 = false

describe.skipIf(!canConnect)('saisie : le texte des personnes morales normalisé une fois (191)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    has191 = (await fixture.query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'consent' AND table_name = 'public_accounts' AND column_name = 'search_norm_text') AS ok`
    )).rows[0]?.ok === true
  })

  afterAll(async () => {
    await fixture?.end()
  })

  it('mêmes lignes trouvées que les quatre normalisations, pour 100 saisies tirées des textes', async (ctx) => {
    if (!has191) ctx.skip()
    const res = await fixture.query<{ differences: string; n: string }>(
      `WITH q AS (
         SELECT DISTINCT substr(network.search_norm(x), 2, 4) AS v
         FROM (SELECT unnest(ARRAY[twitter_username, name, bluesky_username, mastodon_username]) AS x
               FROM consent.public_accounts ORDER BY random() LIMIT 100) t
         WHERE char_length(network.search_norm(x)) >= 6)
       SELECT count(*) FILTER (WHERE (strpos(pa.search_norm_text, q.v) > 0) IS DISTINCT FROM COALESCE(
                strpos(network.search_norm(pa.twitter_username), q.v) > 0
                OR strpos(network.search_norm(pa.name), q.v) > 0
                OR strpos(network.search_norm(pa.bluesky_username), q.v) > 0
                OR strpos(network.search_norm(pa.mastodon_username), q.v) > 0, false)) AS differences,
              count(*) AS n
       FROM q CROSS JOIN consent.public_accounts pa
       WHERE pa.twitter_id IS NOT NULL`
    )
    expect(Number(res.rows[0].differences)).toBe(0)
    expect(Number(res.rows[0].n)).toBeGreaterThan(0)
  })

  it('une saisie ne traverse jamais deux textes (séparateur chr(1))', async (ctx) => {
    if (!has191) ctx.skip()
    const res = await fixture.query<{ crossing: string }>(
      `SELECT count(*) AS crossing FROM consent.public_accounts pa
       WHERE pa.search_norm_text <> network.search_norm(pa.twitter_username) || chr(1) || network.search_norm(pa.name)
                                    || chr(1) || network.search_norm(pa.bluesky_username) || chr(1) || network.search_norm(pa.mastodon_username)`
    )
    expect(Number(res.rows[0].crossing)).toBe(0)
  })
})
