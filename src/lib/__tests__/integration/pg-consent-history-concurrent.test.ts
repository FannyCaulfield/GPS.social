import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository'

/**
 * V3-17, sur une vraie base : deux écritures du même consentement en même temps
 * (`pgConsentRepository.updateConsent`, le chemin de POST /api/newsletter/request) donnent deux
 * lignes d'historique et une seule active — avant le verrou, la seconde réécrivait la première sur
 * place (`ON CONFLICT … DO UPDATE`). Type `email_newsletter` : le trigger de 057 ne réagit qu'à
 * `feed`, rien ne part au service feed ni au worker. Aucune migration.
 *
 * Personne de test et nettoyage : TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD. Tout est
 * supprimé en fin de fichier. Sauté sans le rôle de fixture (et avec TEST_SKIP_DB=1).
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser

const alice = randomUUID()
let fixture: Client
let connected = false

type Row = { consent_value: boolean; is_active: boolean }

async function history(): Promise<Row[]> {
  const rows = await fixture.query<Row>(
    `SELECT consent_value, is_active
     FROM consent.newsletter_consents
     WHERE user_id = $1::uuid AND consent_type = 'email_newsletter'
     ORDER BY consent_timestamp, created_at, id`,
    [alice]
  )
  return rows.rows
}

describe.skipIf(!canRun)('consentements simultanés du même type : chacun sa ligne d’historique', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    connected = true
    await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [alice])
  })

  afterAll(async () => {
    // Connexion refusée (mauvais mot de passe) : rien n'a été écrit, rien à nettoyer.
    if (!connected) return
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

  it('deux écritures lancées ensemble : deux lignes, une seule active', async () => {
    await Promise.all([
      pgConsentRepository.updateConsent(alice, 'email_newsletter', true, { user_agent: 'it-consent-a' }, { markNewsletterSeen: false }),
      pgConsentRepository.updateConsent(alice, 'email_newsletter', false, { user_agent: 'it-consent-b' }, { markNewsletterSeen: false }),
    ])
    const rows = await history()
    expect(rows).toHaveLength(2)
    expect(rows.filter(row => row.is_active)).toHaveLength(1)
    expect(new Set(rows.map(row => row.consent_value))).toEqual(new Set([true, false]))
  })

  it('une troisième écriture : trois lignes, la dernière seule active', async () => {
    await pgConsentRepository.updateConsent(alice, 'email_newsletter', true, undefined, { markNewsletterSeen: false })
    const rows = await history()
    expect(rows).toHaveLength(3)
    expect(rows.filter(row => row.is_active)).toEqual([{ consent_value: true, is_active: true }])
  })
})
