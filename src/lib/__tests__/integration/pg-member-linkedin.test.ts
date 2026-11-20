import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgMemberLinkedinRepository } from '@/lib/repositories/network/pg-member-linkedin-repository'

/**
 * Le LinkedIn d'un membre sur ses cartes de profil (migration 101) sur une vraie base :
 * l'écriture du nom à la connexion (`pgMemberLinkedinRepository.recordName`, rôle de l'app) et
 * `network.member_linkedin`.
 *
 * Jeu de données — quatre membres, leur compte LinkedIn écrit dans `"next-auth".social_accounts`
 * comme le fait la connexion (`username` = l'e-mail ; le déclencheur crée l'identité et la ligne
 * de `identity.platform_accounts`) :
 *   Hélène  nom gardé ; UNE relation LinkedIn au même nom (casse et accents différents) → le lien
 *   Zoé     nom gardé ; DEUX relations à ce nom (homonymes)                            → le nom seul
 *   Paul    nom gardé ; aucune relation à ce nom                                      → le nom seul
 *   Nina    connectée, nom jamais gardé (connexion d'avant 101)                       → rien
 * plus une identité SANS membre dont la ligne `linkedin` porte un nom → rien (pas un membre).
 * Les noms portent une étiquette aléatoire : aucune ligne réelle de linkedin_unique_nodes ne
 * leur correspond.
 *
 * Deux rôles : écritures du jeu de données par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD ;
 * l'écriture du nom et la lecture par le rôle de l'app (repository). Sauté sans ce rôle ou sans
 * 101. Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.member_linkedin(uuid[])') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const tag = randomUUID().replace(/-/g, '').slice(0, 10)
const helene = randomUUID()
const zoe = randomUUID()
const paul = randomUUID()
const nina = randomUUID()
const MEMBERS = [helene, zoe, paul, nina]
const sub = (user: string) => `li-${tag}-${user.slice(0, 8)}`
const email = (user: string) => `${user.slice(0, 8)}@example.org`
const SLUGS = [`helene-${tag}`, `zoe-a-${tag}`, `zoe-b-${tag}`]
const identities: string[] = []
const id = {} as Record<'helene' | 'zoe' | 'paul' | 'nina' | 'orphan', string>

async function connectLinkedin(user: string) {
  await fx(
    `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance, email, is_primary)
     VALUES ($1::uuid, 'linkedin', $2, $3, '', $3, true)`,
    [user, sub(user), email(user)]
  )
  const res = await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [user])
  identities.push(res.rows[0].id)
  return res.rows[0].id
}

async function node(slug: string, first: string, last: string) {
  await fx(
    `INSERT INTO network.linkedin_unique_nodes (profile_url_normalized, profile_url, first_name, last_name)
     VALUES ($1, $2, $3, $4)`,
    [slug, `https://www.linkedin.com/in/${slug}`, first, last]
  )
}

async function read(ids: string[]) {
  const rows = await pgMemberLinkedinRepository.findByIdentities(ids)
  return new Map(rows.map(row => [row.identity_id, row]))
}

describe.skipIf(!canRun)('network.member_linkedin (101)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) SELECT unnest($1::uuid[])`, [MEMBERS])
    id.helene = await connectLinkedin(helene)
    id.zoe = await connectLinkedin(zoe)
    id.paul = await connectLinkedin(paul)
    id.nina = await connectLinkedin(nina)

    const orphan = await fx<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)
    id.orphan = orphan.rows[0].id
    identities.push(id.orphan)
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, metadata)
       VALUES ($1::uuid, 'linkedin', $2, 'orphan@example.org', jsonb_build_object('linkedin', jsonb_build_object('name', 'Orphan ' || $3::text)))`,
      [id.orphan, `li-${tag}-orphan`, tag]
    )

    await node(SLUGS[0], 'HELENE', `dupont${tag}`)
    await node(SLUGS[1], 'Zoé', `Martin${tag}`)
    await node(SLUGS[2], 'zoe', `MARTIN${tag}`)
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM network.linkedin_unique_nodes WHERE profile_url_normalized = ANY($1::text[])`, [SLUGS]],
      [`DELETE FROM "next-auth".social_accounts WHERE user_id = ANY($1::uuid[])`, [MEMBERS]],
      [`DELETE FROM identity.platform_accounts WHERE identity_id = ANY($1::uuid[])`, [identities]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [MEMBERS]],
      [`DELETE FROM identity.identities WHERE id = ANY($1::uuid[])`, [identities]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('l’écriture à la connexion (rôle de l’app) : le nom dans metadata, `username` reste l’e-mail', async () => {
    expect(await pgMemberLinkedinRepository.recordName(helene, sub(helene), { name: `Hélène Dupont${tag}`, given_name: 'Hélène', family_name: `Dupont${tag}` })).toBe(true)
    expect(await pgMemberLinkedinRepository.recordName(zoe, sub(zoe), { name: `Zoé Martin${tag}`, given_name: 'Zoé', family_name: `Martin${tag}` })).toBe(true)
    expect(await pgMemberLinkedinRepository.recordName(paul, sub(paul), { name: `Paul Personne${tag}`, given_name: 'Paul', family_name: `Personne${tag}` })).toBe(true)
    // Le compte d'un autre membre : rien n'est écrit.
    expect(await pgMemberLinkedinRepository.recordName(nina, sub(helene), { name: 'Usurpée', given_name: null, family_name: null })).toBe(false)

    const row = await fx<{ platform_username: string; metadata: any }>(
      `SELECT platform_username, metadata FROM identity.platform_accounts WHERE identity_id = $1::uuid AND platform = 'linkedin'`, [id.helene])
    expect(row.rows[0].platform_username).toBe(email(helene))
    expect(row.rows[0].metadata.linkedin).toMatchObject({ name: `Hélène Dupont${tag}`, given_name: 'Hélène', family_name: `Dupont${tag}` })
  })

  it('une seule relation à ce nom (casse et accents à part) : le nom et la page', async () => {
    const res = await read([id.helene])
    expect(res.get(id.helene)).toEqual({ identity_id: id.helene, name: `Hélène Dupont${tag}`, profile_slug: SLUGS[0] })
  })

  it('des homonymes, ou personne à ce nom : le nom sans page', async () => {
    const res = await read([id.zoe, id.paul])
    expect(res.get(id.zoe)).toEqual({ identity_id: id.zoe, name: `Zoé Martin${tag}`, profile_slug: null })
    expect(res.get(id.paul)).toEqual({ identity_id: id.paul, name: `Paul Personne${tag}`, profile_slug: null })
  })

  it('nom jamais gardé, identité sans membre : rien ; jamais l’e-mail', async () => {
    const res = await read([id.helene, id.zoe, id.paul, id.nina, id.orphan])
    expect([...res.keys()].sort()).toEqual([id.helene, id.zoe, id.paul].sort())
    expect(JSON.stringify([...res.values()])).not.toContain('example.org')
  })

  it('un nom gardé en forme d’e-mail n’est jamais rendu', async () => {
    await fx(
      `UPDATE identity.platform_accounts SET metadata = jsonb_set(metadata, '{linkedin}', jsonb_build_object('name', $2::text))
       WHERE identity_id = $1::uuid AND platform = 'linkedin'`, [id.nina, email(nina)])
    expect((await read([id.nina])).has(id.nina)).toBe(false)
  })

  it('un compte LinkedIn délié : plus rien (la ligne part avec le nom)', async () => {
    await fx(`DELETE FROM "next-auth".social_accounts WHERE user_id = $1::uuid AND provider = 'linkedin'`, [paul])
    expect((await read([id.paul])).has(id.paul)).toBe(false)
  })

  it('droits : l’app exécute la fonction, ne lit pas linkedin_unique_nodes', async () => {
    const rights = await fx<{ fn: boolean; tbl: boolean }>(
      `SELECT has_function_privilege('nexus_app_runtime', 'network.member_linkedin(uuid[])', 'EXECUTE') AS fn,
              has_table_privilege('nexus_app_runtime', 'network.linkedin_unique_nodes', 'SELECT') AS tbl`)
    expect(rights.rows[0]).toEqual({ fn: true, tbl: false })
  })
})
