import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgSearchRepository } from '@/lib/repositories/network/pg-search-repository'
import { orderByKeys, withoutKeys } from '@/lib/v3/search'

/**
 * Migration 066 sur une vraie base (Recherche v3, S4) : network.search_ranking (« Pertinent pour
 * vous », « Populaire »), network.search_accounts à six paramètres (les lignes d'un classement,
 * droits relus à chaque appel) et network.search_following_known.
 *
 * Jeu de données — lectrice : Alice (Bluesky lié), qui suit Bob, Carl et Paula (arêtes Bluesky :
 * son ensemble de 062 se calcule tout seul). Bob et Carl sont des membres dont on connaît les
 * suivis (lignes écrites dans la table de 062) :
 *   Bob  suit Dora, Eve, Paula, Alice
 *   Carl suit Dora, Zed, Paula
 *   Dora   visible sur le graphe, Bluesky                      → « Pertinent », chiffre 2
 *   Eve    consentement feed effectif (sheet), Bluesky         → « Pertinent », chiffre 1
 *   Zed    aucun consentement                                  → jamais
 *   Paula  visible sur le graphe, déjà suivie par Alice        → jamais dans « Pertinent » ;
 *          dans « Populaire » seulement avec une saisie
 *   Pub    personne morale SANS identité (consent.public_accounts, X seul)
 * La tête réelle de « Populaire » est celle de la base (les 100 premiers) : ce jeu de données n'y
 * entre pas. On vérifie sa forme, et la construction des lignes à partir de clés données — c'est
 * ce que fait la route avec un classement lu en cache.
 *
 * Deux rôles, comme pg-search-accounts.test.ts. Sauté sans le rôle de fixture ou sans 066.
 * Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    // 069 : le repository lit handle_avatar_url.
    `SELECT to_regprocedure('network.search_ranking(uuid,text)') IS NOT NULL
            AND to_regprocedure('network.search_handle_avatar(uuid,text,text)') IS NOT NULL
            AND to_regprocedure('network.last_post_owner(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const [alice, bob, carl, dora, eve, zed, paula] = Array.from({ length: 7 }, () => randomUUID())
const people = [alice, bob, carl, dora, eve, zed, paula]
const tag = randomUUID().slice(0, 8)
const did = (name: string) => `did:plc:sr-${tag}-${name}`
// Id Twitter négatif : aucun id réel (snowflake) ne l'est.
const X_PUB = String(-(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000)) - BigInt(1))

const ranking = async (user: string, list: string) =>
  (await queryNetwork<{ key: string; score: number }>(
    `SELECT key, score FROM network.search_ranking($1::uuid, $2)`, [user, list]
  )).rows

const identityOf = async (userId: string) =>
  (await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [userId])).rows[0]?.id as string

describe.skipIf(!canRun)('recherche : Pertinent pour vous et Populaire (066)', () => {
  const id = {} as Record<'alice' | 'bob' | 'carl' | 'dora' | 'eve' | 'zed' | 'paula', string>
  const key = (name: keyof typeof id) => `i:${id[name]}`
  const keysOf = async (user: string, list: 'relevant' | 'popular', keys: string[], query: string | null = null, limit = 20) =>
    (await pgSearchRepository.searchAccounts(user, list, query, limit, keys, null)).rows.map(r => r.person_key)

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

    // Comptes liés : le trigger de social_accounts crée l'identité et le compte du dictionnaire.
    const names = { alice, bob, carl, dora, eve, zed, paula }
    for (const [name, user] of Object.entries(names)) {
      await fx(
        `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance)
         VALUES ($1::uuid, 'bluesky', $2, $3, '')`,
        [user, did(name), `${name}-${tag}.bsky.social`]
      )
      id[name as keyof typeof id] = await identityOf(user)
    }
    await fx(
      `INSERT INTO consent.public_accounts (twitter_id, twitter_username, name) VALUES ($1::bigint, $2, $3)`,
      [X_PUB, `Pub${tag}`, `Publique ${tag}`]
    )

    // Visibles sur le graphe : Dora, Paula. Consentement feed effectif : Eve. Zed : rien.
    await fx(
      `INSERT INTO consent.consent_names (user_id, consent_value, is_active) VALUES
         ($1::uuid, 'all_consent', true), ($2::uuid, 'all_consent', true)`,
      [dora, paula]
    )
    await fx(
      `INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin)
       VALUES ($1::uuid, 'feed', true, true, 'sheet')`,
      [eve]
    )

    // Alice suit Bob, Carl et Paula par ses arêtes Bluesky (le nœud avant l'arête : clé étrangère).
    for (const name of ['bob', 'carl', 'paula']) {
      await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle) VALUES ($1, $2)`, [did(name), `${name}-${tag}.bsky.social`])
      await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [alice, did(name)])
    }
    // Les suivis de Bob et de Carl, écrits tels quels dans la table de 062.
    await fx(
      `INSERT INTO network.user_following_identities (user_id, identity_id) VALUES
         ($1::uuid, $3::uuid), ($1::uuid, $4::uuid), ($1::uuid, $6::uuid), ($1::uuid, $7::uuid),
         ($2::uuid, $3::uuid), ($2::uuid, $5::uuid), ($2::uuid, $6::uuid)`,
      [bob, carl, id.dora, id.eve, id.zed, id.paula, id.alice]
    )
  })

  afterAll(async () => {
    const dids = ['bob', 'carl', 'paula'].map(did)
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.consent_names WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.users_with_name_consent WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.public_accounts WHERE twitter_id = $1::bigint`, [X_PUB]],
      [`DELETE FROM network.identity_follows WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followings_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [dids]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('Pertinent : suivis par les comptes que je suis, pas par moi, montrables ; par nombre de comptes que je suis qui les suivent', async () => {
    // Dora : suivie par Bob et Carl. Eve : par Bob. Zed : pas montrable. Paula : déjà suivie. Alice : moi.
    expect(await ranking(alice, 'relevant')).toEqual([
      { key: key('dora'), score: 2 },
      { key: key('eve'), score: 1 },
    ])
    expect(await pgSearchRepository.searchRanking(alice, 'relevant')).toEqual([key('dora'), key('eve')])
  })

  it('Pertinent : les lignes du classement, dans son ordre ; mes suivis sont connus', async () => {
    const keys = await pgSearchRepository.searchRanking(alice, 'relevant')
    const { rows, followingKnown } = await pgSearchRepository.searchAccounts(alice, 'relevant', null, 20, keys, null)
    expect(followingKnown).toBe(true)
    expect(rows.map(r => r.person_key)).toEqual([key('dora'), key('eve')])
    expect(rows[0]).toMatchObject({ identity_id: id.dora, level: 'graph', handle: `dora-${tag}.bsky.social`, relation: null })
    expect(rows[1]).toMatchObject({ identity_id: id.eve, level: 'feed', community: null })
    // Avec une saisie : la même liste, filtrée.
    expect(await keysOf(alice, 'relevant', keys, `EVE-${tag}`)).toEqual([key('eve')])
  })

  it('sans suivi connu : classement vide, aucune ligne, `followingKnown` false', async () => {
    expect(await ranking(dora, 'relevant')).toEqual([])
    const { rows, followingKnown } = await pgSearchRepository.searchAccounts(dora, 'relevant', null, 20, [], null)
    expect(rows).toEqual([])
    expect(followingKnown).toBe(false)
  })

  it('un classement ne donne aucun droit : non montrable, clé inconnue ou mal formée ne rendent rien', async () => {
    const keys = [key('zed'), `i:${randomUUID()}`, 'i:pas-un-uuid', 'n’importe quoi', key('dora')]
    expect(await keysOf(alice, 'relevant', keys)).toEqual([key('dora')])
    expect(await keysOf(alice, 'popular', keys)).toEqual([key('dora')])
    // Jamais moi, même si ma clé est dans le classement.
    expect(await keysOf(alice, 'popular', [key('alice'), key('eve')])).toEqual([key('eve')])
  })

  it('Populaire : sans ceux que je suis déjà à champ vide, avec eux dès qu’il y a une saisie ; Pertinent : jamais', async () => {
    const keys = [key('paula'), key('dora')]
    expect(await keysOf(alice, 'popular', keys)).toEqual([key('dora')])
    expect(await keysOf(alice, 'popular', keys, tag)).toEqual([key('paula'), key('dora')])
    expect(await keysOf(alice, 'relevant', keys, tag)).toEqual([key('dora')])
  })

  it('Populaire : les personnes morales sans identité, mêlées aux suivables par l’ordre des clés ; rien à suivre', async () => {
    const keys = [key('eve'), `x:${X_PUB}`, key('dora')]
    const { rows } = await pgSearchRepository.searchAccounts(alice, 'popular', null, 20, keys, null)
    // La base rend les suivables, puis les comptes X seuls : la route remet l'ordre des clés.
    expect(rows.map(r => r.person_key)).toEqual([key('eve'), key('dora'), `x:${X_PUB}`])
    expect(orderByKeys(rows, keys, 20).map(r => r.person_key)).toEqual(keys)
    expect(rows[2]).toMatchObject({
      identity_id: null, level: 'legal', handle: `Pub${tag}`, handle_network: 'twitter', common_relations: null,
      follow: { identityId: null, nodeId: X_PUB, targets: [] },
    })
    // Jusqu'à `limit` de chaque sorte : la coupe se fait après le mélange.
    const one = (await pgSearchRepository.searchAccounts(alice, 'popular', null, 1, keys, null)).rows
    expect(one.map(r => r.person_key)).toEqual([key('eve'), `x:${X_PUB}`])
    expect(orderByKeys(one, keys, 1).map(r => r.person_key)).toEqual([key('eve')])
    // Avec une saisie : son nom ou son pseudo X. Jamais dans « Pertinent ».
    expect(await keysOf(alice, 'popular', keys, `pub${tag}`)).toEqual([`x:${X_PUB}`])
    expect(await keysOf(alice, 'relevant', keys)).toEqual([key('eve'), key('dora')])
  })

  it('la tête de Populaire : 100 clés au plus ; 070 : les suivables d’abord, puis les personnes morales sans identité, chacun par chiffre décroissant ; la même pour tout le monde', async () => {
    const head = await ranking(alice, 'popular')
    expect(head.length).toBeLessThanOrEqual(100)
    for (const entry of head) {
      expect(entry.key).toMatch(/^(i:[0-9a-f-]{36}|x:-?\d+)$/)
      expect(entry.score).toBeGreaterThanOrEqual(1)
    }
    const kinds = head.map(e => e.key[0]).join('')
    expect(kinds).toMatch(/^i*x*$/)
    for (const kind of ['i', 'x']) {
      const scores = head.filter(e => e.key[0] === kind).map(e => e.score)
      expect(scores).toEqual([...scores].sort((a, b) => b - a))
    }
    expect(new Set(head.map(e => e.key)).size).toBe(head.length)
    expect((await ranking(dora, 'popular')).map(e => e.key)).toEqual(head.map(e => e.key))
  })

  it('les deux listes sont disjointes : la tête sort de Pertinent', async () => {
    const relevant = await pgSearchRepository.searchRanking(alice, 'relevant')
    // Comme si Dora était dans la tête de « Populaire ».
    const kept = withoutKeys(relevant, [key('dora'), `x:${X_PUB}`])
    expect(kept).toEqual([key('eve')])
    expect(await keysOf(alice, 'relevant', kept)).toEqual([key('eve')])
  })

  it('je viens de suivre quelqu’un via GPS.social : il sort du classement et des lignes à la requête suivante', async () => {
    const before = [key('dora'), key('eve')]
    await fx(
      `INSERT INTO network.identity_follows (user_id, identity_id, network, status, followed_at)
       VALUES ($1::uuid, $2::uuid, 'bluesky', 'followed', now())`,
      [alice, id.eve]
    )
    // Avec le classement d'avant (celui du cache) : Eve n'est plus rendue.
    expect(await keysOf(alice, 'relevant', before)).toEqual([key('dora')])
    expect(await keysOf(alice, 'popular', before)).toEqual([key('dora')])
    expect((await ranking(alice, 'relevant')).map(e => e.key)).toEqual([key('dora')])
    await fx(`DELETE FROM network.identity_follows WHERE user_id = $1::uuid`, [alice])
  })

  it('le consentement se lit à chaque requête : avec le classement d’avant, un retrait fait disparaître la personne', async () => {
    const before = [key('dora'), key('eve')]
    expect(await keysOf(alice, 'relevant', before)).toEqual(before)
    await fx(`UPDATE consent.consent_names SET is_active = false WHERE user_id = $1::uuid`, [dora])
    expect(await keysOf(alice, 'relevant', before)).toEqual([key('eve')])
    expect(await keysOf(alice, 'popular', before)).toEqual([key('eve')])
    expect((await ranking(alice, 'relevant')).map(e => e.key)).toEqual([key('eve')])
  })

  it('entrées refusées (22023) ; le rôle de l’app n’a ni la table du compteur ni sa reconstruction', async () => {
    await expect(ranking(alice, 'all')).rejects.toMatchObject({ code: '22023' })
    await expect(ranking(alice, 'linked')).rejects.toMatchObject({ code: '22023' })
    const tooMany = Array.from({ length: 601 }, () => `i:${randomUUID()}`)
    await expect(pgSearchRepository.searchAccounts(alice, 'popular', null, 20, tooMany, null)).rejects.toMatchObject({ code: '22023' })
    await expect(queryNetwork(`SELECT 1 FROM network.public_account_followers LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    await expect(queryNetwork(`SELECT network.rebuild_public_account_followers()`)).rejects.toMatchObject({ code: '42501' })
  })
})
