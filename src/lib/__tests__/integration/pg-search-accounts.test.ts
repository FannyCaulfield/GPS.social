import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash, randomInt, randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryJobs, queryNetwork } from '@/lib/database'
import { pgFollowJobsRepository } from '@/lib/repositories/jobs/pg-follow-jobs-repository'
import { pgFeedAuthorRepository } from '@/lib/repositories/network/pg-feed-author-repository'
import { pgSearchRepository } from '@/lib/repositories/network/pg-search-repository'
import { toSearchAccount, toSearchProfile } from '@/lib/v3/search'

/**
 * Migrations 064, 068, 069 et 070 sur une vraie base (Recherche v3, S2, S6, S8 — saute sans 070) : network.showable_identities (qui est
 * montrable, à quel niveau), network.search_accounts (« Tous » et « Lié »), et 059 alignée
 * (valeur effective du consentement feed, communauté de la carte ouverte depuis un post, garde du
 * suivi élargie à toute personne montrable).
 *
 * Jeu de données — lectrice : Alice (Bluesky lié). Les autres, tous avec un pseudo qui contient
 * `tag` (la saisie des tests : la base contient d'autres montrables) :
 *   Gina   visible sur le graphe, X + Bluesky, nœud du graphe (communauté 3)          → `graph`
 *   Fred   consentement feed effectif (sheet), X + Bluesky + Mastodon, nœud (4)       → `feed`
 *   Omar   consentement feed à true par les Réglages, sheet jamais vue                → pas montrable
 *   Nina   aucun consentement, X + Bluesky, nœud (6), suit Alice                      → « Lié » seulement
 *   Xena   visible sur le graphe, X seul                                              → jamais (rien à suivre)
 *   Mod    visible sur le graphe, compte Bluesky modéré                               → trouvable (070), suivable (093)
 *   Paula  visible sur le graphe, Bluesky, déjà suivie par Alice                      → « Lié » ; « Tous » avec une saisie
 *   Meg    personne morale INSCRITE (consent.public_accounts), aucun consentement     → `legal`, posts non repris
 *   Lea    personne morale non inscrite (identité sans membre), X + Bluesky, nœud (7) → `legal`
 *   Pub    personne morale SANS identité (ligne de consent.public_accounts, X seul), nœud (8)
 *          → complète « Tous » après les suivables ; son nom porte `tag2`, pas `tag`
 *
 * Deux rôles, comme pg-feed-author.test.ts : les appels passent par le rôle de l'application
 * (queryNetwork, repositories) ; le jeu de données est écrit par TEST_DB_FIXTURE_USER.
 * ⚠️ Les lignes de consentement `feed` déclenchent le pg_notify de 057 (une app qui écoute envoie
 * au service feed des personnes qu'il ne connaît pas, sans effet). Aucun job n'est poussé dans
 * Redis. Tout est supprimé en fin de fichier. Sauté sans le rôle de fixture ou sans 066 (qui
 * reprend network.search_accounts ; « Pertinent pour vous » et « Populaire » :
 * pg-search-ranking.test.ts).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    // 068 : le repository appelle network.search_accounts_page ; `search` ci-dessous garde la
    // signature de 064 (cinq paramètres, dont une graine désormais ignorée), qui doit rendre la
    // même chose. 069 : il lit aussi handle_avatar_url et la liste `card`. 070 : la modération ne
    // retire plus personne ; le dernier post passe par network.last_post_owner.
    `SELECT to_regprocedure('network.search_handle_avatar(uuid,text,text)') IS NOT NULL
            AND to_regprocedure('network.last_post_owner(uuid)') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client
// 194 : « Tous » avec une saisie prend ses candidats dans une copie refaite toutes les 2 minutes ; le jeu de données
// y entre par un passage fait ici (sans lui, introuvable jusqu'au passage suivant du job). 197 : chaque mot.
let has194 = false
let has197 = false
async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const [alice, gina, fred, omar, nina, xena, mod, paula, meg] = Array.from({ length: 9 }, () => randomUUID())
const people = [alice, gina, fred, omar, nina, xena, mod, paula, meg]
const tag = randomUUID().slice(0, 8)
// Une seconde marque, pour la personne morale sans identité et le nom affiché de Paula : les cas
// qui cherchent `tag` ne les voient pas.
const tag2 = randomUUID().slice(0, 8)
const did = (name: string) => `did:plc:se-${tag}-${name}`
// Ids Twitter négatifs : aucun id réel (snowflake) ne l'est.
const base = -(BigInt(randomInt(1, 1_000_000_000)) * BigInt(1000))
const T = (n: number) => String(base - BigInt(n))
const X = { gina: T(1), fred: T(2), nina: T(3), xena: T(4), meg: T(5), lea: T(6), pub: T(7) }
const HOST = `fedi-${tag}.example`

type SearchRow = {
  person_key: string
  identity_id: string | null
  name: string | null
  community: number | null
  relation: 'follows_you' | 'following' | 'mutual' | null
  accounts: Array<{ network: string; accountId: string | null; handle: string | null }>
  follow: { identityId: string; nodeId: string | null; targets: Array<{ network: string; status: string }> }
  handle: string
  handle_network: 'bluesky' | 'mastodon' | 'twitter'
  level: 'graph' | 'feed' | 'legal' | null
  common_relations: number | null
}

async function search(user: string, list: string, query: string | null, seed = 1, limit = 50) {
  return (await queryNetwork<SearchRow>(
    `SELECT * FROM network.search_accounts($1::uuid, $2, $3, $4::bigint, $5::integer)`,
    [user, list, query, seed, limit]
  )).rows
}

const identityOf = async (userId: string) =>
  (await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [userId])).rows[0]?.id as string

const bsky = (name: string) => ({ platform: 'bluesky' as const, accountId: did(name), username: null, instance: null })

describe.skipIf(!canRun)('recherche : qui est montrable, Tous, Lié, 059 alignée (064)', () => {
  const id = {} as Record<'gina' | 'fred' | 'omar' | 'nina' | 'xena' | 'mod' | 'paula' | 'meg' | 'lea', string>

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
    const linked: Array<[string, string, string, string, string]> = [
      [alice, 'bluesky', did('alice'), `alice-${tag}.bsky.social`, ''],
      [gina, 'twitter', X.gina, `gina${tag}`, ''],
      [gina, 'bluesky', did('gina'), `gina-${tag}.bsky.social`, ''],
      [fred, 'twitter', X.fred, `fred${tag}`, ''],
      [fred, 'bluesky', did('fred'), `fred-${tag}.bsky.social`, ''],
      [fred, 'mastodon', `se-${tag}-fred`, `Fredo${tag}`, `https://${HOST}/`],
      [omar, 'bluesky', did('omar'), `omar-${tag}.bsky.social`, ''],
      [nina, 'twitter', X.nina, `nina${tag}`, ''],
      [nina, 'bluesky', did('nina'), `nina-${tag}.bsky.social`, ''],
      [xena, 'twitter', X.xena, `xena${tag}`, ''],
      [mod, 'bluesky', did('mod'), `mod-${tag}.bsky.social`, ''],
      [paula, 'bluesky', did('paula'), `paula-${tag}.bsky.social`, ''],
      [meg, 'twitter', X.meg, `meg${tag}`, ''],
      [meg, 'bluesky', did('meg'), `meg-${tag}.bsky.social`, ''],
    ]
    for (const [user, provider, accountId, username, instance] of linked) {
      await fx(
        `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance)
         VALUES ($1::uuid, $2, $3, $4, $5)`,
        [user, provider, accountId, username, instance]
      )
    }
    for (const name of ['gina', 'fred', 'omar', 'nina', 'xena', 'mod', 'paula', 'meg'] as const) {
      id[name] = await identityOf({ gina, fred, omar, nina, xena, mod, paula, meg }[name])
    }

    // Lea : une identité sans membre (personne morale non inscrite).
    id.lea = (await fx<{ id: string }>(`INSERT INTO identity.identities (app_user_id) VALUES (NULL) RETURNING id`)).rows[0].id
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance) VALUES
         ($1::uuid, 'twitter', $2, $3, ''), ($1::uuid, 'bluesky', $4, $5, '')`,
      [id.lea, X.lea, `lea${tag}`, did('lea'), `lea-${tag}.bsky.social`]
    )
    await fx(
      `INSERT INTO consent.public_accounts (twitter_id, twitter_username, name) VALUES
         ($1::bigint, $2, 'Lea'), ($3::bigint, $4, 'Meg'), ($5::bigint, $6, $7)`,
      [X.lea, `lea${tag}`, X.meg, `meg${tag}`, X.pub, `Pub${tag2}`, `Publique Çà ${tag2}`]
    )

    // Visibles sur le graphe : Gina, Xena, Mod, Paula. Un ancien choix inactif ne compte pas (Nina).
    await fx(
      `INSERT INTO consent.consent_names (user_id, consent_value, is_active) VALUES
         ($1::uuid, 'all_consent', true), ($2::uuid, 'all_consent', true), ($3::uuid, 'all_consent', true),
         ($4::uuid, 'all_consent', true), ($5::uuid, 'all_consent', false), ($5::uuid, 'no_consent', true)`,
      [gina, xena, mod, paula, nina]
    )
    // Consentement feed : Fred par la sheet (effectif) ; Omar par les Réglages (sheet jamais vue).
    await fx(
      `INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin) VALUES
         ($1::uuid, 'feed', true, true, 'sheet'), ($2::uuid, 'feed', true, true, 'settings')`,
      [fred, omar]
    )

    // Le graphe : une communauté pour Gina, Fred, Nina et Lea — rendue pour Gina seulement.
    await fx(
      `INSERT INTO graph.graph_nodes_03_11_25 (id, label, community) VALUES
         ($1::bigint, 'gina', 3), ($2::bigint, 'fred', 4), ($3::bigint, 'nina', 6), ($4::bigint, 'lea', 7),
         ($5::bigint, 'pub', 8)`,
      [X.gina, X.fred, X.nina, X.lea, X.pub]
    )

    // Noms affichés (accents et majuscules), Nina suit Alice, Alice suit Paula.
    await fx(
      `INSERT INTO network.bluesky_unique_nodes (did, handle, display_name) VALUES
         ($1, $2, $3), ($4, $5, NULL), ($6, $7, NULL)`,
      [did('fred'), `fred-${tag}.bsky.social`, `Frédéric ÇA ${tag}`,
        did('nina'), `nina-${tag}.bsky.social`, did('paula'), `paula-${tag}.bsky.social`]
    )
    await fx(`UPDATE network.bluesky_unique_nodes SET display_name = $2 WHERE did = $1`, [did('paula'), `Paula ${tag2}`]
    )
    await fx(`INSERT INTO network.bluesky_followers_edges (user_id, follower_did) VALUES ($1::uuid, $2)`, [alice, did('nina')])
    await fx(`INSERT INTO network.bluesky_followings_edges (user_id, following_did) VALUES ($1::uuid, $2)`, [alice, did('paula')])

    await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = now() WHERE platform = 'bluesky' AND platform_account_id = $1`, [did('mod')])

    has194 = (await fx<{ ok: boolean }>(`SELECT to_regprocedure('network.refresh_search_showable_cache()') IS NOT NULL AS ok`)).rows[0]?.ok === true
    has197 = (await fx<{ ok: boolean }>(
      `SELECT strpos(pg_get_functiondef('network.search_accounts_page(uuid, text, text, integer, text[], text)'::regprocedure), '197 :') > 0 AS ok`
    )).rows[0]?.ok === true
    if (has194) await fx(`SELECT network.refresh_search_showable_cache()`)
  })

  afterAll(async () => {
    const xIds = Object.values(X)
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.consent_names WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM consent.users_with_name_consent WHERE user_id = ANY($1::uuid[]) OR twitter_id = ANY($2::bigint[])`, [people, xIds]],
      [`DELETE FROM consent.public_accounts WHERE twitter_id = ANY($1::bigint[])`, [xIds]],
      [`DELETE FROM jobs.follow_jobs WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.identity_follows WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followers_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_followings_edges WHERE user_id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM identity.identities WHERE app_user_id = ANY($1::uuid[]) OR id = $2::uuid`, [people, id.lea ?? null]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [people]],
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [[did('fred'), did('nina'), did('paula')]]],
      [`DELETE FROM graph.graph_nodes_03_11_25 WHERE id = ANY($1::bigint[])`, [xIds]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fx(text, params).catch(error => failures.push(error))
    }
    // Le jeu de données sort de la copie de 194 (sinon, au passage suivant du job).
    if (has194) await fx(`SELECT network.refresh_search_showable_cache()`).catch(error => failures.push(error))
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  const byId = (rows: SearchRow[], identity: string) => rows.find(r => r.identity_id === identity)

  it('Tous : les montrables seulement, chacun à son niveau ; jamais moi, ni X seul ; 070 : la personne modérée y est', async () => {
    const rows = await search(alice, 'all', tag)
    expect(rows.map(r => r.identity_id).sort()).toEqual([id.gina, id.fred, id.lea, id.meg, id.paula, id.mod].sort())
    // Sous son compte modéré : la modération ne touche que les posts (14/10).
    expect(byId(rows, id.mod)).toMatchObject({ handle: `mod-${tag}.bsky.social`, handle_network: 'bluesky', level: 'graph' })
    // 093 : et suivable sous ce compte, comme les autres.
    expect(byId(rows, id.mod)!.follow.targets).toEqual([expect.objectContaining({ network: 'bluesky', status: 'available' })])
    // Avec une saisie, une personne que je suis déjà se trouve aussi (sans saisie elle est écartée :
    // non prouvé ici, la base contient d'autres montrables et la liste est plafonnée).
    expect(byId(rows, id.paula)).toMatchObject({ level: 'graph', relation: 'following' })
    expect(byId(rows, id.gina)).toMatchObject({ person_key: `i:${id.gina}`, level: 'graph', relation: null })
    expect(byId(rows, id.fred)).toMatchObject({ level: 'feed', relation: null })
    expect(byId(rows, id.lea)).toMatchObject({ level: 'legal', relation: null })
  })

  it('communauté : rendue pour Gina (graphe) et Lea (personne morale), pas pour Fred (consentement feed seul)', async () => {
    const rows = await search(alice, 'all', tag)
    expect(byId(rows, id.gina)!.community).toBe(3)
    expect(byId(rows, id.lea)!.community).toBe(7)
    expect(byId(rows, id.fred)!.community).toBeNull()
  })

  it('le compte X : rendu au niveau graph et pour une personne morale, pas pour un consentement feed seul', async () => {
    const rows = await search(alice, 'all', tag)
    expect(byId(rows, id.gina)!.accounts.map(a => a.network)).toEqual(['twitter', 'bluesky'])
    expect(byId(rows, id.lea)!.accounts.map(a => a.network)).toEqual(['twitter', 'bluesky'])
    expect(byId(rows, id.fred)!.accounts.map(a => a.network)).toEqual(['bluesky', 'mastodon'])
    expect(byId(rows, id.gina)!.follow.targets).toEqual([expect.objectContaining({ network: 'bluesky', status: 'available' })])
  })

  it('une personne morale inscrite est montrable sans consentement, ses posts non ; feed par les Réglages sans sheet : non', async () => {
    const rows = await search(alice, 'all', tag)
    const ids = rows.map(r => r.identity_id)
    expect(byId(rows, id.meg)).toMatchObject({ level: 'legal', relation: null })
    expect(byId(rows, id.meg)!.accounts.map(a => a.network)).toEqual(['twitter', 'bluesky'])
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.meg)).toBeNull()
    expect(await pgFeedAuthorRepository.getProfile(alice, bsky('meg'))).toBeNull()
    expect(ids).not.toContain(id.omar)
    expect(ids).not.toContain(id.nina)
  })

  it('la saisie : casse et accents ignorés, dans le nom affiché comme dans les pseudos', async () => {
    for (const query of [`frederic ca ${tag}`, `FRÉDÉRIC ça ${tag}`, `FRED-${tag.toUpperCase()}`, `@fred-${tag}`]) {
      expect((await search(alice, 'all', query)).map(r => r.identity_id)).toEqual([id.fred])
    }
  })

  it('les personnes morales sans identité complètent Tous, après les suivables, sans rien à suivre', async () => {
    // `tag2` : le nom affiché de Paula (suivable) et la ligne de consent.public_accounts.
    // 197 : « publique » en plus — « ca » seul pourrait tomber dans un pseudo de Paula (`tag` est tiré au hasard).
    const rows = await search(alice, 'all', `Publique ÇA ${tag2}`.toLowerCase().replace('ça', 'ca'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      person_key: `x:${X.pub}`, identity_id: null, name: `Publique Çà ${tag2}`, level: 'legal', community: 8,
      relation: null, handle: `Pub${tag2}`, handle_network: 'twitter', common_relations: null,
    })
    expect(rows[0].accounts).toEqual([
      { network: 'twitter', accountId: X.pub, handle: `@Pub${tag2}`, instance: null, followedViaGps: false },
    ])
    expect(rows[0].follow).toEqual({ identityId: null, nodeId: X.pub, targets: [] })

    // Les suivables d'abord, quel que soit l'ordre de la graine ; la limite coupe le complément.
    for (const seed of [1, 2, 3]) {
      const both = await search(alice, 'all', tag2, seed)
      expect(both.map(r => r.person_key)).toEqual([`i:${id.paula}`, `x:${X.pub}`])
      expect(await search(alice, 'all', tag2, seed, 1)).toHaveLength(1)
    }
    expect((await search(alice, 'all', tag2, 1, 1))[0].identity_id).toBe(id.paula)
    // Par son pseudo X aussi ; jamais dans « Lié ».
    expect((await search(alice, 'all', `pub${tag2}`)).map(r => r.person_key)).toEqual([`x:${X.pub}`])
    expect(await search(alice, 'linked', `pub${tag2}`)).toEqual([])
  })

  it('197 — chaque mot de la saisie, dans n’importe quel ordre ; un mot dans un pseudo, un dans un nom', async (ctx) => {
    if (!has197) ctx.skip()
    const ids = async (user: string, list: string, query: string) => (await search(user, list, query)).map(r => r.person_key)
    // Les deux ordres d'un nom affiché (Fred : « Frédéric ÇA <tag> » ; Paula : « Paula <tag2> »).
    expect(await ids(alice, 'all', `frederic ${tag}`)).toEqual([`i:${id.fred}`])
    expect(await ids(alice, 'all', `${tag} FRÉDÉRIC`)).toEqual([`i:${id.fred}`])
    expect(await ids(alice, 'all', `paula ${tag2}`)).toEqual([`i:${id.paula}`])
    expect(await ids(alice, 'all', `${tag2} paula`)).toEqual([`i:${id.paula}`])
    // Un mot dans le pseudo Mastodon, un dans le nom : trouvé, et le pseudo rendu est celui qui contient un des mots.
    const mixed = await search(alice, 'all', `frédéric fredo${tag}`)
    expect(mixed.map(r => r.identity_id)).toEqual([id.fred])
    expect(mixed[0]).toMatchObject({ handle: `Fredo${tag}@${HOST}`, handle_network: 'mastodon' })
    // La personne morale sans identité : son nom à l'envers ; son pseudo X et un mot de son nom.
    expect(await ids(alice, 'all', `${tag2} publique`)).toEqual([`x:${X.pub}`])
    expect(await ids(alice, 'all', `çà pub${tag2}`)).toEqual([`x:${X.pub}`])
    // Un mot qui manque : personne.
    expect(await ids(alice, 'all', `frederic ${tag2}`)).toEqual([])
    // Une saisie d'un seul mot : le résultat d'avant (les cas `tag` plus haut, dont l'ordre de 068, n'ont pas bougé).
    expect((await ids(alice, 'all', tag)).sort()).toEqual([id.gina, id.fred, id.lea, id.meg, id.paula, id.mod].map(i => `i:${i}`).sort())
  })

  it('197 — un non-montrable reste introuvable, quel que soit l’ordre des mots ; « Lié » le trouve', async (ctx) => {
    if (!has197) ctx.skip()
    // Omar (feed par les Réglages, sheet jamais vue), Nina (aucun consentement), Xena (X seul).
    expect(await search(alice, 'all', `${tag} omar`)).toEqual([])
    expect(await search(alice, 'all', `${tag} nina`)).toEqual([])
    expect(await search(alice, 'all', `${tag} xena`)).toEqual([])
    expect((await search(alice, 'linked', `${tag} nina`)).map(r => r.identity_id)).toEqual([id.nina])
  })

  it('197 — qui contient la saisie entière passe avant qui n’a que tous ses mots', async (ctx) => {
    if (!has197 || !has194) ctx.skip()
    // Gina reçoit un nom affiché « <tag> ÇA » : elle a les deux mots de « ca <tag> », Fred (« Frédéric ÇA <tag> ») la
    // saisie entière. La copie de 194 est refaite pour que son nouveau nom compte.
    await fx(`INSERT INTO network.bluesky_unique_nodes (did, handle, display_name) VALUES ($1, $2, $3)`,
      [did('gina'), `gina-${tag}.bsky.social`, `${tag} ÇA`])
    try {
      await fx(`SELECT network.refresh_search_showable_cache()`)
      for (const seed of [1, 2, 3]) {
        const rows = await search(alice, 'all', `ca ${tag}`, seed)
        expect(rows[0].identity_id).toBe(id.fred)
        expect(rows.map(r => r.identity_id)).toContain(id.gina)
      }
    } finally {
      await fx(`DELETE FROM network.bluesky_unique_nodes WHERE did = $1`, [did('gina')])
      await fx(`SELECT network.refresh_search_showable_cache()`)
    }
  })

  it('le pseudo X est cherché quand le compte X est rendu, jamais pour un consentement feed seul', async () => {
    // `gina<tag>` n'est que son pseudo X (Bluesky : `gina-<tag>`) ; le pseudo rendu reste Bluesky.
    const rows = await search(alice, 'all', `GINA${tag}`)
    expect(rows.map(r => r.identity_id)).toEqual([id.gina])
    expect(rows[0]).toMatchObject({ handle: `gina-${tag}.bsky.social`, handle_network: 'bluesky' })
    expect((await search(alice, 'all', `lea${tag}`)).map(r => r.identity_id)).toEqual([id.lea])
    expect(await search(alice, 'all', `fred${tag}`)).toEqual([])
    // Dans « Lié », le compte X de mon contact est rendu, donc cherché.
    expect((await search(alice, 'linked', `nina${tag}`)).map(r => r.identity_id)).toEqual([id.nina])
  })

  it('le pseudo rendu est celui qui a matché ; sinon le premier, Bluesky avant Mastodon', async () => {
    const byMastodon = await search(alice, 'all', `fredo${tag}`)
    expect(byMastodon).toHaveLength(1)
    expect(byMastodon[0]).toMatchObject({ handle: `Fredo${tag}@${HOST}`, handle_network: 'mastodon' })
    const byName = await search(alice, 'all', `frédéric ça ${tag}`)
    expect(byName[0]).toMatchObject({ handle: `fred-${tag}.bsky.social`, handle_network: 'bluesky' })
  })

  it('070 — un pseudo Mastodon se cherche sans son instance : le nom d’instance ne trouve personne', async () => {
    // HOST = fedi-<tag>.example : avant 070, `pseudo@instance` le contenait.
    expect(await search(alice, 'all', `fedi-${tag}`)).toEqual([])
    expect(await search(alice, 'all', `${tag}.example`)).toEqual([])
    // Le pseudo seul trouve toujours, et la ligne garde `pseudo@instance`.
    expect((await search(alice, 'all', `fredo${tag}`))[0]).toMatchObject({ handle: `Fredo${tag}@${HOST}` })
  })

  it('069 — une ligne ne rend que ce qu’elle affiche : l’avatar du compte affiché, jamais celui d’un autre', async () => {
    const BSKY = `https://cdn.bsky.app/img/avatar/plain/${did('fred')}/cid@jpeg`
    await fx(`UPDATE network.bluesky_unique_nodes SET avatar_url = $2 WHERE did = $1`, [did('fred'), BSKY])
    try {
      // Par son pseudo Bluesky : la photo Bluesky.
      const byBsky = (await pgSearchRepository.searchAccounts(alice, 'all', `fred-${tag}`, 20, null, null)).rows.find(r => r.identity_id === id.fred)!
      expect(byBsky).toMatchObject({ handle_network: 'bluesky', handle_avatar_url: BSKY })
      // Par son pseudo Mastodon : pas la photo Bluesky (ce compte Mastodon n'en a pas : null), alors
      // que la ligne complète, celle de la carte, la porte toujours.
      const byMasto = (await pgSearchRepository.searchAccounts(alice, 'all', `fredo${tag}`, 20, null, null)).rows.find(r => r.identity_id === id.fred)!
      expect(byMasto).toMatchObject({ handle_network: 'mastodon', handle_avatar_url: null, avatar_url: BSKY })

      // Ce que la route sert pour cette ligne : rien qui désigne son compte Bluesky.
      const sent = JSON.stringify(toSearchAccount(byMasto))
      for (const leak of [did('fred'), `fred-${tag}.bsky.social`, 'cdn.bsky.app', 'accountId', 'targets']) expect(sent).not.toContain(leak)
      expect(toSearchAccount(byMasto).networks.sort()).toEqual(['bluesky', 'mastodon'])
    } finally {
      await fx(`UPDATE network.bluesky_unique_nodes SET avatar_url = NULL WHERE did = $1`, [did('fred')])
    }
  })

  it('069 — la carte : une personne à la fois, montrable ou en relation avec moi, jamais les autres', async () => {
    const card = (user: string, key: string) => pgSearchRepository.searchAccountCard(user, key)

    // Montrable : la ligne complète (comptes, cibles de suivi).
    const ginaCard = await card(alice, `i:${id.gina}`)
    expect(ginaCard).toMatchObject({ person_key: `i:${id.gina}`, level: 'graph', community: 3, handle_network: 'bluesky' })
    expect(ginaCard!.accounts.map(a => a.network).sort()).toEqual(['bluesky', 'twitter'])
    expect(toSearchProfile(ginaCard!).follow).toMatchObject({ identityId: id.gina, targets: [expect.objectContaining({ network: 'bluesky', status: 'available' })] })
    // Déjà suivie (Alice suit Paula) : sa carte s'ouvre quand même.
    expect(await card(alice, `i:${id.paula}`)).toMatchObject({ person_key: `i:${id.paula}` })
    // Non montrable mais en relation (Nina suit Alice) : une carte, sans niveau ni communauté, compte X rendu.
    const nina = await card(alice, `i:${id.nina}`)
    expect(nina).toMatchObject({ level: null, community: null, relation: 'follows_you' })
    expect(nina!.accounts.map(a => a.network).sort()).toEqual(['bluesky', 'twitter'])
    // 070 : une personne modérée a sa carte ; 093 : avec un bouton « Suivre » (sa cible Bluesky).
    const modCard = await card(alice, `i:${id.mod}`)
    expect(modCard).toMatchObject({ person_key: `i:${id.mod}`, level: 'graph' })
    expect(toSearchProfile(modCard!).follow).toMatchObject({ identityId: id.mod, targets: [expect.objectContaining({ network: 'bluesky', status: 'available' })] })
    // Non montrable et sans relation, compte X seul, moi non montrable (Alice, 145), inconnue : pas de carte.
    expect(await card(alice, `i:${id.omar}`)).toBeNull()
    expect(await card(gina, `i:${id.nina}`)).toBeNull()
    expect(await card(alice, `i:${id.xena}`)).toBeNull()
    expect(await card(alice, `i:${await identityOf(alice)}`)).toBeNull()
    expect(await card(alice, `i:${randomUUID()}`)).toBeNull()
    // Personne morale sans identité : sa ligne, rien à suivre ; un id X hors de la liste : rien.
    const pub = await card(alice, `x:${X.pub}`)
    expect(pub).toMatchObject({ person_key: `x:${X.pub}`, identity_id: null, level: 'legal', handle_network: 'twitter' })
    expect(toSearchProfile(pub!)).toMatchObject({ follow: null, commonRelations: null })
    expect(await card(alice, `x:${X.gina}`)).toBeNull()

    // Une clé exactement, pas de saisie ; `card` ne passe pas par les anciennes signatures.
    const raw = (keys: string[], query: string | null) => queryNetwork(
      `SELECT person_key FROM network.search_accounts_page($1::uuid, 'card', $2, 1, $3::text[], NULL)`, [alice, query, keys])
    await expect(raw([`i:${id.gina}`, `i:${id.fred}`], null)).rejects.toMatchObject({ code: '22023' })
    await expect(raw([], null)).rejects.toMatchObject({ code: '22023' })
    await expect(raw([`i:${id.gina}`], tag)).rejects.toMatchObject({ code: '22023' })
    expect((await raw(['pas une clé'], null)).rows).toEqual([])
  })

  it('`%` et `_` n’ont aucun sens particulier', async () => {
    expect(await search(alice, 'all', `gina_${tag}`)).toEqual([])
    expect(await search(alice, 'all', `gina%${tag}`)).toEqual([])
    expect(await search(alice, 'all', '%%%')).toEqual([])
  })

  it('068 — Tous : la graine est celle du serveur, md5(personne:jour UTC) ; celle de l’appelant est ignorée', async () => {
    const md5 = (text: string) => createHash('md5').update(text).digest('hex')
    // Lu sur la base : à minuit UTC pile, le jour de la base et celui du test pourraient différer.
    const day = (await fx<{ day: string }>(`SELECT to_char((now() AT TIME ZONE 'UTC')::date, 'YYYYMMDD') AS day`)).rows[0].day
    const order = (user: string) => {
      const seed = md5(`${user}:${day}`)
      // 070 : Mod (compte modéré) en fait partie.
      return [id.gina, id.fred, id.lea, id.meg, id.paula, id.mod]
        .map(identity => ({ identity, key: md5(`${identity}:${seed}`) }))
        .sort((a, b) => (a.key < b.key ? -1 : 1))
        .map(e => e.identity)
    }
    // La même liste toute la journée, quelle que soit la graine envoyée : on ne peut pas en obtenir une autre.
    for (const seed of [1, 2, 123456789]) {
      expect((await search(alice, 'all', tag, seed)).map(r => r.identity_id)).toEqual(order(alice))
    }
    // Chaque personne a la sienne (Gina se voit sans elle-même).
    expect((await search(gina, 'all', tag)).map(r => r.identity_id)).toEqual(order(gina).filter(identity => identity !== id.gina))
    expect(await search(alice, 'all', tag, 1, 2)).toHaveLength(2)
  })

  it('068 — Tous à champ vide, par pages : ni doublon ni trou, la même liste que d’un seul tenant, rien au-delà de 100', async () => {
    const page = async (after: string | null, limit: number) =>
      (await pgSearchRepository.searchAccounts(alice, 'all', null, limit, null, after)).rows

    // D'un seul tenant, par tranches de 50 (le plafond de p_limit) : la référence.
    const whole = await page(null, 50)
    if (whole.length === 50) whole.push(...await page(whole[49].sort_key, 50))
    if (whole.length === 100) expect(await page(whole[99].sort_key, 50)).toEqual([])
    expect(whole.length).toBeLessThanOrEqual(100)
    expect(whole.every(r => /^[ix]:[0-9a-f]{32}$/.test(r.sort_key ?? ''))).toBe(true)
    expect(new Set(whole.map(r => r.person_key)).size).toBe(whole.length)
    // Les suivables d'abord, dans l'ordre de leur clé ; puis les personnes morales sans identité.
    const kinds = whole.map(r => r.sort_key![0]).join('')
    expect(kinds).toMatch(/^i*x*$/)
    for (const kind of ['i', 'x']) {
      const keys = whole.filter(r => r.sort_key![0] === kind).map(r => r.sort_key!)
      expect(keys).toEqual([...keys].sort())
    }
    // Jamais un non-montrable (Nina, Omar).
    const ids = whole.map(r => r.identity_id)
    for (const hidden of [id.nina, id.omar]) expect(ids).not.toContain(hidden)

    // Par pages de 7, comme l'écran par pages de 20 : curseur = clé de la dernière ligne reçue.
    const walked: typeof whole = []
    let after: string | null = null
    for (let guard = 0; guard < 20; guard++) {
      const rows = await page(after, 7)
      if (rows.length === 0) break
      walked.push(...rows)
      after = rows[rows.length - 1].sort_key
    }
    expect(walked.map(r => r.person_key)).toEqual(whole.map(r => r.person_key))
  })

  it('068 — un curseur fabriqué ne mène pas au-delà du plafond ; refusé hors de « Tous » à champ vide', async () => {
    const page = (list: 'all' | 'linked' | 'popular', query: string | null, after: string | null) =>
      pgSearchRepository.searchAccounts(alice, list, query, 20, list === 'popular' ? [] : null, after)

    // La plus grande clé possible : après elle, plus aucune personne à identité.
    expect((await page('all', null, `i:${'f'.repeat(32)}`)).rows.every(r => r.identity_id === null)).toBe(true)
    expect((await page('all', null, `x:${'f'.repeat(32)}`)).rows).toEqual([])
    // Une clé au milieu ne rend que des lignes des 100 premières.
    const top = new Set<string>()
    let after: string | null = null
    for (let guard = 0; guard < 3; guard++) {
      const rows: Awaited<ReturnType<typeof pgSearchRepository.searchAccounts>>['rows'] =
        (await pgSearchRepository.searchAccounts(alice, 'all', null, 50, null, after)).rows
      rows.forEach(r => top.add(r.person_key))
      if (rows.length < 50) break
      after = rows[rows.length - 1].sort_key
    }
    for (const forged of ['0', '5', 'a', 'e'].map(digit => `i:${digit.repeat(32)}`)) {
      const rows = (await page('all', null, forged)).rows
      expect(rows.every(r => top.has(r.person_key))).toBe(true)
    }

    for (const bad of ['', 'i:abc', `y:${'0'.repeat(32)}`, `i:${'G'.repeat(32)}`, `i:${'0'.repeat(32)}'--`]) {
      await expect(page('all', null, bad)).rejects.toMatchObject({ code: '22023' })
    }
    const valid = `i:${'0'.repeat(32)}`
    await expect(page('all', tag, valid)).rejects.toMatchObject({ code: '22023' })
    await expect(page('linked', null, valid)).rejects.toMatchObject({ code: '22023' })
    await expect(page('popular', null, valid)).rejects.toMatchObject({ code: '22023' })
    // Sans curseur, une saisie ou une autre liste ne portent pas de clé de tri.
    expect((await page('all', tag, null)).rows.every(r => r.sort_key === null)).toBe(true)
    expect((await page('linked', null, null)).rows.every(r => r.sort_key === null)).toBe(true)
  })

  it('Lié : mes relations, montrables ou non ; la non-montrable sans niveau ni communauté', async () => {
    const rows = await search(alice, 'linked', tag)
    expect(rows.map(r => r.identity_id).sort()).toEqual([id.nina, id.paula].sort())
    expect(byId(rows, id.nina)).toMatchObject({ level: null, community: null, relation: 'follows_you' })
    expect(byId(rows, id.paula)).toMatchObject({ level: 'graph', relation: 'following' })
    // Nina est mon contact : son compte X est rendu, comme dans Relations.
    expect(byId(rows, id.nina)!.accounts.map(a => a.network)).toEqual(['twitter', 'bluesky'])
  })

  it('Lié : trié par relations en commun décroissant, sans chiffre en dernier', async () => {
    // Nina suit Paula, comme Alice : une relation en commun. Paula n'a aucun suivi connu : null.
    await fx(`INSERT INTO network.user_following_identities (user_id, identity_id) VALUES ($1::uuid, $2::uuid)`, [nina, id.paula])
    const rows = await search(alice, 'linked', tag)
    expect(rows.map(r => [r.identity_id, r.common_relations])).toEqual([[id.nina, 1], [id.paula, null]])
  })

  it('suivre une personne montrable sans consentement feed (graphe, personne morale), déclencheur `search` ; rien pour une non-montrable', async () => {
    const enqueue = (identity: string, trigger: string) => queryJobs<{ follow_job_id: string }>(
      `SELECT follow_job_id FROM jobs.enqueue_identity_follow($1::uuid, $2::uuid, NULL, $3)`, [alice, identity, trigger])
    const job = (await enqueue(id.gina, 'search')).rows[0]?.follow_job_id
    expect(job).toBeTruthy()
    const row = await fx<{ triggered_by: string }>(`SELECT triggered_by FROM jobs.follow_jobs WHERE id = $1::uuid`, [job])
    expect(row.rows[0].triggered_by).toBe('search')
    expect((await enqueue(id.nina, 'search')).rows).toEqual([])
    await expect(enqueue(id.gina, 'relations')).rejects.toMatchObject({ code: '22023' })
    // La signature de 059 (déclencheur `feed`) ajoute au même job.
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, id.lea, null)).toBe(job)
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, id.nina, null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, id.omar, null)).toBeNull()
    expect(await pgFollowJobsRepository.enqueueFeedAuthor(alice, id.meg, null)).toBe(job)
  })

  it('S3, le chemin de la route : lignes mises en forme, personne sans identité, apostrophe et tirets, suivi `search`, tailles des communautés', async () => {
    const accounts = (await pgSearchRepository.searchAccounts(alice, 'all', tag.toUpperCase(), 20, null, null)).rows.map(toSearchAccount)
    const ginaAccount = accounts.find(a => a.identityId === id.gina)
    expect(ginaAccount).toMatchObject({
      id: `i:${id.gina}`, level: 'graph', community: 3, handleNetwork: 'bluesky', name: null,
    })
    expect([...ginaAccount!.networks].sort()).toEqual(['bluesky', 'twitter'])
    expect(ginaAccount!.handle).not.toMatch(/^@/)

    const [pub] = (await pgSearchRepository.searchAccounts(alice, 'all', `pub${tag2}`, 20, null, null)).rows.map(toSearchAccount)
    expect(pub).toMatchObject({
      id: `x:${X.pub}`, identityId: null, level: 'legal', name: `Publique Çà ${tag2}`,
      handle: `Pub${tag2}`, handleNetwork: 'twitter', networks: ['twitter'],
    })

    // Une saisie avec apostrophe, tirets ou guillemets est une saisie comme une autre.
    for (const query of [`o'${tag}`, `xn--${tag}`, `"${tag}";`, `a=${tag}`]) {
      expect((await pgSearchRepository.searchAccounts(alice, 'all', query, 20, null, null)).rows).toEqual([])
    }

    const job = await pgFollowJobsRepository.enqueueSearchAccount(alice, id.fred, null)
    expect(job).toBeTruthy()
    expect(await pgFollowJobsRepository.enqueueSearchAccount(alice, id.nina, null)).toBeNull()
    await expect(pgFollowJobsRepository.enqueueSearchAccount(alice, id.fred, ['twitter' as any])).rejects.toMatchObject({ code: '22023' })

    const sizes = await pgSearchRepository.communitySizes()
    for (const community of [3, 4, 6, 7, 8]) expect(sizes.get(community)).toBeGreaterThanOrEqual(1)
  })

  it('070 — le dernier post : jamais pour une personne dont un compte est modéré, qui reste trouvable', async () => {
    await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = now() WHERE platform = 'bluesky' AND platform_account_id = $1`, [did('fred')])
    try {
      expect(await pgFeedAuthorRepository.getConsentingOwner(id.fred)).toBeNull()
      expect((await search(alice, 'all', `fred-${tag}`)).map(r => r.identity_id)).toEqual([id.fred])
    } finally {
      await fx(`UPDATE identity.platform_accounts SET moderation_blocked_at = NULL WHERE platform = 'bluesky' AND platform_account_id = $1`, [did('fred')])
    }
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.fred)).toBe(fred)
  })

  it('059 alignée : la personne derrière une identité seulement si son consentement feed est effectif', async () => {
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.fred)).toBe(fred)
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.omar)).toBeNull()
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.gina)).toBeNull()
    expect(await pgFeedAuthorRepository.getProfile(alice, bsky('omar'))).toBeNull()
  })

  it('059 alignée : la carte ouverte depuis un post ne rend la communauté que si la personne est visible sur le graphe', async () => {
    expect((await pgFeedAuthorRepository.getProfile(alice, bsky('fred')))!.community).toBeNull()
    // Gina partage aussi ses posts : niveau graph ET posts montrables.
    await fx(
      `INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin)
       VALUES ($1::uuid, 'feed', true, true, 'sheet')`,
      [gina]
    )
    expect((await pgFeedAuthorRepository.getProfile(alice, bsky('gina')))!.community).toBe(3)
    expect(await pgFeedAuthorRepository.getConsentingOwner(id.gina)).toBe(gina)
    expect(byId(await search(alice, 'all', tag), id.gina)).toMatchObject({ level: 'graph', community: 3 })
  })

  it('le consentement se lit à chaque requête : un retrait fait disparaître la personne aussitôt', async () => {
    await fx(`UPDATE consent.newsletter_consents SET consent_value = false WHERE user_id = $1::uuid AND consent_type = 'feed'`, [fred])
    expect((await search(alice, 'all', tag)).map(r => r.identity_id)).not.toContain(id.fred)

    // Gina retire sa visibilité sur le graphe : elle reste montrable par ses posts, sans communauté.
    await fx(`UPDATE consent.consent_names SET is_active = false WHERE user_id = $1::uuid`, [gina])
    expect(byId(await search(alice, 'all', tag), id.gina)).toMatchObject({ level: 'feed', community: null })

    await fx(`UPDATE consent.newsletter_consents SET consent_value = false WHERE user_id = $1::uuid AND consent_type = 'feed'`, [gina])
    // Restent : les personnes morales, Paula et (070) Mod, trouvable malgré son compte modéré.
    expect((await search(alice, 'all', tag)).map(r => r.identity_id).sort()).toEqual([id.lea, id.meg, id.paula, id.mod].sort())
  })

  it('145 — moi : en tête de « Tous » avec une saisie et dans ma carte si je suis montrable, sans rien à suivre ; jamais à champ vide', async () => {
    const has145 = (await fx<{ ok: boolean }>(
      `SELECT bool_or(prosrc LIKE '%v_self_ok%') AS ok FROM pg_proc WHERE proname = 'search_accounts_page'`)).rows[0]?.ok === true
    if (!has145) return  // 145 pas appliquée : rien à vérifier ici
    // Gina est visible sur le graphe : sa saisie la trouve, en tête.
    const rows = await search(gina, 'all', tag)
    expect(rows[0]).toMatchObject({ identity_id: id.gina, relation: null, common_relations: null, level: 'graph' })
    expect(rows[0].follow).toMatchObject({ self: true, targets: [] })
    expect(rows.filter(r => r.identity_id === id.gina)).toHaveLength(1)
    // Les autres lignes n'ont pas le drapeau.
    expect(rows.slice(1).every(r => !('self' in r.follow))).toBe(true)
    // Sa carte : sans bouton (drapeau), sans « Communs ».
    const mine = await pgSearchRepository.searchAccountCard(gina, `i:${id.gina}`)
    expect(mine).toMatchObject({ person_key: `i:${id.gina}`, self: true })
    expect(toSearchProfile(mine!)).toMatchObject({ follow: null, commonRelations: null, self: true })
    // Ni dans les autres listes, ni à champ vide.
    expect((await search(gina, 'linked', tag)).some(r => r.identity_id === id.gina)).toBe(false)
    expect((await search(gina, 'all', null)).some(r => r.identity_id === id.gina)).toBe(false)
    // Alice n'est pas montrable : sa saisie ne la trouve pas.
    const aliceId = await identityOf(alice)
    expect((await search(alice, 'all', tag)).some(r => r.identity_id === aliceId)).toBe(false)
  })

  it('213 — moi, pas encore dans la copie de 194 : je me trouve tout de suite, les autres au passage suivant du job', async (ctx) => {
    const has213 = (await fx<{ ok: boolean }>(
      `SELECT strpos(pg_get_functiondef('network.search_accounts_page(uuid, text, text, integer, text[], text)'::regprocedure), '213 :') > 0 AS ok`
    )).rows[0]?.ok === true
    if (!has194 || !has213) ctx.skip()
    try {
      // Gina vient de se rendre visible : la copie ne la connaît pas encore.
      await fx(`DELETE FROM network.search_showable_cache WHERE identity_id = $1::uuid`, [id.gina])
      expect((await search(gina, 'all', tag))[0]).toMatchObject({ identity_id: id.gina, level: 'graph' })
      expect((await search(alice, 'all', tag)).some(r => r.identity_id === id.gina)).toBe(false)
      // Alice n'est pas montrable : être ajoutée aux candidats ne lui donne aucun droit.
      const aliceId = await identityOf(alice)
      expect((await search(alice, 'all', tag)).some(r => r.identity_id === aliceId)).toBe(false)
    } finally {
      await fx(`SELECT network.refresh_search_showable_cache()`)
    }
    expect((await search(alice, 'all', tag)).some(r => r.identity_id === id.gina)).toBe(true)
  })

  it('entrées refusées par la base (22023) ; le rôle de l’app n’a que search_accounts', async () => {
    await expect(search(alice, 'everyone', null)).rejects.toMatchObject({ code: '22023' })
    // 066 : par la signature de 064, sans classement, « Populaire » et « Pertinent » sont vides.
    expect(await search(alice, 'popular', null)).toEqual([])
    expect(await search(alice, 'relevant', null)).toEqual([])
    await expect(search(alice, 'all', 'ab')).rejects.toMatchObject({ code: '22023' })
    await expect(search(alice, 'all', 'x'.repeat(65))).rejects.toMatchObject({ code: '22023' })
    await expect(search(alice, 'all', null, 1, 51)).rejects.toMatchObject({ code: '22023' })
    await expect(queryNetwork(`SELECT 1 FROM network.showable_identities() LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    await expect(queryNetwork(`SELECT network.search_norm('a')`)).rejects.toMatchObject({ code: '42501' })
    // 068 : la graine du jour n'est pas lisible par l'app.
    await expect(queryNetwork(`SELECT network.search_seed($1::uuid)`, [alice])).rejects.toMatchObject({ code: '42501' })
    // 069 : l'avatar par compte n'est pas lisible par l'app (il désignerait le compte de toute identité).
    await expect(queryNetwork(`SELECT network.search_handle_avatar($1::uuid, 'bluesky', 'x')`, [id.gina])).rejects.toMatchObject({ code: '42501' })
  })
})
