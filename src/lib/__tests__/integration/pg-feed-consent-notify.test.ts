import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { queryConsent } from '@/lib/database'
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository'

/**
 * Migration 057 sur une vraie base : public.handle_newsletter_consent_update() publie les
 * changements du consentement `feed` sur pg_notify('consent_processing').
 *
 * Deux rôles : l'écriture passe par pgConsentRepository.updateConsent, donc par le rôle de
 * l'application et le chemin réel de POST /api/newsletter/request ; la personne de test, l'écoute
 * du canal et le nettoyage passent par TEST_DB_FIXTURE_USER / TEST_DB_FIXTURE_PASSWORD (connexion
 * directe : LISTEN ne traverse pas un pooler).
 *
 * La personne de test n'a aucun compte lié : si une app écoute cette base (beta), elle envoie au
 * service feed une liste de comptes vide, sans effet. Tout est supprimé en fin de fichier.
 * Sauté sans le rôle de fixture ou sans 057 (détectée sur le corps de la fonction).
 *
 * Étendu en F13 (060) : la ligne `default` semée à la création d'un compte et la ligne `sheet` à
 * valeur égale sont notifiées (c'est elle qui rend la valeur effective vraie) ; la ligne `default`
 * ne pose pas `have_seen_newsletter` ; `getFeedConsentState` lit « sheet vue » et l'origine ; une
 * ligne `settings` après la sheet ne fait pas perdre « vue ». Ce bloc est sauté sans 060 (colonne
 * `consent_origin` absente) ; les trois premiers tests, eux, écrivent la colonne depuis F13 et
 * échouent donc sans 060 — c'est voulu : l'app de F13 ne se déploie pas sans la 060.
 */

const fixtureUser = process.env.TEST_DB_FIXTURE_USER
const canRun = process.env.TEST_SKIP_DB !== '1' && !!fixtureUser && (
  await queryConsent<{ ok: boolean }>(
    `SELECT to_regprocedure('public.handle_newsletter_consent_update()') IS NOT NULL
        AND position('057' IN pg_get_functiondef('public.handle_newsletter_consent_update()'::regprocedure)) > 0 AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const has060 = canRun && (
  await queryConsent<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'consent' AND table_name = 'newsletter_consents' AND column_name = 'consent_origin'
     ) AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

// 131 : getFeedConsentState lit "next-auth".users.feed_notice_seen_at — le bloc 060 en dépend aussi.
const has131 = canRun && (
  await queryConsent<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'next-auth' AND table_name = 'users' AND column_name = 'feed_notice_seen_at'
     ) AS ok`
  ).catch(() => ({ rows: [{ ok: false }] }))
).rows[0]?.ok === true

const alice = randomUUID()
const bob = randomUUID()
let fixture: Client
const received: Array<Record<string, any>> = []

async function waitFor(predicate: () => boolean, timeoutMs = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error(`Aucune notification attendue en ${timeoutMs} ms`)
}

const mine = () => received.filter(n => n.user_id === alice)

describe.skipIf(!canRun)('057 : le consentement feed est notifié sur consent_processing', () => {
  beforeAll(async () => {
    fixture = new Client({
      host: process.env.POSTGRES_DIRECT_HOST || process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_DIRECT_PORT || process.env.POSTGRES_PORT || '5432'),
      database: process.env.POSTGRES_DB || 'nexus',
      user: fixtureUser,
      password: process.env.TEST_DB_FIXTURE_PASSWORD,
    })
    await fixture.connect()
    fixture.on('notification', message => {
      if (message.channel !== 'consent_processing' || !message.payload) return
      try {
        received.push(JSON.parse(message.payload))
      } catch {
        // Charge illisible : pas la nôtre.
      }
    })
    await fixture.query('LISTEN consent_processing')
    await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid), ($2::uuid)`, [alice, bob])
  })

  afterAll(async () => {
    const cleanup: Array<[string, unknown[]]> = [
      [`DELETE FROM consent.newsletter_consents WHERE user_id = ANY($1::uuid[])`, [[alice, bob]]],
      [`DELETE FROM "next-auth".users WHERE id = ANY($1::uuid[])`, [[alice, bob]]],
    ]
    const failures: unknown[] = []
    for (const [text, params] of cleanup) {
      await fixture.query(text, params).catch(error => failures.push(error))
    }
    await fixture.end()
    if (failures.length > 0) throw failures[0]
  })

  it('accorder : une notification feed = true, sans handle', async () => {
    await pgConsentRepository.updateConsent(alice, 'feed', true, { user_agent: 'it-057' })
    await waitFor(() => mine().length >= 1)
    const [first] = mine()
    expect(first).toMatchObject({ user_id: alice, consent_type: 'feed', consent_value: true, handle: null })
    expect(first.metadata).toMatchObject({ userAgent: 'it-057' })
  })

  it('retirer : une notification feed = false ; l’ancienne ligne reste archivée, inactive', async () => {
    await pgConsentRepository.updateConsent(alice, 'feed', false, { user_agent: 'it-057' })
    await waitFor(() => mine().length >= 2)
    expect(mine()[1]).toMatchObject({ consent_type: 'feed', consent_value: false })

    const rows = await fixture.query<{ consent_value: boolean; is_active: boolean }>(
      `SELECT consent_value, is_active FROM consent.newsletter_consents
       WHERE user_id = $1::uuid AND consent_type = 'feed' ORDER BY is_active, consent_timestamp`,
      [alice]
    )
    expect(rows.rows).toEqual([
      { consent_value: true, is_active: false },
      { consent_value: false, is_active: true },
    ])
    expect(await pgConsentRepository.getUserActiveConsents(alice)).toMatchObject({ feed: false })
  })

  it('un type non notifié ne publie toujours rien', async () => {
    const before = mine().length
    await pgConsentRepository.updateConsent(alice, 'research_participation', true, { user_agent: 'it-057' })
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(mine().length).toBe(before)
  })

  describe.skipIf(!has060 || !has131)('060 : origine, sheet vue, ligne default (F13)', () => {
    const bobs = () => received.filter(n => n.user_id === bob)
    const haveSeenNewsletter = async () =>
      (await fixture.query<{ have_seen_newsletter: boolean }>(`SELECT have_seen_newsletter FROM "next-auth".users WHERE id = $1::uuid`, [bob])).rows[0]?.have_seen_newsletter

    it('sans ligne : value et origin indéfinis, sheet jamais vue', async () => {
      expect(await pgConsentRepository.getFeedConsentState(bob)).toEqual({ value: undefined, origin: undefined, seenAt: null })
    })

    it('la ligne default (création du compte) est notifiée, sans poser have_seen_newsletter', async () => {
      expect(await haveSeenNewsletter()).toBe(false)
      await pgConsentRepository.updateConsent(bob, 'feed', true, undefined, { origin: 'default', markNewsletterSeen: false })
      await waitFor(() => bobs().length >= 1)
      expect(bobs()[0]).toMatchObject({ consent_type: 'feed', consent_value: true, metadata: { userAgent: null, ip: null } })
      expect(await haveSeenNewsletter()).toBe(false)
      const state = await pgConsentRepository.getFeedConsentState(bob)
      expect(state).toEqual({ value: true, origin: 'default', seenAt: null })
    })

    it('« Continuer » à valeur égale : une ligne sheet, notifiée quand même ; sheet vue', async () => {
      await pgConsentRepository.updateConsent(bob, 'feed', true, { user_agent: 'it-060' }, { origin: 'sheet' })
      await waitFor(() => bobs().length >= 2)
      expect(bobs()[1]).toMatchObject({ consent_type: 'feed', consent_value: true, old_consent_value: null, metadata: { userAgent: 'it-060' } })
      const state = await pgConsentRepository.getFeedConsentState(bob)
      expect(state.origin).toBe('sheet')
      expect(state.value).toBe(true)
      expect(state.seenAt).not.toBeNull()
      // Une écriture ordinaire pose have_seen_newsletter (comportement d'avant F13, inchangé).
      expect(await haveSeenNewsletter()).toBe(true)
    })

    it('les Réglages après la sheet : origine settings, « vue » reste vraie, à sa date', async () => {
      const seenBefore = (await pgConsentRepository.getFeedConsentState(bob)).seenAt
      await pgConsentRepository.updateConsent(bob, 'feed', false, { user_agent: 'it-060' }, { origin: 'settings' })
      await waitFor(() => bobs().length >= 3)
      expect(bobs()[2]).toMatchObject({ consent_type: 'feed', consent_value: false })
      const state = await pgConsentRepository.getFeedConsentState(bob)
      expect(state).toEqual({ value: false, origin: 'settings', seenAt: seenBefore })

      const rows = await fixture.query<{ consent_origin: string; consent_value: boolean; is_active: boolean }>(
        `SELECT consent_origin, consent_value, is_active FROM consent.newsletter_consents
         WHERE user_id = $1::uuid AND consent_type = 'feed' ORDER BY consent_timestamp, created_at`,
        [bob]
      )
      expect(rows.rows).toEqual([
        { consent_origin: 'default', consent_value: true, is_active: false },
        { consent_origin: 'sheet', consent_value: true, is_active: false },
        { consent_origin: 'settings', consent_value: false, is_active: true },
      ])
    })

    it('la date envoyée au service est celle de la ligne active (le geste le plus récent gagne)', async () => {
      const active = await fixture.query<{ consent_timestamp: Date }>(
        `SELECT consent_timestamp FROM consent.newsletter_consents
         WHERE user_id = $1::uuid AND consent_type = 'feed' AND is_active`,
        [bob]
      )
      expect(await pgConsentRepository.getActiveFeedConsentTimestamp(bob)).toBe(active.rows[0].consent_timestamp.toISOString())
      expect(await pgConsentRepository.getActiveFeedConsentTimestamp('00000000-0000-4000-8000-000000000000')).toBeNull()
    })

    it('une origine hors liste est refusée par la contrainte', async () => {
      await expect(
        fixture.query(`INSERT INTO consent.newsletter_consents (user_id, consent_type, consent_value, is_active, consent_origin) VALUES ($1::uuid, 'feed', true, false, 'onboarding')`, [bob])
      ).rejects.toMatchObject({ code: '23514' })
    })
  })

  describe.skipIf(!has060 || !has131)('131 : la sheet d’information vue, sans consentement', () => {
    it('la date de vue seule : seenAt posé, aucune ligne feed', async () => {
      const carol = randomUUID()
      await fixture.query(`INSERT INTO "next-auth".users (id) VALUES ($1::uuid)`, [carol])
      try {
        expect((await pgConsentRepository.getFeedConsentState(carol)).seenAt).toBeNull()
        await pgConsentRepository.markFeedNoticeSeen(carol)
        const state = await pgConsentRepository.getFeedConsentState(carol)
        expect(state.seenAt).not.toBeNull()
        expect(state.value).toBeUndefined()
        const rows = await fixture.query(
          `SELECT 1 FROM consent.newsletter_consents WHERE user_id = $1::uuid AND consent_type = 'feed'`, [carol])
        expect(rows.rowCount).toBe(0)
        // Posée une fois : un deuxième appel ne la déplace pas.
        await pgConsentRepository.markFeedNoticeSeen(carol)
        expect((await pgConsentRepository.getFeedConsentState(carol)).seenAt).toBe(state.seenAt)
      } finally {
        await fixture.query(`DELETE FROM "next-auth".users WHERE id = $1::uuid`, [carol])
      }
    })
  })
})
