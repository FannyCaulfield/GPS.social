import { describe, expect, it } from 'vitest'
import type { ProfileItem } from '@/lib/types/feedAuthor'
import { isUnfollowJobActive, toUnfollowJobView, unfollowJobState } from '@/lib/types/unfollowJob'
import { identityIdFromKey, profileUnfollowTarget, unfollowJobSummary, unfollowNetworksKey } from '@/lib/v3/unfollow'

/** « Ne plus suivre » (U3) : qui a le bouton, ce que la confirmation nomme, ce que la sheet dit. */

const IDENTITY = '00000000-0000-4000-8000-0000000000aa'
const BOTH = { bluesky: true, mastodon: true }

function item(overrides: Partial<ProfileItem> = {}): Pick<ProfileItem, 'relation' | 'accounts' | 'follow'> {
  return {
    relation: null,
    accounts: [
      { network: 'twitter', accountId: '1', handle: 'x', instance: null, followedViaGps: false },
      { network: 'bluesky', accountId: 'did:plc:a', handle: 'a.bsky.social', instance: null, followedViaGps: false },
      { network: 'mastodon', accountId: '2', handle: 'a', instance: 'piaille.fr', followedViaGps: false },
    ],
    follow: null,
    ...overrides,
  }
}

describe('identityIdFromKey', () => {
  it('rend l’identité d’une clé i:, rien pour x: / b: / m:', () => {
    expect(identityIdFromKey(`i:${IDENTITY}`)).toBe(IDENTITY)
    expect(identityIdFromKey('x:123')).toBeNull()
    expect(identityIdFromKey('b:did:plc:a')).toBeNull()
    expect(identityIdFromKey('m:42')).toBeNull()
  })
})

describe('profileUnfollowTarget', () => {
  it('« Suivi » ou « Lien mutuel » (onglet Suivi, archive X comprise) : le bouton, avec les réseaux liés où elle a un compte', () => {
    expect(profileUnfollowTarget(item({ relation: 'following' }), IDENTITY, BOTH)).toEqual({ identityId: IDENTITY, networks: ['bluesky', 'mastodon'] })
    expect(profileUnfollowTarget(item({ relation: 'mutual' }), IDENTITY, { bluesky: true, mastodon: false })).toEqual({ identityId: IDENTITY, networks: ['bluesky'] })
  })

  it('suivie par l’archive X seule, ou sur un réseau que je n’ai pas lié : le bouton, sans réseau', () => {
    const xOnly = item({ relation: 'following', accounts: [{ network: 'twitter', accountId: '1', handle: 'x', instance: null, followedViaGps: false }] })
    expect(profileUnfollowTarget(xOnly, IDENTITY, BOTH)).toEqual({ identityId: IDENTITY, networks: [] })
    expect(profileUnfollowTarget(item({ relation: 'following' }), IDENTITY, { bluesky: false, mastodon: false })).toEqual({ identityId: IDENTITY, networks: [] })
  })

  it('« Vous suit », aucune relation : pas de bouton', () => {
    expect(profileUnfollowTarget(item({ relation: 'follows_you' }), IDENTITY, BOTH)).toBeNull()
    expect(profileUnfollowTarget(item(), IDENTITY, BOTH)).toBeNull()
  })

  it('sans identité : pas de bouton (la base ne retire qu’une identité)', () => {
    expect(profileUnfollowTarget(item({ relation: 'following' }), null, BOTH)).toBeNull()
  })

  it('la carte propose déjà « Suivre » (ligne d’À suivre, « Suivi » au titre de X) : pas de bouton', () => {
    const toFollow = item({
      relation: 'following',
      follow: { identityId: IDENTITY, nodeId: '1', targets: [{ network: 'bluesky', accountId: 'did:plc:a', handle: 'a.bsky.social', instance: null, status: 'available' }] },
    })
    expect(profileUnfollowTarget(toFollow, IDENTITY, BOTH, { offersFollow: true })).toBeNull()
  })

  it('suivie sur un réseau (cible followed, compte suivi via GPS.social) : le bouton, même à côté de « Suivre »', () => {
    const half = item({
      relation: 'following',
      follow: {
        identityId: IDENTITY,
        nodeId: null,
        targets: [
          { network: 'bluesky', accountId: 'did:plc:a', handle: 'a.bsky.social', instance: null, status: 'followed' },
          { network: 'mastodon', accountId: '2', handle: 'a', instance: 'piaille.fr', status: 'available' },
        ],
      },
    })
    expect(profileUnfollowTarget(half, IDENTITY, BOTH, { offersFollow: true })).toEqual({ identityId: IDENTITY, networks: ['bluesky', 'mastodon'] })

    const viaGps = item({ relation: null })
    viaGps.accounts[1] = { ...viaGps.accounts[1], followedViaGps: true }
    expect(profileUnfollowTarget(viaGps, IDENTITY, BOTH, { offersFollow: true })?.identityId).toBe(IDENTITY)
  })
})

describe('unfollowNetworksKey', () => {
  it('none, un réseau, both', () => {
    expect(unfollowNetworksKey([])).toBe('none')
    expect(unfollowNetworksKey(['mastodon'])).toBe('mastodon')
    expect(unfollowNetworksKey(['bluesky', 'mastodon'])).toBe('both')
  })
})

describe('unfollowJobSummary', () => {
  it('« déjà plus suivi » compte comme retiré ; échec passager à part ; lignes en attente comptées', () => {
    expect(unfollowJobSummary({ counts: { bluesky: { unfollowed: 1 }, mastodon: { not_following: 1 } } })).toEqual({ removed: ['bluesky', 'mastodon'], failed: [], pending: 0 })
    expect(unfollowJobSummary({ counts: { bluesky: { unfollowed: 1 }, mastodon: { failed_retry: 1 } } })).toEqual({ removed: ['bluesky'], failed: ['mastodon'], pending: 0 })
    expect(unfollowJobSummary({ counts: { mastodon: { pending: 1 }, bluesky: { skipped: 1 } } })).toEqual({ removed: [], failed: [], pending: 1 })
    expect(unfollowJobSummary({ counts: {} })).toEqual({ removed: [], failed: [], pending: 0 })
  })
})

describe('toUnfollowJobView', () => {
  const base = { jobId: 'j', identityId: IDENTITY, total: 1, done: 0, counts: {}, resumeAt: '2026-10-21T13:00:00.000Z', reauthProvider: 'bluesky' as const }

  it('statuts du worker → états de la sheet ; inconnu = en cours', () => {
    expect(['pending', 'running', 'retrying'].map(unfollowJobState)).toEqual(['running', 'running', 'running'])
    expect(unfollowJobState('success')).toBe('done')
    expect(unfollowJobState('partial')).toBe('partial')
    expect(unfollowJobState('failed')).toBe('failed')
    expect(unfollowJobState('needs_reauth')).toBe('needs_reauth')
    expect(unfollowJobState('paused')).toBe('paused')
    expect(unfollowJobState('cancelled')).toBe('running')
  })

  it('reprise seulement en pause, réseau seulement en reconnexion, code seulement en échec', () => {
    expect(toUnfollowJobView({ ...base, status: 'paused' })).toMatchObject({ resumeAt: base.resumeAt, reauthProvider: null, errorCode: null })
    expect(toUnfollowJobView({ ...base, status: 'needs_reauth' })).toMatchObject({ resumeAt: null, reauthProvider: 'bluesky', errorCode: 'ERR_AUTH_REAUTH_REQUIRED' })
    expect(toUnfollowJobView({ ...base, status: 'failed' })).toMatchObject({ errorCode: 'ERR_JOB_FAILED' })
    expect(toUnfollowJobView({ ...base, status: 'success' })).toMatchObject({ state: 'done', identityId: IDENTITY, finishedAt: null })
  })

  it('en cours et en pause = actif', () => {
    expect(isUnfollowJobActive('running')).toBe(true)
    expect(isUnfollowJobActive('paused')).toBe(true)
    expect(['done', 'partial', 'failed', 'needs_reauth'].some((state) => isUnfollowJobActive(state as any))).toBe(false)
  })
})
