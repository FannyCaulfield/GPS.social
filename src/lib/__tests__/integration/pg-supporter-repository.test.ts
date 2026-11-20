import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { pgSupporterRepository } from '@/lib/repositories/network/pg-supporter-repository'

/**
 * Le badge « Soutien » (133), sur une vraie base : network.person_supporter (la carte de profil, par sa
 * clé `i:` / `x:`) et network.user_supporter (l'aperçu des Réglages), par le rôle de l'application.
 *
 * Jeu de données (rôle de fixture, comme les autres tests sur vraie base ; il doit pouvoir écrire dans
 * network.supporters, que 133 ferme à PUBLIC) :
 * - Dora : compte Bluesky lié, son identité a aussi un compte X (id positif hors des plages de X) ;
 *   dans la liste ;
 * - Noé  : compte Bluesky lié, hors de la liste.
 * Le trigger de social_accounts crée l'identité de chacun. Tout est supprimé en fin de fichier.
 * Sauté sans le rôle de fixture.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

let fixture: Client
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const [dora, noe] = [randomUUID(), randomUUID()]
const people = [dora, noe]
const tag = randomUUID().slice(0, 8)
const X_ID = String(BigInt('4100000000000000') + BigInt(randomInt(1, 1_000_000_000)))
const D = (name: string) => `did:plc:sp-${tag}-${name}`
let doraIdentity = ''
let noeIdentity = ''

async function identityOf(did: string): Promise<string> {
  const res = await fx<{ identity_id: string }>(`SELECT identity_id FROM identity.platform_accounts WHERE platform = 'bluesky' AND platform_account_id = $1`, [did])
  expect(res.rows, `le trigger de social_accounts n'a pas créé le compte ${did}`).toHaveLength(1)
  return res.rows[0].identity_id
}

describe.skipIf(!canRun)('pgSupporterRepository (vraie base, 133)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id) SELECT unnest($1::uuid[])`, [people])
    await fx(
      `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance) VALUES
         ($1::uuid, 'bluesky', $3, 'dora.bsky.social', ''),
         ($2::uuid, 'bluesky', $4, 'noe.bsky.social', '')`,
      [dora, noe, D('dora'), D('noe')]
    )
    doraIdentity = await identityOf(D('dora'))
    noeIdentity = await identityOf(D('noe'))
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
       VALUES ($1::uuid, 'twitter', $2, $3, '')`,
      [doraIdentity, X_ID, `sp_${tag}`]
    )
    await fx(`INSERT INTO network.supporters (user_id) VALUES ($1::uuid)`, [dora])
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM network.supporters WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.platform_accounts WHERE platform = 'twitter' AND platform_account_id = $1 AND platform_username = $2`, [X_ID, `sp_${tag}`]],
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('la carte d’un membre de la liste, par son identité et par son compte X', async () => {
    expect(await pgSupporterRepository.personSupporter(`i:${doraIdentity}`)).toBe(true)
    expect(await pgSupporterRepository.personSupporter(`x:${X_ID}`)).toBe(true)
  })

  it('faux hors de la liste, pour une clé inconnue ou d’un autre réseau', async () => {
    expect(await pgSupporterRepository.personSupporter(`i:${noeIdentity}`)).toBe(false)
    expect(await pgSupporterRepository.personSupporter(`i:${randomUUID()}`)).toBe(false)
    expect(await pgSupporterRepository.personSupporter('x:1')).toBe(false)
    expect(await pgSupporterRepository.personSupporter(`b:${D('dora')}`)).toBe(false)
  })

  it('l’aperçu des Réglages : le membre lui-même', async () => {
    expect(await pgSupporterRepository.userSupporter(dora)).toBe(true)
    expect(await pgSupporterRepository.userSupporter(noe)).toBe(false)
  })

  it('un compte supprimé quitte la liste (ON DELETE CASCADE)', async () => {
    const gone = randomUUID()
    await fx(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [gone])
    await fx(`INSERT INTO network.supporters (user_id) VALUES ($1::uuid)`, [gone])
    await fx(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [gone])
    expect((await fx(`SELECT 1 FROM network.supporters WHERE user_id = $1::uuid`, [gone])).rowCount).toBe(0)
  })
})
