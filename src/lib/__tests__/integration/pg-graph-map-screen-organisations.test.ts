import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryGraph } from '@/lib/database'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'

/**
 * Le « @ » de la carte avec les personnes morales sans identité (08/12 ; migration 181) sur une vraie base :
 * des nœuds posés hors du carré de la carte (x, y ≈ -0,45 : aucun vrai nœud n'y est), des fiches de
 * consent.public_accounts écrites par le rôle de fixture ; la lecture par le rôle de l'app (repository).
 * Sauté sans TEST_DB_FIXTURE_USER ou sans 181. Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryGraph<{ ok: boolean }>(
    `SELECT COALESCE((SELECT 'person_key' = ANY(p.proargnames) FROM pg_proc p
       WHERE p.oid = to_regprocedure('network.map_screen_accounts(uuid, double precision, double precision, double precision, double precision, integer, integer)')), false) AS ok`,
  )
).rows[0]?.ok === true

const base = 81_000_000_000_000 + Math.floor(Math.random() * 9_000_000_000_000)
const X = { bsky: String(base + 1), masto: String(base + 2), xOnly: String(base + 3), withIdentity: String(base + 4), outside: String(base + 5) }
const ALL_X = Object.values(X)
const PA = { bsky: randomUUID(), masto: randomUUID(), xOnly: randomUUID(), withIdentity: randomUUID(), outside: randomUUID() }
const tag = randomUUID().replace(/-/g, '').slice(0, 8)
const WINDOW = { minX: -0.46, maxX: -0.4, minY: -0.46, maxY: -0.4 }
const viewer = randomUUID()

let db: Client
let nodesTable = ''
let identityId: string | null = null

describe.skipIf(!canRun)('network.map_screen_accounts : les personnes morales sans identité (181)', () => {
  beforeAll(async () => {
    db = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await db.connect()
    nodesTable = (await db.query<{ t: string }>(`SELECT nodes_table AS t FROM graph.versions WHERE is_current`)).rows[0].t
    // Quatre nœuds dans la fenêtre, un dehors ; des degrés pour l'ordre.
    await db.query(
      `INSERT INTO graph.${nodesTable} (id, x, y, community, degree)
       SELECT t.id, t.x, t.y, 0, t.d FROM unnest($1::bigint[], $2::float8[], $3::float8[], $4::float8[]) AS t(id, x, y, d)`,
      [[X.bsky, X.masto, X.xOnly, X.withIdentity, X.outside], [-0.45, -0.44, -0.43, -0.42, -0.2], [-0.45, -0.44, -0.43, -0.42, -0.2], [90, 80, 70, 60, 50]],
    )
    await db.query(
      `INSERT INTO consent.public_accounts (id, twitter_id, twitter_username, name, bluesky_username, bluesky_image, mastodon_username, mastodon_instance, mastodon_image)
       VALUES ($1::uuid, $6::bigint, 'org_b', 'Organisation Bluesky', 'org-${tag}.bsky.social', 'https://cdn.example/b.jpg', NULL, NULL, NULL),
              ($2::uuid, $7::bigint, 'org_m', 'Organisation Mastodon', NULL, NULL, '@org_${tag}', 'Mastodon.Example', 'https://cdn.example/m.jpg'),
              ($3::uuid, $8::bigint, 'org_x', 'Organisation X seule', NULL, NULL, NULL, NULL, NULL),
              ($4::uuid, $9::bigint, 'org_i', 'Organisation avec identité', 'orgi-${tag}.bsky.social', NULL, NULL, NULL, NULL),
              ($5::uuid, $10::bigint, 'org_o', 'Organisation hors fenêtre', 'orgo-${tag}.bsky.social', NULL, NULL, NULL, NULL)`,
      [PA.bsky, PA.masto, PA.xOnly, PA.withIdentity, PA.outside, X.bsky, X.masto, X.xOnly, X.withIdentity, X.outside],
    )
    // Une personne morale dont le compte X est au dictionnaire : la branche des identités la traite, pas celle des `x:`.
    identityId = (await db.query<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)).rows[0].id
    await db.query(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, 'twitter', $2, 'org_i', '')`,
      [identityId, X.withIdentity],
    )
  })

  afterAll(async () => {
    if (!db) return
    const failures: unknown[] = []
    const run = (text: string, params: unknown[]) => db.query(text, params).catch(error => failures.push(error))
    await run(`DELETE FROM consent.public_accounts WHERE id = ANY($1::uuid[])`, [Object.values(PA)])
    if (identityId) await run(`DELETE FROM identity.identities WHERE id = $1::uuid`, [identityId])
    if (nodesTable) await run(`DELETE FROM graph.${nodesTable} WHERE id = ANY($1::bigint[])`, [ALL_X])
    await db.end()
    expect(failures).toEqual([])
  })

  it('une personne morale sans identité, avec un Bluesky ou un Mastodon : montrée, clé x:, sans identité, niveau legal', async () => {
    const response = await pgGraphMapRepository.screenAccounts(viewer, WINDOW)
    expect(response).not.toBeNull()
    const ours = response!.accounts.filter(a => ALL_X.some(x => a.key === `x:${x}`))
    expect(ours.map(a => a.key)).toEqual([`x:${X.bsky}`, `x:${X.masto}`])
    expect(ours[0]).toMatchObject({
      identityId: null, level: 'legal', name: 'Organisation Bluesky', handle: `org-${tag}.bsky.social`, handleNetwork: 'bluesky',
      avatarUrl: 'https://cdn.example/b.jpg', community: 0, picked: 'top',
    })
    // Mastodon : pseudo@instance, sans @ devant, instance normalisée ; l'avatar de CE compte.
    expect(ours[1]).toMatchObject({
      identityId: null, level: 'legal', handle: `org_${tag}@mastodon.example`, handleNetwork: 'mastodon', avatarUrl: 'https://cdn.example/m.jpg',
    })
  })

  it('jamais : une fiche sans Bluesky ni Mastodon, une fiche dont le compte X a une identité (clé x:), un nœud hors de la fenêtre', async () => {
    const response = await pgGraphMapRepository.screenAccounts(viewer, WINDOW)
    const keys = response!.accounts.map(a => a.key)
    expect(keys).not.toContain(`x:${X.xOnly}`)
    expect(keys).not.toContain(`x:${X.withIdentity}`)
    expect(keys).not.toContain(`x:${X.outside}`)
    // Une ligne sans identité n'est jamais une cible de suivi.
    expect(response!.accounts.filter(a => a.identityId === null).every(a => a.level === 'legal')).toBe(true)
  })

  it('le plafond reste : p_top + p_random, et `followable_total` compte les personnes morales', async () => {
    const rows = (await queryGraph<{ n: number; total: number }>(
      `SELECT count(*)::int AS n, max(followable_total) AS total
       FROM network.map_screen_accounts($1::uuid, $2, $3, $4, $5, 1, 0)`,
      [viewer, WINDOW.minX, WINDOW.maxX, WINDOW.minY, WINDOW.maxY],
    )).rows[0]
    expect(rows.n).toBe(1)
    expect(rows.total).toBeGreaterThanOrEqual(2)
  })
})
