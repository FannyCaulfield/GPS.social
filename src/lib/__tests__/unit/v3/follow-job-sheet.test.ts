import { describe, expect, it } from 'vitest'
import { automaticJobToStop, exceedsBlueskyDailyLimit, exceedsMastodonDailyLimit, failedOutsideOnly, followJobPercent, followJobRemainingMinutes, followJobSheetShown, followJobSummary, remainingHours, resumesToday } from '@/lib/v3/followJobSheet'

describe('la sheet dès le clic (28/12)', () => {
  const base = { open: false, launching: false, closedAtLaunch: false, active: false }

  it('montrée dès que la demande part, avant que l’écran l’ouvre ; rien à suivre : elle se ferme', () => {
    expect(followJobSheetShown({ ...base, launching: true })).toBe(true)
    expect(followJobSheetShown({ ...base, open: true, active: true })).toBe(true)
    expect(followJobSheetShown(base)).toBe(false)
  })

  it('fermée pendant l’envoi : elle ne revient pas sur le job en cours, mais une erreur la rouvre', () => {
    expect(followJobSheetShown({ ...base, launching: true, closedAtLaunch: true })).toBe(false)
    expect(followJobSheetShown({ ...base, open: true, closedAtLaunch: true, active: true })).toBe(false)
    expect(followJobSheetShown({ ...base, open: true, closedAtLaunch: true, active: false })).toBe(true)
  })
})

describe('sheet du job de follow', () => {
  it('résumé : follows par réseau (Bluesky puis Mastodon, réseaux à 0 omis), échecs passagers, définitifs et injoignables (050), attente', () => {
    expect(
      followJobSummary({
        counts: {
          mastodon: { followed: 1, unavailable: 1, unreachable: 5, instance_down: 3, pending: 2 },
          bluesky: { followed: 2, failed_retry: 3, skipped: 4 },
        },
      }),
    ).toEqual({
      followed: 3,
      failedRetry: 3,
      unavailable: 1,
      unreachable: 5,
      instanceDown: 3,
      pending: 2,
      followedByNetwork: [
        { network: 'bluesky', count: 2 },
        { network: 'mastodon', count: 1 },
      ],
    })
  })

  it('compteurs vides → zéros', () => {
    expect(followJobSummary({ counts: {} })).toEqual({ followed: 0, failedRetry: 0, unavailable: 0, unreachable: 0, instanceDown: 0, pending: 0, followedByNetwork: [] })
  })

  it('échec sans faute de notre part : aucun échec passager, au moins un introuvable / injoignable / instance muette', () => {
    expect(failedOutsideOnly(followJobSummary({ counts: { mastodon: { instance_down: 3 } } }))).toBe(true)
    expect(failedOutsideOnly(followJobSummary({ counts: { mastodon: { unreachable: 1 }, bluesky: { unavailable: 2 } } }))).toBe(true)
    expect(failedOutsideOnly(followJobSummary({ counts: { mastodon: { instance_down: 3, failed_retry: 1 } } }))).toBe(false)
    expect(failedOutsideOnly(followJobSummary({ counts: {} }))).toBe(false)
  })

  it('temps restant : le plus long des deux réseaux, Mastodon × 2 s, Bluesky au plafond de 50 / h ; rien sous une minute ni hors cours', () => {
    const running = { state: 'running' as const, resolving: false }
    expect(followJobRemainingMinutes({ ...running, counts: { mastodon: { pending: 419 }, bluesky: { pending: 7 } } })).toBe(14)
    expect(followJobRemainingMinutes({ ...running, counts: { mastodon: { pending: 30 } } })).toBe(1)
    // Bluesky : les 50 premiers partent d'un coup, puis 72 s par follow, sur la première journée seulement.
    expect(followJobRemainingMinutes({ ...running, counts: { mastodon: { pending: 29 }, bluesky: { pending: 50 } } })).toBeNull()
    expect(followJobRemainingMinutes({ ...running, counts: { bluesky: { pending: 100 } } })).toBe(60)
    expect(followJobRemainingMinutes({ ...running, counts: { mastodon: { pending: 29 }, bluesky: { pending: 500 } } })).toBe(420)
    expect(followJobRemainingMinutes({ ...running, resolving: true, counts: { mastodon: { pending: 419 } } })).toBeNull()
    expect(followJobRemainingMinutes({ state: 'paused', resolving: false, counts: { mastodon: { pending: 419 } } })).toBeNull()
  })

  it('limite quotidienne de Mastodon : plus de 400 follows Mastodon dans le job, et il en reste', () => {
    expect(exceedsMastodonDailyLimit({ counts: { mastodon: { followed: 300, pending: 119 } } })).toBe(true)
    expect(exceedsMastodonDailyLimit({ counts: { mastodon: { followed: 300, pending: 100 } } })).toBe(false)
    expect(exceedsMastodonDailyLimit({ counts: { mastodon: { followed: 419 } } })).toBe(false)
    expect(exceedsMastodonDailyLimit({ counts: { bluesky: { pending: 900 } } })).toBe(false)
  })

  it('au-delà de deux heures, le temps restant se dit en heures', () => {
    expect(remainingHours(119)).toBeNull()
    expect(remainingHours(120)).toBe(2)
    expect(remainingHours(420)).toBe(7)
  })

  it('plafond quotidien de Bluesky (le nôtre, 400) : plus de 400 follows Bluesky dans le job, et il en reste', () => {
    expect(exceedsBlueskyDailyLimit({ counts: { bluesky: { followed: 300, pending: 119 } } })).toBe(true)
    expect(exceedsBlueskyDailyLimit({ counts: { bluesky: { followed: 300, pending: 100 } } })).toBe(false)
    expect(exceedsBlueskyDailyLimit({ counts: { bluesky: { followed: 419 } } })).toBe(false)
    expect(exceedsBlueskyDailyLimit({ counts: { mastodon: { pending: 900 } } })).toBe(false)
  })

  it('reprise d\'une pause : aujourd\'hui ou un autre jour (le plafond par jour pause jusqu\'à 24 h)', () => {
    const now = new Date(2026, 11, 18, 10, 0)
    expect(resumesToday(new Date(2026, 11, 18, 23, 59), now)).toBe(true)
    expect(resumesToday(new Date(2026, 11, 19, 9, 0), now)).toBe(false)
  })

  it('avancement : 0..100, indéterminé pendant la préparation ou sans total', () => {
    expect(followJobPercent({ done: 12, total: 40, resolving: false })).toBe(30)
    expect(followJobPercent({ done: 50, total: 40, resolving: false })).toBe(100)
    expect(followJobPercent({ done: 0, total: 40, resolving: true })).toBeUndefined()
    expect(followJobPercent({ done: 0, total: 0, resolving: false })).toBeUndefined()
  })

  it('désactiver la reconnexion automatique : confirmer seulement si SON job tourne (054)', () => {
    const base = { state: 'running' as const, triggeredBy: 'automatic_reconnect' as const, resolving: false, total: 240, done: 28 }
    expect(automaticJobToStop(base)).toEqual({ remaining: 212 })
    expect(automaticJobToStop({ ...base, triggeredBy: 'prospective' })).toEqual({ remaining: 212 })
    expect(automaticJobToStop({ ...base, state: 'paused' })).toEqual({ remaining: 212 })
    // « tout suivre » pas encore préparé : pas de nombre à annoncer.
    expect(automaticJobToStop({ ...base, resolving: true })).toEqual({ remaining: null })
    // Lancé depuis Relations : il continue, rien à confirmer. Fini, inconnu ou absent : rien non plus.
    expect(automaticJobToStop({ ...base, triggeredBy: 'relations' })).toBeNull()
    expect(automaticJobToStop({ ...base, triggeredBy: null })).toBeNull()
    for (const state of ['done', 'partial', 'failed', 'needs_reauth', 'cancelled'] as const) expect(automaticJobToStop({ ...base, state })).toBeNull()
    expect(automaticJobToStop(null)).toBeNull()
  })
})
