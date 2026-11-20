import { describe, expect, it } from 'vitest'
import { followJobState, toFollowJobView, type FollowJobEventData } from '@/lib/types/followJob'

function event(overrides: Partial<FollowJobEventData> = {}): FollowJobEventData {
  return {
    jobId: 'job-1', status: 'running', total: 10, done: 4,
    counts: { bluesky: { followed: 4, pending: 6 } },
    resumeAt: null, reauthProvider: null, resolving: false,
    ...overrides,
  }
}

describe('état de la sheet « C’est fait ! »', () => {
  it('statut du job → état de la sheet', () => {
    expect(followJobState('pending')).toBe('running')
    expect(followJobState('running')).toBe('running')
    expect(followJobState('retrying')).toBe('running')
    expect(followJobState('paused')).toBe('paused')
    expect(followJobState('success')).toBe('done')
    expect(followJobState('partial')).toBe('partial')
    expect(followJobState('failed')).toBe('failed')
    // 054 (30/09) : arrêté par la désactivation de la reconnexion automatique — un état à part, pas un échec.
    expect(followJobState('cancelled')).toBe('cancelled')
    expect(followJobState('needs_reauth')).toBe('needs_reauth')
    expect(followJobState('inconnu')).toBe('running')
  })

  it('en cours : n / total, aucun code', () => {
    expect(toFollowJobView(event())).toEqual({
      jobId: 'job-1', state: 'running', total: 10, done: 4, resolving: false,
      counts: { bluesky: { followed: 4, pending: 6 } },
      resumeAt: null, reauthProvider: null, errorCode: null, triggeredBy: null, finishedAt: null,
    })
  })

  it('arrêté : aucun code ; qui a lancé le job, quand l’événement le dit', () => {
    expect(toFollowJobView(event({ status: 'cancelled' }))).toMatchObject({ state: 'cancelled', errorCode: null })
    expect(toFollowJobView(event({ triggeredBy: 'automatic_reconnect' })).triggeredBy).toBe('automatic_reconnect')
    expect(toFollowJobView(event({ triggeredBy: 'autre' })).triggeredBy).toBeNull()
  })

  it('en pause : heure de reprise ; ailleurs elle est effacée', () => {
    expect(toFollowJobView(event({ status: 'paused', resumeAt: '2026-09-29T14:00:00.000Z' })).resumeAt).toBe('2026-09-29T14:00:00.000Z')
    expect(toFollowJobView(event({ status: 'running', resumeAt: '2026-09-29T14:00:00.000Z' })).resumeAt).toBeNull()
  })

  it('reconnexion requise : réseau et code', () => {
    const view = toFollowJobView(event({ status: 'needs_reauth', reauthProvider: 'bluesky' }))
    expect(view).toMatchObject({ state: 'needs_reauth', reauthProvider: 'bluesky', errorCode: 'ERR_AUTH_REAUTH_REQUIRED' })
    expect(toFollowJobView(event({ status: 'success', reauthProvider: 'bluesky' })).reauthProvider).toBeNull()
  })

  it('échec : ERR_JOB_FAILED, jamais le message du worker', () => {
    const view = toFollowJobView(event({ status: 'failed' }))
    expect(view.errorCode).toBe('ERR_JOB_FAILED')
    expect(Object.keys(view).sort()).toEqual(['counts', 'done', 'errorCode', 'finishedAt', 'jobId', 'reauthProvider', 'resolving', 'resumeAt', 'state', 'total', 'triggeredBy'])
  })
})
