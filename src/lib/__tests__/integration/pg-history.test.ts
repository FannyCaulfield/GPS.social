import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryNetwork } from '@/lib/database'
import { pgHistoryRepository } from '@/lib/repositories/network/pg-history-repository'

/**
 * « Votre historique » (H1) sur une vraie base : la requête de la page, par le rôle de
 * l'application (ses droits sont ainsi vérifiés, 137 comprise), sur une personne de test écrite
 * par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Sauté sans le rôle de fixture, sans 136
 * (journal) ou sans 137 (lecture des jobs). Écrit le 13/11/2026, pas lancé (pas de base locale).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryNetwork<{ ok: boolean }>(
    `SELECT to_regclass('network.member_history') IS NOT NULL AND has_table_privilege('jobs.follow_jobs', 'SELECT') AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const me = randomUUID()
const other = randomUUID()
const ALL = ['consents', 'follows', 'posts', 'accounts', 'reports'] as const
let fixture: Client
let job: string

describe.skipIf(!canRun)('« Votre historique » : la page sur vraie base', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid)`, [me, other])
    const q = (sql: string, params: unknown[]) => fixture.query(sql, params)

    // Consentements : une valeur semée (cachée), un geste, et ce que le déclencheur 032 dérive (caché).
    await q(`INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin, created_at) VALUES ($1, 'feed', true, false, 'default', now() - interval '3 days')`, [me])
    await q(`INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin, user_agent, ip_address, created_at) VALUES ($1, 'feed', false, true, 'settings', 'Firefox/128.0 (Macintosh)', '1.2.3.4', now() - interval '2 days')`, [me])
    await q(`INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin, created_at) VALUES ($1, 'personalized_support', false, true, 'settings', '2026-11-01T10:00:00Z')`, [me])
    await q(`INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin, created_at) VALUES ($1, 'bluesky_dm', false, true, 'settings', '2026-11-01T10:00:00Z')`, [me])

    // Un job de suivi de la reconnexion automatique (deux cibles), et la même cible dans l'archive.
    job = (await q(`INSERT INTO jobs.follow_jobs (user_id, status, triggered_by) VALUES ($1, 'partial', 'automatic_reconnect') RETURNING id`, [me])).rows[0].id
    await q(`INSERT INTO jobs.follow_job_items (job_id, user_id, node_id, network, target_handle, status) VALUES ($1, $2, 101, 'bluesky', 'a.bsky.social', 'followed'), ($1, $2, 102, 'bluesky', 'b.bsky.social', 'unavailable')`, [job, me])
    await q(`INSERT INTO network.sources_targets (source_id, node_id, bluesky_handle, has_follow_bluesky, followed_at_bluesky) VALUES ($1, 101, 'a.bsky.social', true, now() - interval '1 day'), ($1, 103, 'c.bsky.social', true, '2026-06-03T10:00:00Z')`, [me])

    // Le journal (136), un signalement, l'activité d'une autre personne.
    await q(`INSERT INTO network.member_history (user_id, kind, platform, uri, url, author) VALUES ($1, 'like', 'bluesky', 'at://did:plc:x/app.bsky.feed.post/1', 'https://bsky.app/profile/x/post/1', 'x.bsky.social')`, [me])
    await q(`INSERT INTO network.feed_reports (reporter_user_id, platform, uri, post_url, author, reason, status, handled_action) VALUES ($1, 'mastodon', 'https://m.fr/@x/1', 'https://m.fr/@x/1', 'x@m.fr', 'spam', 'handled', 'suspended')`, [me])
    await q(`INSERT INTO network.member_history (user_id, kind, platform) VALUES ($1, 'repost', 'mastodon')`, [other])
  })

  afterAll(async () => {
    const failures: unknown[] = []
    for (const sql of [
      `DELETE FROM network.feed_reports WHERE reporter_user_id = ANY($1::uuid[])`,
      `DELETE FROM network.sources_targets WHERE source_id = ANY($1::uuid[])`,
      `DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`,
      `DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`,
    ]) {
      await fixture.query(sql, [[me, other]]).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('rend les gestes de la personne, du plus récent au plus ancien, sans les lignes semées ni dérivées', async () => {
    const page = await pgHistoryRepository.page(me, [...ALL], 50, null)

    const types = page.map(row => row.type)
    expect(types).toEqual(expect.arrayContaining(['consent', 'follow_job', 'legacy_follow', 'journal', 'report']))
    const consents = page.filter(row => row.type === 'consent').map(row => row.data.consent)
    expect(consents).toEqual(['feed', 'personalized_support'])
    expect(page.map(row => row.at)).toEqual([...page.map(row => row.at)].sort().reverse())
    expect(JSON.stringify(page)).not.toMatch(/1\.2\.3\.4|suspended/)
    expect(page.some(row => row.type === 'journal' && row.data.kind === 'repost')).toBe(false)
  })

  it('un suivi déjà compté par un job du v3 n’est pas repris des suivis d’avant', async () => {
    const legacy = (await pgHistoryRepository.page(me, ['follows'], 50, null)).filter(row => row.type === 'legacy_follow')
    expect(legacy.map(row => row.data)).toEqual([{ network: 'bluesky', day: '2026-06-03', count: 1 }])
    const accounts = await pgHistoryRepository.legacyAccounts(me, 'bluesky', '2026-06-03', 10, null)
    expect(accounts.map(row => row.handle)).toEqual(['c.bsky.social'])
  })

  it('le curseur reprend juste après la dernière ligne, sans saut ni doublon', async () => {
    const all = await pgHistoryRepository.page(me, [...ALL], 50, null)
    const first = await pgHistoryRepository.page(me, [...ALL], 2, null)
    const rest = await pgHistoryRepository.page(me, [...ALL], 50, { at: first[1].at, key: first[1].key })
    expect([...first, ...rest].map(row => row.key)).toEqual(all.map(row => row.key))
  })

  it('un job : ses comptes pour la personne, rien pour une autre', async () => {
    const accounts = await pgHistoryRepository.jobAccounts(me, job, 10, null)
    expect(accounts?.map(row => [row.handle, row.status, row.error_code])).toEqual([['a.bsky.social', 'followed', null], ['b.bsky.social', 'unavailable', null]])
    expect(await pgHistoryRepository.jobAccounts(other, job, 10, null)).toBeNull()
  })
})
