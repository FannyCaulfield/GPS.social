import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'
import { pgViewerCommunityRepository } from '@/lib/repositories/graph/pg-viewer-community-repository'

/**
 * Ma communauté dans le graphe (F6), sur une vraie base, derrière GET /api/contents/community et
 * le mode Communauté de GET /api/contents/feed. La requête lit la version en cours du graphe
 * (`graph.graph_current`, 071) : le jeu de données est écrit dans la table de cette version
 * (graph_nodes_03_11_25). La liste des communautés : le catalogue (076, `graph.communities`).
 *
 * Jeu de données, ids X T1…T6 POSITIFS (la requête écarte tout identifiant qui n'est pas une suite
 * de chiffres, donc un id négatif), pris dans des plages que X n'a jamais attribuées : 16 chiffres
 * pour T1…T5, 19 chiffres au-delà de 8,9 × 10^18 pour T6. T1 → communauté 3, T2 → 5, T3 → 7,
 * T5 → 1, T6 → 9 ; T4 hors graphe :
 * - Xavier : compte X T1 lié                                   → 3 (chemin 1)
 * - Bianca : compte Bluesky lié, son identité a le compte X T2  → 5 (chemin 2)
 * - Marius : compte Mastodon lié, son identité a le compte X T3 → 7 (chemin 3)
 * - Nora   : compte Bluesky lié, aucun compte X                → null
 * - Hugo   : compte X T4 lié, hors graphe                       → null
 * - Pia    : compte X T5 lié ET compte Bluesky                  → 1
 * - Zoé    : compte X T6 lié, identifiant à 19 chiffres         → 9
 *
 * Deux rôles, comme les autres tests sur vraie base : la lecture passe par le repository (rôle de
 * l'application), le jeu de données par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Le
 * trigger de social_accounts crée l'identité de chaque personne et son compte dans le
 * dictionnaire ; le test y ajoute le compte X. Tout est supprimé en fin de fichier. Sauté sans le
 * rôle de fixture.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const [xavier, bianca, marius, nora, hugo, pia, zoe] = Array.from({ length: 7 }, () => randomUUID())
const people = [xavier, bianca, marius, nora, hugo, pia, zoe]
const tag = randomUUID().slice(0, 8)

const base = BigInt('4000000000000000') + BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000)
const base19 = BigInt('8900000000000000000') + BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000)
const T = (n: number) => String((n === 6 ? base19 : base) + BigInt(n))
/** Marque les lignes du graphe écrites ici : le nettoyage ne supprime qu'elles. */
const GRAPH_LABEL = `vc-${tag}`
const D = (name: string) => `did:plc:vc-${tag}-${name}`
const MASTO_ID = `vc-${tag}-marius`

/** Ajoute un compte X à l'identité que le trigger a créée pour ce compte lié. */
async function addTwitterToIdentityOf(platform: 'bluesky' | 'mastodon', accountId: string, twitterId: string) {
  const res = await fx<{ identity_id: string }>(
    `SELECT identity_id FROM identity.platform_accounts WHERE platform = $1 AND platform_account_id = $2`,
    [platform, accountId]
  )
  expect(res.rows, `le trigger de social_accounts n'a pas créé le compte ${platform} dans le dictionnaire`).toHaveLength(1)
  await fx(
    `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance)
     VALUES ($1::uuid, 'twitter', $2, $3, '')`,
    [res.rows[0].identity_id, twitterId, `vc_${tag}_${twitterId.slice(-1)}`]
  )
}

describe.skipIf(!canRun)('pgViewerCommunityRepository (vraie base)', () => {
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
      `INSERT INTO graph.graph_nodes_03_11_25 (id, label, community) VALUES
         ($1::bigint, $6, 3), ($2::bigint, $6, 5), ($3::bigint, $6, 7), ($4::bigint, $6, 1), ($5::bigint, $6, 9)`,
      [T(1), T(2), T(3), T(5), T(6), GRAPH_LABEL]
    )
    await fx(
      `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance) VALUES
         ($1::uuid, 'twitter',  $7,  'xavier', ''),
         ($2::uuid, 'bluesky',  $8,  'bianca.bsky.social', ''),
         ($3::uuid, 'mastodon', $9,  'marius', 'https://piaille.fr'),
         ($4::uuid, 'bluesky',  $10, 'nora.bsky.social', ''),
         ($5::uuid, 'twitter',  $11, 'hugo', ''),
         ($6::uuid, 'twitter',  $12, 'pia', ''),
         ($6::uuid, 'bluesky',  $13, 'pia.bsky.social', ''),
         ($14::uuid, 'twitter', $15, 'zoe', '')`,
      [xavier, bianca, marius, nora, hugo, pia, T(1), D('bianca'), MASTO_ID, D('nora'), T(4), T(5), D('pia'), zoe, T(6)]
    )
    await addTwitterToIdentityOf('bluesky', D('bianca'), T(2))
    await addTwitterToIdentityOf('mastodon', MASTO_ID, T(3))
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      // Avant les personnes : identities.app_user_id est ON DELETE SET NULL, l'identité créée par le trigger resterait.
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      // La cascade emporte social_accounts.
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.platform_accounts WHERE platform = 'twitter' AND platform_account_id = ANY($1::text[]) AND platform_username LIKE $2`, [[2, 3].map(T), `vc_${tag}_%`]],
      [`DELETE FROM graph.graph_nodes_03_11_25 WHERE id = ANY($1::bigint[]) AND label = $2`, [[1, 2, 3, 5, 6].map(T), GRAPH_LABEL]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('chemin 1 : le compte X lié', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(xavier)).toBe(3)
  })

  it('chemin 2 : le compte X de l’identité du compte Bluesky lié', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(bianca)).toBe(5)
  })

  it('chemin 3 : le compte X de l’identité du compte Mastodon lié (identifiant et instance)', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(marius)).toBe(7)
  })

  it('null sans pont vers le graphe : aucun compte X, ou un compte X hors graphe', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(nora)).toBeNull()
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(hugo)).toBeNull()
  })

  it('compte X et compte Bluesky liés : une seule réponse', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(pia)).toBe(1)
  })

  it('identifiant X à 19 chiffres (compte créé depuis mi-2018)', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(zoe)).toBe(9)
  })

  it('personne inconnue : null', async () => {
    expect(await pgViewerCommunityRepository.resolveViewerCommunity(randomUUID())).toBeNull()
  })

  it('le catalogue des communautés (076), lu par le rôle de l’application : des entiers triés, sans doublon, nommés en fr et en', async () => {
    const catalog = await pgGraphMapRepository.communityCatalog()
    expect(catalog).not.toBeNull()
    const ids = catalog!.communities.map((c) => c.id)
    expect(ids).toEqual(expect.arrayContaining([1, 3, 5, 7, 9]))
    expect(ids.every(Number.isInteger)).toBe(true)
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b))
    expect(catalog!.communities.every((c) => c.name.fr.trim() !== '' && c.name.en.trim() !== '')).toBe(true)
  })
})
