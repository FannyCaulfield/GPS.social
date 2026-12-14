import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgSearchRepository } from '@/lib/repositories/network/pg-search-repository'

/**
 * Migrations 067 et 189 sur une vraie base (fiche d'une communauté, S7 ; liste commune, 14/12) : network.community_top_accounts,
 * les « comptes influents » — les comptes montrables d'une communauté les plus suivis par les
 * membres, ceux que je suis compris, droits relus à chaque appel.
 *
 * Deux communautés qui n'existent pas dans le graphe (identifiants tirés au-delà de 700 000) :
 * seul ce jeu de données y est, les listes sont donc exactes.
 *
 * Lectrice : Alice (Bluesky lié, visible sur le graphe, elle-même dans la communauté C), qui suit
 * Paula par une arête Bluesky. Bob, Carl et Kim sont des membres dont on écrit les suivis dans la
 * table de 062.
 *   Dora   visible sur le graphe, X dans C, suivie par Bob, Carl, Kim   → 1re, 3
 *   Paula  visible sur le graphe, X dans C, suivie par Bob (+ Alice)    → 2e, déjà suivie par moi
 *   Eve    consentement feed seul, X dans C, suivie par Bob             → jamais (communauté non montrable)
 *   Zed    aucun consentement, X dans C, suivi par Bob et Carl          → jamais
 *   Lone   visible sur le graphe, X dans C, suivie par personne         → jamais (pas « influente »)
 *   Mod    visible sur le graphe, X dans C, suivie par Bob, compte modéré → y est (070 : la modération ne touche que les posts), suivable (093)
 *   Nox    visible sur le graphe, X dans C, suivi par Bob, SANS compte Bluesky ni Mastodon → jamais
 *   Otto   visible sur le graphe, X dans C2, suivi par Bob              → dans C2, pas dans C
 *   Alice  suivie par Bob                                               → jamais (c'est moi)
 *
 * Deux rôles, comme pg-search-accounts.test.ts. Sauté sans le rôle de fixture ou sans 070.
 * Les listes exactes ci-dessous ignorent Mod (`others`), vérifiée à part.
 * Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    // 069 : le repository lit handle_avatar_url. 070 : un compte modéré ne retire plus la personne.
    `SELECT to_regprocedure('network.community_top_accounts(uuid,integer,integer)') IS NOT NULL
            AND to_regprocedure('network.search_handle_avatar(uuid,text,text)') IS NOT NULL
            AND to_regprocedure('network.last_post_owner(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true
// 189 : appliquée seulement là où elle l'est (le reste du fichier tourne sans).
const has189 = canRun && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.community_top_candidates(integer,integer)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const NAMES = ['alice', 'bob', 'carl', 'kim', 'dora', 'paula', 'eve', 'zed', 'lone', 'mod', 'nox', 'otto'] as const
type Name = (typeof NAMES)[number]
const users = Object.fromEntries(NAMES.map((name) => [name, randomUUID()])) as Record<Name, string>
const people = Object.values(users)
const tag = randomUUID().slice(0, 8)
const did = (name: string) => `did:plc:ct-${tag}-${name}`
// Ids Twitter négatifs : aucun id réel (snowflake) ne l'est.
const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const X = Object.fromEntries(NAMES.map((name, index) => [name, String(base - BigInt(index + 1))])) as Record<Name, string>
const C = 700_000 + randomInt(1, 100_000) * 2
const C2 = C + 1

type TopRow = { person_key: string; identity_id: string; community: number; relation: string | null; handle: string; handle_network: string; level: string; followers: number }
const top = async (user: string, community: number | null, limit: number | null) =>
  (await queryNetwork<TopRow>(
    `SELECT person_key, identity_id, community, relation, handle, handle_network, level, followers
     FROM network.community_top_accounts($1::uuid, $2::integer, $3::integer)`, [user, community, limit]
  )).rows

const identityOf = async (userId: string) =>
  (await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [userId])).rows[0]?.id as string

describe.skipIf(!canRun)('fiche de communauté : les comptes influents (067)', () => {
  const id = {} as Record<Name, string>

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
    await fx(`INSERT INTO network.sources (id) SELECT unnest($1::uuid[])`, [people])

    // Comptes liés : le trigger de social_accounts crée l'identité et les comptes du dictionnaire.
    // Tous ont un compte X ; tous sauf Nox un compte Bluesky.
    for (const name of NAMES) {
      await fx(
        `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance)
         VALUES ($1::uuid, 'twitter', $2, $3, '')`,
        [users[name], X[name], `${name}${tag}`]
      )
      if (name !== 'nox') {
        await fx(
          `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance)
           VALUES ($1::uuid, 'bluesky', $2, $3, '')`,
          [users[name], did(name), `${name}-${tag}.bsky.social`]
        )
      }
      id[name] = await identityOf(users[name])
    }

    // Le graphe : tout le monde dans C, Otto dans C2.
    for (const name of NAMES) {
      await fx(`INSERT INTO graph.graph_nodes_03_11_25 (id, label, community) VALUES ($1::bigint, $2, $3)`, [X[name], name, name === 'otto' ? C2 : C])
    }

    // Visibles sur le graphe : Alice, Dora, Paula, Lone, Mod, Nox, Otto. Feed seul : Eve. Zed : rien.
    for (const name of ['alice', 'dora', 'paula', 'lone', 'mod', 'nox', 'otto'] as const) {
      await fx(`INSERT INTO consent.consent_names (user_id, consent_value, is_active) VALUES ($1::uuid, 'all_consent', true)`, [users[name]])
    }
    await fx(
      `INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin)
       VALUES ($1::uuid, 'feed', true, true, 'sheet')`,
      [users.eve]
    )
    await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = now() WHERE platform = 'bluesky' AND platform_account_id = $1`, [did('mod')])

    // Alice suit Paula par une arête Bluesky (le nœud avant l'arête : clé étrangère).
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, $2)`, [did('paula'), `paula-${tag}.bsky.social`])
    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [users.alice, did('paula')])

    // Les suivis de Bob, Carl et Kim, écrits tels quels dans la table de 062.
    const follows: Array<[Name, Name[]]> = [
      ['bob', ['dora', 'paula', 'eve', 'zed', 'mod', 'nox', 'otto', 'alice']],
      ['carl', ['dora', 'zed']],
      ['kim', ['dora']],
    ]
    for (const [who, whom] of follows) {
      await fx(
        `INSERT INTO network.user_following_identities (user_id, identity_id) SELECT $1::uuid, unnest($2::uuid[])`,
        [users[who], whom.map((name) => id[name])]
      )
    }
  })

  afterAll(async () => {
    const xIds = Object.values(X)
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.consent_names WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.users_with_name_consent WHERE user_id = ANY($1::uuid[]) OR twitter_id = ANY($2::bigint[])`, [people, xIds]],
      [`DELETE FROM network.identity_follows WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followings_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = $1`, [did('paula')]],
      [`DELETE FROM graph.graph_nodes_03_11_25 WHERE id = ANY($1::bigint[])`, [xIds]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  // Sans Mod (070 : présente, à égalité de suiveurs avec Paula selon le jeu ; vérifiée à part).
  const others = (ids: Array<string | null>) => ids.filter(i => i !== id.mod)

  it('les comptes montrables de la communauté, par membres qui les suivent ; un compte que je suis y est', async () => {
    const rows = (await top(users.alice, C, 20)).filter(r => r.identity_id !== id.mod)
    expect(rows.map(r => r.identity_id)).toEqual([id.dora, id.paula])
    expect(rows[0]).toMatchObject({
      person_key: `i:${id.dora}`, community: C, relation: null, level: 'graph',
      handle: `dora-${tag}.bsky.social`, handle_network: 'bluesky', followers: 3,
    })
    // Paula : déjà suivie par Alice — elle reste dans la liste, avec sa relation.
    expect(rows[1]).toMatchObject({ community: C, relation: 'following', level: 'graph' })
    expect(rows[1].followers).toBeGreaterThanOrEqual(1)
    expect(rows[1].followers).toBeLessThan(3)
  })

  it('jamais : feed seul, sans consentement, sans suiveur, sans compte Bluesky ni Mastodon, moi', async () => {
    const ids = (await top(users.alice, C, 20)).map(r => r.identity_id)
    for (const name of ['eve', 'zed', 'lone', 'nox', 'alice', 'otto'] as const) {
      expect(ids).not.toContain(id[name])
    }
  })

  it('070 — une personne dont le compte est modéré y est, sous ce compte (la modération ne touche que les posts)', async () => {
    const mod = (await top(users.alice, C, 20)).find(r => r.identity_id === id.mod)
    expect(mod).toMatchObject({ community: C, handle_network: 'bluesky', followers: 1 })
    // 093 : avec sa cible, le bouton « Suivre » de la fiche.
    const row = (await pgSearchRepository.communityTopAccounts(users.alice, C, 20)).find(r => r.identity_id === id.mod)
    expect(row!.follow).toMatchObject({ identityId: id.mod, targets: [expect.objectContaining({ network: 'bluesky', status: 'available' })] })
  })

  it('la limite coupe en gardant l’ordre', async () => {
    expect((await top(users.alice, C, 1)).map(r => r.identity_id)).toEqual([id.dora])
  })

  it('une autre communauté a ses propres comptes ; une communauté sans personne : aucune ligne', async () => {
    const rows = await top(users.alice, C2, 20)
    expect(rows.map(r => r.identity_id)).toEqual([id.otto])
    expect(rows[0]).toMatchObject({ community: C2, followers: 1 })
    expect(await top(users.alice, C2 + 1, 20)).toEqual([])
  })

  it('lue par une autre personne : elle n’y est pas, celle qui lisait y revient', async () => {
    // Dora lit sa propre communauté : elle en sort ; Alice (suivie par Bob) y entre.
    const ids = (await top(users.dora, C, 20)).map(r => r.identity_id)
    expect(ids).not.toContain(id.dora)
    expect(ids).toContain(id.alice)
    expect(ids).toContain(id.paula)
  })

  it('le droit se relit à chaque appel : un consentement retiré fait disparaître la personne', async () => {
    await fx(`UPDATE consent.consent_names SET is_active = false WHERE user_id = $1::uuid`, [users.dora])
    try {
      expect(others((await top(users.alice, C, 20)).map(r => r.identity_id))).toEqual([id.paula])
    } finally {
      await fx(`UPDATE consent.consent_names SET is_active = true WHERE user_id = $1::uuid`, [users.dora])
    }
    expect(others((await top(users.alice, C, 20)).map(r => r.identity_id))).toEqual([id.dora, id.paula])
  })

  it('le chemin du repository : des lignes de la recherche, plus `followers`', async () => {
    const rows = await pgSearchRepository.communityTopAccounts(users.alice, C, 3)
    expect(others(rows.map(r => r.identity_id))).toEqual([id.dora, id.paula])
    expect(rows[0]).toMatchObject({ person_key: `i:${id.dora}`, community: C, level: 'graph', followers: 3 })
    expect(typeof rows[0].followers).toBe('number')
    expect(rows[0].follow).toMatchObject({ identityId: id.dora })
    expect(rows[0].accounts.map(a => a.network).sort()).toEqual(['bluesky', 'twitter'])
    // 069 : l'avatar du compte affiché (aucune photo dans ce jeu de données) ; la route n'en sert pas d'autre.
    expect(rows[0]).toHaveProperty('handle_avatar_url', null)
  })

  it('22023 : sans personne, sans communauté, communauté négative, limite hors 1..20', async () => {
    await expect(top(null as any, C, 3)).rejects.toMatchObject({ code: '22023' })
    await expect(top(users.alice, null, 3)).rejects.toMatchObject({ code: '22023' })
    await expect(top(users.alice, -1, 3)).rejects.toMatchObject({ code: '22023' })
    await expect(top(users.alice, C, 0)).rejects.toMatchObject({ code: '22023' })
    await expect(top(users.alice, C, 21)).rejects.toMatchObject({ code: '22023' })
  })
  // 189 (14/12) : la liste commune (une heure dans Redis) + ce qui est à la lectrice, relu à chaque appel.
  describe.skipIf(!has189)('189 : la liste commune et la part propre à la lectrice', () => {
    const among = async (user: string, communities: number[], limit = 8) => {
      const candidates = (await Promise.all(communities.map(async (community) =>
        (await pgSearchRepository.communityTopCandidates(community, 16)).map((c) => ({ ...c, community })),
      ))).flat()
      return pgSearchRepository.communityTopAccountsAmong(user, candidates, limit)
    }

    it('la liste commune : sans lectrice, donc avec Alice ; par membres qui la suivent', async () => {
      const ids = (await pgSearchRepository.communityTopCandidates(C, 16)).map(c => c.identityId)
      expect(ids[0]).toBe(id.dora)
      expect(ids).toContain(id.alice)
      for (const name of ['eve', 'zed', 'lone', 'nox', 'otto'] as const) expect(ids).not.toContain(id[name])
    })

    it('les mêmes lignes que community_top_accounts, pour chaque lectrice', async () => {
      for (const user of [users.alice, users.dora]) {
        const before = await pgSearchRepository.communityTopAccounts(user, C, 8)
        const after = await among(user, [C])
        expect(after).toEqual(before)
      }
    })

    it('plusieurs communautés en un appel : chacune ses lignes, la limite par communauté', async () => {
      const rows = await among(users.alice, [C, C2], 1)
      expect(rows.map(r => [r.community, r.identity_id])).toEqual([[C, id.dora], [C2, id.otto]])
    })

    it('le droit se relit à chaque appel : un retrait après le calcul de la liste commune se voit tout de suite', async () => {
      const candidates = (await pgSearchRepository.communityTopCandidates(C, 16)).map((c) => ({ ...c, community: C }))
      await fx(`UPDATE consent.consent_names SET is_active = false WHERE user_id = $1::uuid`, [users.dora])
      try {
        const ids = (await pgSearchRepository.communityTopAccountsAmong(users.alice, candidates, 8)).map(r => r.identity_id)
        expect(ids).not.toContain(id.dora)
        expect(ids).toContain(id.paula)
      } finally {
        await fx(`UPDATE consent.consent_names SET is_active = true WHERE user_id = $1::uuid`, [users.dora])
      }
    })

    it('22023 : listes de longueurs différentes, limite hors 1..20 ; aucune ligne sans candidat', async () => {
      await expect(queryNetwork(
        `SELECT * FROM network.community_top_accounts_among($1::uuid, ARRAY[1, 2], ARRAY[$2::uuid], ARRAY[1], 8)`,
        [users.alice, id.dora],
      )).rejects.toMatchObject({ code: '22023' })
      await expect(queryNetwork(
        `SELECT * FROM network.community_top_accounts_among($1::uuid, ARRAY[1], ARRAY[$2::uuid], ARRAY[1], 21)`,
        [users.alice, id.dora],
      )).rejects.toMatchObject({ code: '22023' })
      expect((await queryNetwork(
        `SELECT * FROM network.community_top_accounts_among($1::uuid, '{}'::integer[], '{}'::uuid[], '{}'::integer[], 8)`,
        [users.alice],
      )).rows).toEqual([])
    })
  })
})
