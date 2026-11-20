import { afterEach, describe, expect, it, vi } from 'vitest'
import { postNewsletterConsents } from '@/lib/services/newsletterService'
import { consentAfterWrite, feedConsentStep, shouldAskFeedConsent } from '@/lib/v3/feedConsent'
import {
  effectiveFeedConsent,
  feedSheetAudience,
  feedSheetSeen,
  initialFeedToggle,
  isNewMember,
  shouldShowFeedConsentSheet,
  FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS,
} from '@/lib/consent/feedConsentPolicy'
import { ConsentOriginSchema, ConsentTypeSchema, NewsletterRequestSchema } from '@/lib/validation/schemas'

/**
 * Consentement `feed` (Feeds v3, F1) côté navigateur et schéma de la route des consentements.
 * Entièrement mocké (`TEST_SKIP_DB=1`).
 */

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('schéma de POST /api/newsletter/request', () => {
  it('accepte le type feed, seul ou dans un tableau', () => {
    expect(ConsentTypeSchema.safeParse('feed').success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed', value: true }).success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'feed', value: false }] }).success).toBe(true)
  })

  it('refuse toujours un type inconnu', () => {
    expect(ConsentTypeSchema.safeParse('feeds').success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed_consent', value: true }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'inconnu', value: true }] }).success).toBe(false)
  })

  it('refuse une valeur qui n’est pas un booléen', () => {
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'feed', value: 'true' }] }).success).toBe(false)
  })

  it('F13 : origin accepté (sheet, settings) dans les deux formats, facultatif', () => {
    expect(ConsentOriginSchema.safeParse('sheet').success).toBe(true)
    expect(ConsentOriginSchema.safeParse('settings').success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed', value: true, origin: 'sheet' }).success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'feed', value: false, origin: 'settings' }] }).success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'feed', value: false }] }).success).toBe(true)
  })

  it('F13 : origin refusé — default ne vient jamais du navigateur, ni autre chose', () => {
    expect(ConsentOriginSchema.safeParse('default').success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed', value: true, origin: 'default' }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ consents: [{ type: 'feed', value: true, origin: 'onboarding' }] }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ type: 'feed', value: true, origin: '' }).success).toBe(false)
  })

  it('la sheet d’information vue (131) : { feedNoticeSeen: true } seulement', () => {
    expect(NewsletterRequestSchema.safeParse({ feedNoticeSeen: true }).success).toBe(true)
    expect(NewsletterRequestSchema.safeParse({ feedNoticeSeen: false }).success).toBe(false)
    expect(NewsletterRequestSchema.safeParse({ feedNoticeSeen: 'true' }).success).toBe(false)
  })
})

/**
 * Politique F13 (standard RGPD du 08/10). La table de `effectiveFeedConsent` est reprise telle
 * quelle côté worker (`feedIngest/payload.test.ts`, « valeur effective ») : garder les deux alignées.
 */
describe('politique : sheet d’information vue, valeur effective (partage par défaut), nouveau membre', () => {
  const SEEN = '2026-10-09T10:00:00.000Z'

  it('la sheet est vue dès qu’elle a été vue ou que la personne a répondu (seenAt posé)', () => {
    expect(feedSheetSeen({ seenAt: null })).toBe(false)
    expect(feedSheetSeen({ seenAt: SEEN })).toBe(true)
    expect(shouldShowFeedConsentSheet({ seenAt: null })).toBe(true)
    expect(shouldShowFeedConsentSheet({ seenAt: SEEN })).toBe(false)
  })

  it('valeur effective = la ligne active n’est pas un « non » — partage par défaut, 10/11 (même table que le worker et la 131)', () => {
    // aucune ligne
    expect(effectiveFeedConsent({ value: undefined })).toBe(true)
    // default true (sheet vue ou non : ça ne compte plus)
    expect(effectiveFeedConsent({ value: true })).toBe(true)
    // sheet true ; sheet false puis settings true ; settings true
    expect(effectiveFeedConsent({ value: true })).toBe(true)
    // sheet false ; sheet true puis settings false ; settings false
    expect(effectiveFeedConsent({ value: false })).toBe(false)
  })

  it('interrupteur prépositionné sur la valeur effective : on sans ligne, off après un « non »', () => {
    expect(initialFeedToggle({ value: true })).toBe(true)
    expect(initialFeedToggle({ value: false })).toBe(false)
    expect(initialFeedToggle({ value: undefined })).toBe(true)
    expect(FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS).toBe(true)
  })

  it('public de la sheet : nouveau membre = ligne default, sinon ancien', () => {
    expect(feedSheetAudience({ origin: 'default' })).toBe('new')
    expect(feedSheetAudience({ origin: 'settings' })).toBe('existing')
    expect(feedSheetAudience({ origin: undefined })).toBe('existing')
  })

  it('nouveau membre = created_at strictement postérieur à la date de déploiement ; sans date, personne', () => {
    const since = '2026-10-15T08:00:00+02:00'
    expect(isNewMember('2026-10-15T08:00:01+02:00', since)).toBe(true)
    expect(isNewMember(new Date('2026-11-01T00:00:00Z'), since)).toBe(true)
    expect(isNewMember('2026-10-15T08:00:00+02:00', since)).toBe(false)
    expect(isNewMember('2026-09-01T00:00:00Z', since)).toBe(false)
    expect(isNewMember('2026-11-01T00:00:00Z', null)).toBe(false)
    expect(isNewMember(null, since)).toBe(false)
    expect(isNewMember('pas une date', since)).toBe(false)
    expect(isNewMember('2026-11-01T00:00:00Z', 'pas une date')).toBe(false)
  })
})

describe('règles de l’interrupteur et de la sheet', () => {
  it('activer est direct, retirer passe par la confirmation', () => {
    expect(feedConsentStep(true)).toBe('apply')
    expect(feedConsentStep(false)).toBe('confirm')
  })

  it('la sheet s’ouvre tant qu’elle n’a pas été vue, une fois les consentements lus, avec un compte Bluesky ou Mastodon', () => {
    const base = { loaded: true, seenAt: null, dismissed: false, hasPostingAccount: true }
    expect(shouldAskFeedConsent(base)).toBe(true)
    // Pas encore lus (ou lecture en échec) : on ne sait pas, on ne demande pas.
    expect(shouldAskFeedConsent({ ...base, loaded: false })).toBe(false)
    // Vue (ou déjà répondu) : plus jamais, quelle que soit la valeur.
    expect(shouldAskFeedConsent({ ...base, seenAt: '2026-10-09T10:00:00.000Z' })).toBe(false)
    // Fermée sans « Continuer » : plus pendant cette visite.
    expect(shouldAskFeedConsent({ ...base, dismissed: true })).toBe(false)
    // Ni Bluesky ni Mastodon (archive X seule) : aucun post à partager, pas de sheet (10/11).
    expect(shouldAskFeedConsent({ ...base, hasPostingAccount: false })).toBe(false)
  })

  it('erreur → retour à la valeur d’avant, « jamais répondu » compris', () => {
    expect(consentAfterWrite(true, false, true)).toBe(false)
    expect(consentAfterWrite(false, true, true)).toBe(true)
    expect(consentAfterWrite(true, false, false)).toBe(true)
    expect(consentAfterWrite(false, true, false)).toBe(false)
    // Refus en échec depuis la sheet de demande : on ne passe pas à « accepté ».
    expect(consentAfterWrite(undefined, false, false)).toBeUndefined()
    expect(consentAfterWrite(undefined, true, false)).toBeUndefined()
  })
})

describe('écriture du consentement feed', () => {
  it('part sur la route des consentements, sans email inventé', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await postNewsletterConsents([{ type: 'feed', value: true }])).toEqual({ ok: true })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/newsletter/request')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ consents: [{ type: 'feed', value: true }] })
  })

  it('F13 : l’origine sheet part avec le consentement', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await postNewsletterConsents([{ type: 'feed', value: false, origin: 'sheet' }])).toEqual({ ok: true })
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ consents: [{ type: 'feed', value: false, origin: 'sheet' }] })
  })

  it('rend le code de la route en cas d’échec', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'x', code: 'ERR_SRV_RATE_LIMITED' })))
    const result = await postNewsletterConsents([{ type: 'feed', value: false }])
    expect(result.ok).toBe(false)
  })

  it('réseau coupé → ERR_NET_OFFLINE', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await postNewsletterConsents([{ type: 'feed', value: false }])).toEqual({ ok: false, code: 'ERR_NET_OFFLINE' })
  })
})

describe('textes de la sheet de demande (F15, C3)', () => {
  it('fr et en ont les mêmes clés, et disent ce qui est exclu et la règle Mastodon', async () => {
    type Messages = { v3App: { feedConsent: Record<string, string> } }
    const fr = ((await import('../../../../../messages/fr.json')).default as unknown as Messages).v3App.feedConsent
    const en = ((await import('../../../../../messages/en.json')).default as unknown as Messages).v3App.feedConsent
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort())
    for (const text of [fr.excluded, en.excluded]) {
      expect(text).toMatch(/Bluesky/)
      expect(text).toMatch(/Mastodon/)
    }
    expect(fr.excluded).toMatch(/réponses/)
    expect(fr.excluded).toMatch(/sensibles/)
    expect(en.excluded).toMatch(/replies/)
    expect(en.excluded).toMatch(/sensitive/)
  })
})
