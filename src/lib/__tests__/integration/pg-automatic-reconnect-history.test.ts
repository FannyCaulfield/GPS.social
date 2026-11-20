import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository'

/**
 * La reconnexion automatique dans l'historique des consentements, sur une
 * vraie base : `pgConsentRepository.setAutomaticReconnect`, le chemin réel de
 * POST /api/users/automatic-reconnect, par le rôle de l'application. Aucune migration : la colonne
 * `consent_type` est libre (varchar), `consent_origin` vient de 060.
 *
 * La personne de test et le nettoyage passent par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD.
 * Le trigger de consent.newsletter_consents ne réagit pas au type `automatic_reconnect` (057) : rien
 * ne part au service feed ni au worker. Tout est supprimé en fin de fichier. Sauté sans le rôle de
 * fixture (et avec TEST_SKIP_DB=1).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

const alice = randomUUID()
let fixture: Client

type Row = { consent_value: boolean; is_active: boolean; consent_origin: string; ip_address: string | null; user_agent: string | null }

async function history(): Promise<Row[]> {
  const rows = await fixture.query<Row>(
    `SELECT consent_value, is_active, consent_origin, host(ip_address) AS ip_address, user_agent
     FROM consent.newsletter_consents
     WHERE user_id = $1::uuid AND consent_type = 'automatic_reconnect'
     ORDER BY consent_timestamp, created_at`,
    [alice]
  )
  return rows.rows
}

async function stored(): Promise<boolean> {
  const rows = await fixture.query<{ automatic_reconnect: boolean }>(
    `SELECT automatic_reconnect FROM "next-auth".users WHERE id = $1::uuid`,
    [alice]
  )
  return rows.rows[0].automatic_reconnect
}

describe.skipIf(!canRun)('reconnexion automatique : la valeur et sa ligne d’historique, ensemble', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [alice])
  })

  afterAll(async () => {
    const failures: unknown[] = []
    for (const text of [
      `DELETE FROM consent.newsletter_consents WHERE user_id = $1::uuid`,
      `DELETE FROM "next-auth".users WHERE id = $1::uuid`,
    ]) {
      await fixture.query(text, [alice]).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('activer puis désactiver : deux lignes, une seule active, la valeur de users suit', async () => {
    expect(await stored()).toBe(false)

    expect(await pgConsentRepository.setAutomaticReconnect(alice, true, { ip_address: '203.0.113.7', user_agent: 'it-autoreconnect' }))
      .toEqual({ changed: true })
    expect(await stored()).toBe(true)

    expect(await pgConsentRepository.setAutomaticReconnect(alice, false, { ip_address: null, user_agent: null }))
      .toEqual({ changed: true })
    expect(await stored()).toBe(false)

    expect(await history()).toEqual([
      { consent_value: true, is_active: false, consent_origin: 'settings', ip_address: '203.0.113.7', user_agent: 'it-autoreconnect' },
      { consent_value: false, is_active: true, consent_origin: 'settings', ip_address: null, user_agent: null },
    ])
    expect(await pgConsentRepository.getUserActiveConsents(alice)).toMatchObject({ automatic_reconnect: false })
  })

  it('la même valeur renvoyée : aucune ligne de plus', async () => {
    expect(await pgConsentRepository.setAutomaticReconnect(alice, false, { ip_address: null, user_agent: null }))
      .toEqual({ changed: false })
    expect(await history()).toHaveLength(2)
  })

  it('deux bascules simultanées : chacune sa ligne, toujours une seule active, cohérente avec users', async () => {
    await Promise.all([
      pgConsentRepository.setAutomaticReconnect(alice, true, { ip_address: null, user_agent: 'a' }),
      pgConsentRepository.setAutomaticReconnect(alice, true, { ip_address: null, user_agent: 'b' }),
    ])
    const rows = await history()
    expect(rows).toHaveLength(3)
    expect(rows.filter(row => row.is_active)).toEqual([expect.objectContaining({ consent_value: true })])
    expect(await stored()).toBe(true)
  })

  it('personne inconnue : erreur, rien d’écrit', async () => {
    const ghost = randomUUID()
    await expect(pgConsentRepository.setAutomaticReconnect(ghost, true, { ip_address: null, user_agent: null })).rejects.toThrow('User not found')
    const rows = await fixture.query(`SELECT 1 FROM consent.newsletter_consents WHERE user_id = $1::uuid`, [ghost])
    expect(rows.rowCount).toBe(0)
  })
})
