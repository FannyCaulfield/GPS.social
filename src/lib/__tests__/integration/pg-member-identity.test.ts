import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { nextAuthPool, queryNetwork } from '@/lib/database'
import { pgMemberIdentityRepository } from '@/lib/repositories/network/pg-member-identity-repository'
import { memberIdentitiesByIdentityOf, postIdentitiesOf } from '@/lib/services/memberIdentityService'
import type { FeedNetworkPost } from '@/lib/types/feed'
import { withPostIdentities } from '@/lib/v3/feedIdentity'

/**
 * Une personne, une identité (migration 102) sur une vraie base : l'écriture du nom et de la photo
 * à la connexion (`pgMemberIdentityRepository.recordProfile`, rôle de l'app),
 * `network.member_identity` / `network.member_identity_accounts`, et le choix des Réglages
 * (`saveChoice`, rôle de l'app : seulement un compte lié de la personne).
 *
 * Jeu de données — cinq membres, leurs comptes écrits dans `"next-auth".social_accounts` comme le
 * fait la connexion (le déclencheur crée l'identité et les lignes de `identity.platform_accounts`),
 * avec des dates de liaison choisies :
 *   Ancien  X (nom X repris, comme la section 2 de 102), puis Bluesky avec nom et photo
 *           → le nom X, la photo Bluesky
 *   Flora   Bluesky sans nom (identifiant), puis Mastodon avec nom et photo ; Bluesky a une photo
 *           → le nom Mastodon (un nom l'emporte), la photo Mastodon (celle du compte du nom)
 *   Deux    Bluesky avec nom, puis Mastodon avec nom → le premier lié (Bluesky)
 *   Pseudo  Mastodon seul, sans nom → `pseudo@instance`, dit identifiant
 *   Dico    Bluesky sans nom gardé, nommé par le dictionnaire → le nom du dictionnaire
 * plus, chez Flora, un compte Mastodon rapproché par le dictionnaire mais pas lié → jamais compté.
 *
 * Le setup commun (`setup.ts`) ouvre une transaction sur le pool next-auth avant chaque test et
 * l'annule après : les écritures de l'app (`queryNextAuth`) y tomberaient, invisibles aux autres
 * connexions puis annulées (vu le 29/10 : 7 échecs). Ce fichier la ferme au début de chaque test,
 * pour que ces écritures soient réellement faites ; il les efface lui-même à la fin.
 *
 * Deux rôles : écritures du jeu de données par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD ;
 * l'écriture du profil et la lecture par le rôle de l'app (repository). Sauté sans ce rôle ou sans
 * 102. Tout est supprimé en fin de fichier.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regprocedure('network.member_identity(uuid[])') IS NOT NULL AS ok`
  )
).rows[0]?.ok === true

let fixture: Client

async function fx<T extends Record<string, any> = any>(text: string, params: unknown[] = []) {
  return fixture.query<T>(text, params)
}

const tag = randomUUID().replace(/-/g, '').slice(0, 10)
const ancien = randomUUID()
const flora = randomUUID()
const deux = randomUUID()
const pseudo = randomUUID()
const dico = randomUUID()
const MEMBERS = [ancien, flora, deux, pseudo, dico]
const INSTANCE = `https://piaille-${tag}.example`
const HOST = `piaille-${tag}.example`
const did = (who: string) => `did:plc:${tag}${who}`
const X_ID = String(90_000_000_000_000 + Math.floor(Math.random() * 9_000_000_000_000))
const identities: string[] = []
const dictDids: string[] = []

async function link(user: string, provider: 'twitter' | 'bluesky' | 'mastodon', accountId: string, username: string, linkedAt: string) {
  await fx(
    `INSERT INTO "next-auth".social_accounts (user_id, provider, provider_account_id, username, instance, is_primary, created_at)
     VALUES ($1::uuid, $2, $3, $4, $5, true, $6::timestamptz)`,
    [user, provider, accountId, username, provider === 'mastodon' ? INSTANCE : '', linkedAt]
  )
  const res = await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [user])
  if (!identities.includes(res.rows[0].id)) identities.push(res.rows[0].id)
  return res.rows[0].id
}

async function accountRow(user: string, platform: string) {
  const res = await fx<{ id: string }>(
    `SELECT a.id FROM identity.platform_accounts a JOIN identity.identities i ON i.id = a.identity_id
     WHERE i.app_user_id = $1::uuid AND a.platform = $2`, [user, platform])
  return res.rows[0].id
}

async function read(users: string[]) {
  const rows = await pgMemberIdentityRepository.findByUsers(users)
  return new Map(rows.map(row => [row.user_id, row]))
}

describe.skipIf(!canRun)('network.member_identity (102)', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fx(`INSERT INTO "next-auth".users (id, name) SELECT unnest($1::uuid[]), 'Nom de session ' || $2::text`, [MEMBERS, tag])

    await link(ancien, 'twitter', X_ID, `ancien_${tag}`, '2024-01-01T00:00:00Z')
    await fx(
      `UPDATE identity.platform_accounts a SET metadata = jsonb_set(a.metadata, '{profile}', jsonb_build_object('name', 'Ancien X ' || $2::text, 'source', 'users.name', 'recorded_at', '2026-10-29T00:00:00Z'))
       FROM identity.identities i WHERE i.id = a.identity_id AND i.app_user_id = $1::uuid AND a.platform = 'twitter'`, [ancien, tag])
    await link(ancien, 'bluesky', did('an'), `ancien-${tag}.bsky.social`, '2026-10-01T00:00:00Z')

    await link(flora, 'bluesky', did('fa'), `flora-${tag}.bsky.social`, '2026-09-01T00:00:00Z')
    await link(flora, 'mastodon', `m-${tag}-fa`, 'marcel', '2026-10-01T00:00:00Z')
    // Un compte Mastodon de la même identité, rapproché par le dictionnaire, jamais lié.
    await fx(
      `INSERT INTO identity.platform_accounts (identity_id, platform, platform_account_id, platform_username, platform_instance, metadata)
       SELECT i.id, 'mastodon', $2, 'pas_lie', $3, jsonb_build_object('profile', jsonb_build_object('name', 'Pas lié'))
       FROM identity.identities i WHERE i.app_user_id = $1::uuid`, [flora, `m-${tag}-nl`, INSTANCE])

    await link(deux, 'bluesky', did('de'), `deux-${tag}.bsky.social`, '2026-09-01T00:00:00Z')
    await link(deux, 'mastodon', `m-${tag}-de`, 'deux', '2026-10-01T00:00:00Z')

    await link(pseudo, 'mastodon', `m-${tag}-ps`, 'pseudo', '2026-10-01T00:00:00Z')

    await link(dico, 'bluesky', did('di'), `dico-${tag}.bsky.social`, '2026-10-01T00:00:00Z')
    dictDids.push(did('di'))
    await fx(
      `INSERT INTO network.bluesky_unique_nodes (did, handle, handle_normalized, display_name, avatar_url)
       VALUES ($1, $2, $2, $3, 'https://cdn.bsky.app/dico.jpg')`, [did('di'), `dico-${tag}.bsky.social`, `Dico ${tag}`])
  })

  // Ferme la transaction ouverte par setup.ts (voir l'en-tête) ; son ROLLBACK d'après ne fait plus rien.
  beforeEach(async () => {
    await nextAuthPool.query('ROLLBACK')
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM network.bluesky_unique_nodes WHERE did = ANY($1::text[])`, [dictDids]],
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

  it('l’écriture à la connexion (rôle de l’app) : le nom et la photo dans metadata.profile', async () => {
    expect(await pgMemberIdentityRepository.recordProfile(ancien, 'bluesky', did('an'), '', { name: `Ancien Bsky ${tag}`, avatar: 'https://cdn.bsky.app/ancien.jpg' })).toBe(true)
    expect(await pgMemberIdentityRepository.recordProfile(flora, 'bluesky', did('fa'), '', { name: null, avatar: 'https://cdn.bsky.app/flora.jpg' })).toBe(true)
    expect(await pgMemberIdentityRepository.recordProfile(flora, 'mastodon', `m-${tag}-fa`, INSTANCE, { name: `Marcus ${tag}`, avatar: `${INSTANCE}/marcus.png` })).toBe(true)
    expect(await pgMemberIdentityRepository.recordProfile(deux, 'bluesky', did('de'), '', { name: `Deux Bsky ${tag}`, avatar: null })).toBe(true)
    expect(await pgMemberIdentityRepository.recordProfile(deux, 'mastodon', `m-${tag}-de`, INSTANCE, { name: `Deux Masto ${tag}`, avatar: null })).toBe(true)
    // Le compte d'un autre membre : rien n'est écrit.
    expect(await pgMemberIdentityRepository.recordProfile(pseudo, 'bluesky', did('fa'), '', { name: 'Usurpé', avatar: null })).toBe(false)

    const row = await fx<{ platform_username: string; metadata: any }>(
      `SELECT platform_username, metadata FROM identity.platform_accounts a JOIN identity.identities i ON i.id = a.identity_id
       WHERE i.app_user_id = $1::uuid AND a.platform = 'mastodon'`, [flora])
    const linked = row.rows.find(r => r.platform_username === 'marcel')
    expect(linked?.metadata.profile).toMatchObject({ name: `Marcus ${tag}`, avatar: `${INSTANCE}/marcus.png` })
  })

  it('ancien membre : le nom X d’abord, la photo de son compte Bluesky (jamais X)', async () => {
    expect((await read([ancien])).get(ancien)).toMatchObject({
      name: `Ancien X ${tag}`, name_is_handle: false, name_network: 'twitter',
      avatar_url: 'https://cdn.bsky.app/ancien.jpg', avatar_network: 'bluesky', separate: false,
    })
  })

  it('un compte lié ensuite qui a un nom l’emporte sur un identifiant ; la photo suit le nom', async () => {
    expect((await read([flora])).get(flora)).toMatchObject({
      name: `Marcus ${tag}`, name_network: 'mastodon', avatar_url: `${INSTANCE}/marcus.png`, avatar_network: 'mastodon',
    })
  })

  it('entre deux noms, le premier lié ; sans photo, aucune', async () => {
    expect((await read([deux])).get(deux)).toMatchObject({ name: `Deux Bsky ${tag}`, name_network: 'bluesky', avatar_url: null })
  })

  it('aucun nom : l’identifiant, dit tel (pseudo@instance, sans https)', async () => {
    expect((await read([pseudo])).get(pseudo)).toMatchObject({ name: `pseudo@${HOST}`, name_is_handle: true, name_network: 'mastodon' })
  })

  it('aucun nom gardé : celui du dictionnaire, et sa photo', async () => {
    expect((await read([dico])).get(dico)).toMatchObject({ name: `Dico ${tag}`, name_network: 'bluesky', avatar_url: 'https://cdn.bsky.app/dico.jpg' })
  })

  it('les comptes liés seulement, avec leur date de liaison', async () => {
    const rows = await queryNetwork<{ network: string; identifier: string; name: string | null }>(
      `SELECT network, identifier, name FROM network.member_identity_accounts($1::uuid[]) ORDER BY linked_at`, [[flora]])
    expect(rows.rows).toEqual([
      { network: 'bluesky', identifier: `flora-${tag}.bsky.social`, name: null },
      { network: 'mastodon', identifier: `marcel@${HOST}`, name: `Marcus ${tag}` },
    ])
  })

  it('étape 3 : un post Bluesky et un post Mastodon de la même personne, sous la même identité', async () => {
    const base = { url: 'https://example.org', text: 't', createdAt: '2026-10-29T10:00:00Z', likes: 0, reposts: 0, replies: 0,
      media: [], actions: { liked: false, reposted: false }, twin: null }
    const posts: FeedNetworkPost[] = [
      { ...base, platform: 'bluesky', uri: `at://${did('fa')}/app.bsky.feed.post/1`, handle: `flora-${tag}.bsky.social`, displayName: null, avatarUrl: null },
      { ...base, platform: 'mastodon', uri: `${INSTANCE}/@marcel/2`, handle: `marcel@${HOST}`, displayName: 'Ancien nom', avatarUrl: null },
      { ...base, platform: 'bluesky', uri: 'at://did:plc:pasunmembre0000000000000/app.bsky.feed.post/3', handle: 'autre.bsky.social', displayName: 'Autre', avatarUrl: null },
    ]
    const shown = withPostIdentities(posts, await postIdentitiesOf('test', posts, 'test'))
    expect(shown.map(post => [post.platform, post.handle, post.displayName, post.avatarUrl])).toEqual([
      ['bluesky', `flora-${tag}.bsky.social`, `Marcus ${tag}`, `${INSTANCE}/marcus.png`],
      ['mastodon', `marcel@${HOST}`, `Marcus ${tag}`, `${INSTANCE}/marcus.png`],
      ['bluesky', 'autre.bsky.social', 'Autre', null],
    ])
    // Par identité (Relations, cartes, recherche, noms de la carte) : la même.
    const identityId = (await fx<{ id: string }>(`SELECT id FROM identity.identities WHERE app_user_id = $1::uuid`, [flora])).rows[0].id
    expect((await memberIdentitiesByIdentityOf('test', [identityId], 'test')).get(identityId)).toMatchObject({ name: `Marcus ${tag}`, separate: false })
  })

  it('le choix des Réglages, puis le compte choisi délié : retour à la règle par défaut', async () => {
    const bsky = await accountRow(flora, 'bluesky')
    await fx(`UPDATE identity.identities SET shown_name_account_id = $2::uuid, shown_photo_account_id = $2::uuid, accounts_separate = true WHERE app_user_id = $1::uuid`, [flora, bsky])
    expect((await read([flora])).get(flora)).toMatchObject({
      name: `flora-${tag}.bsky.social`, name_is_handle: true, name_network: 'bluesky',
      avatar_url: 'https://cdn.bsky.app/flora.jpg', separate: true,
    })

    await fx(`DELETE FROM "next-auth".social_accounts WHERE user_id = $1::uuid AND provider = 'bluesky'`, [flora])
    const chosen = await fx<{ shown_name_account_id: string | null }>(`SELECT shown_name_account_id FROM identity.identities WHERE app_user_id = $1::uuid`, [flora])
    expect(chosen.rows[0].shown_name_account_id).toBeNull()
    expect((await read([flora])).get(flora)).toMatchObject({ name: `Marcus ${tag}`, name_network: 'mastodon', avatar_network: 'mastodon' })
  })

  it('le choix écrit par le rôle de l’app : seulement un compte lié de la personne', async () => {
    const deuxMasto = await accountRow(deux, 'mastodon')
    const ancienX = await accountRow(ancien, 'twitter')
    // Le compte d'un autre membre, une photo X : refusés, rien d'écrit.
    expect(await pgMemberIdentityRepository.saveChoice(pseudo, { nameAccountId: deuxMasto })).toBeNull()
    expect(await pgMemberIdentityRepository.saveChoice(ancien, { photoAccountId: ancienX })).toBeNull()
    // Le nom de son compte Mastodon, puis « séparément » ; chaque écriture rend la valeur d'avant
    // (le journal de « Votre historique », 136, n'écrit qu'un vrai changement).
    expect(await pgMemberIdentityRepository.saveChoice(deux, { nameAccountId: deuxMasto })).toEqual({ before: null })
    expect(await pgMemberIdentityRepository.saveChoice(deux, { nameAccountId: deuxMasto })).toEqual({ before: deuxMasto })
    expect(await pgMemberIdentityRepository.saveChoice(deux, { separate: true })).toEqual({ before: false })
    expect((await read([deux])).get(deux)).toMatchObject({ name: `Deux Masto ${tag}`, name_network: 'mastodon', separate: true })
    const kept = await fx<{ shown_photo_account_id: string | null }>(`SELECT shown_photo_account_id FROM identity.identities WHERE app_user_id = $1::uuid`, [ancien])
    expect(kept.rows[0].shown_photo_account_id).toBeNull()
  })

  it('103 : « Un seul nom pour vos comptes » se note vue une fois (sauté sans 103)', async () => {
    const has = await fx(`SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'identity' AND table_name = 'identities' AND column_name = 'identity_notice_seen_at'`)
    if (has.rowCount === 0) return
    expect(await pgMemberIdentityRepository.noticeSeen(deux)).toBe(false)
    expect(await pgMemberIdentityRepository.markNoticeSeen(deux)).toBe(true)
    expect(await pgMemberIdentityRepository.markNoticeSeen(deux)).toBe(false)
    expect(await pgMemberIdentityRepository.noticeSeen(deux)).toBe(true)
    // Sans identité : rien à montrer.
    expect(await pgMemberIdentityRepository.noticeSeen(randomUUID())).toBe(true)
  })

  it('droits : l’app exécute les deux fonctions', async () => {
    const rights = await fx<{ identity: boolean; accounts: boolean }>(
      `SELECT has_function_privilege('nexus_app_runtime', 'network.member_identity(uuid[])', 'EXECUTE') AS identity,
              has_function_privilege('nexus_app_runtime', 'network.member_identity_accounts(uuid[])', 'EXECUTE') AS accounts`)
    expect(rights.rows[0]).toEqual({ identity: true, accounts: true })
  })
})
