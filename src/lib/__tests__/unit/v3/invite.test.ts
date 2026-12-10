import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en.json'
import fr from '../../../../../messages/fr.json'
import { blueskyLength, mastodonLength } from '@/lib/v3/feedCompose'
import {
  EMPTY_INVITE_STATE,
  INVITE_LINK,
  inviteAltKey,
  inviteBannerVisible,
  inviteFoundShown,
  invitePostKey,
  inviteScopeFor,
  inviteShortName,
  inviteTabsOf,
  isInvitationArrival,
  linkedInShareUrl,
  parseInviteState,
  pickInviteSubs,
  withInviteTabsSeen,
  withoutInvitationParam,
  xShareUrl,
  type InviteDeviceState,
} from '@/lib/v3/invite'
import { umamiEventNames } from '@/lib/v3/umami'

/** Inviter son réseau (10/12/2026) : le chiffre, le choix du texte, la règle du bandeau, les liens, Umami. */

describe('le chiffre et les sous-communautés', () => {
  it('pas de chiffre sous 10', () => {
    expect([null, undefined, Number.NaN, 0, 9, 10, 312.7].map(inviteFoundShown)).toEqual([null, null, null, null, null, 10, 312])
  })

  it('les 6 plus grosses, plus la mienne ; les 5 voisines sans la mienne', () => {
    const all = Array.from({ length: 9 }, (_, i) => ({ key: `1.${i}`, size: 10 - i }))
    const { subs, siblings } = pickInviteSubs(all, '1.8')
    expect(subs.map((s) => s.key)).toEqual(['1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.8'])
    expect(siblings.map((s) => s.key)).toEqual(['1.0', '1.1', '1.2', '1.3', '1.4'])
    expect(pickInviteSubs(all, '1.0').subs).toHaveLength(6)
    expect(pickInviteSubs(all, '1.0').siblings.map((s) => s.key)).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5'])
  })

  it('la sous-communauté seulement si j’en ai une', () => {
    expect(inviteScopeFor('sub', { community: 1, sub: '1.2' })).toBe('sub')
    expect(inviteScopeFor('sub', { community: 1, sub: null })).toBe('community')
    expect(inviteScopeFor('sub', { community: null, sub: '1.2' })).toBe('community')
    expect(inviteScopeFor('sub', null)).toBe('community')
    expect(inviteScopeFor('community', { community: 1, sub: '1.2' })).toBe('community')
  })
})

describe('le choix du texte et de la description', () => {
  const place = { community: 'Écologie', sub: 'Océans' }
  it('communauté, sous-communauté, hors de la carte ; avec ou sans chiffre', () => {
    expect(invitePostKey('community', place, 312)).toBe('community')
    expect(invitePostKey('community', place, null)).toBe('communityNoCount')
    expect(invitePostKey('sub', place, 312)).toBe('sub')
    expect(invitePostKey('sub', place, null)).toBe('subNoCount')
    expect(invitePostKey('sub', { community: 'Écologie', sub: null }, 312)).toBe('community')
    expect(invitePostKey('community', { community: null, sub: null }, 27)).toBe('outside')
    expect(invitePostKey('sub', { community: null, sub: null }, null)).toBe('outsideNoCount')
  })

  it('un nom trop long est coupé à 40 caractères', () => {
    expect(inviteShortName('Écologie')).toBe('Écologie')
    expect(inviteShortName(null)).toBeNull()
    const cut = inviteShortName('Relations internationales, géopolitique et diplomatie européenne')!
    expect(Array.from(cut)).toHaveLength(40)
    expect(cut.endsWith('…')).toBe(true)
  })

  it('la description de l’image suit le choix', () => {
    expect(inviteAltKey('community', place)).toBe('communityWithSub')
    expect(inviteAltKey('community', { community: 'Écologie', sub: null })).toBe('community')
    expect(inviteAltKey('sub', place)).toBe('sub')
    expect(inviteAltKey('community', { community: null, sub: null })).toBe('outside')
  })

  // Les noms les plus longs qu'on puisse imaginer pour une communauté et une sous-communauté.
  const LONG = { community: 'Relations internationales, géopolitique et diplomatie européenne', sub: 'Diplomatie, défense et relations internationales en Europe de l’Est' }
  for (const [lang, messages] of [['fr', fr], ['en', en]] as const) {
    it(`${lang} : chaque variante tient sous 300 caractères Bluesky (lien compris) et 500 Mastodon`, () => {
      const t = createTranslator({ locale: lang, messages: messages as never }) as unknown as (key: string, values: Record<string, string | number>) => string
      for (const key of ['community', 'communityNoCount', 'sub', 'subNoCount', 'outside', 'outsideNoCount']) {
        const text = t(`v3Invite.post.${key}`, { count: 123456, community: inviteShortName(LONG.community)!, sub: inviteShortName(LONG.sub)!, link: INVITE_LINK })
        expect(text).toContain(INVITE_LINK)
        expect(text).not.toMatch(/\{|\}/)
        expect(blueskyLength(text), `${lang} ${key}`).toBeLessThanOrEqual(300)
        expect(mastodonLength(text)).toBeLessThanOrEqual(500)
      }
      expect(t('v3Invite.post.community', { count: 312, community: 'Écologie', sub: '', link: INVITE_LINK })).toContain('312')
    })
  }

  it('le français a ses espaces insécables et ses apostrophes typographiques', () => {
    const post = (fr as { v3Invite: { post: Record<string, string> } }).v3Invite.post
    for (const text of Object.values(post)) {
      expect(text).not.toMatch(/ [:;»?!]|« /)
      expect(text).not.toContain("'")
    }
  })
})

describe('le lien et « Ailleurs »', () => {
  it('le lien vise la landing avec ?via=invitation, sans identifiant', () => {
    expect(INVITE_LINK).toBe('https://gps.social/landing?via=invitation')
  })
  it('LinkedIn reçoit le lien, X le texte', () => {
    expect(linkedInShareUrl()).toBe('https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgps.social%2Flanding%3Fvia%3Dinvitation')
    expect(xShareUrl('Salut & à bientôt ➡️ https://gps.social')).toBe(`https://x.com/intent/post?text=${encodeURIComponent('Salut & à bientôt ➡️ https://gps.social')}`)
  })
  it('l’arrivée par une invitation se lit et le paramètre se retire', () => {
    expect(isInvitationArrival('?via=invitation')).toBe(true)
    expect(isInvitationArrival('?via=autre')).toBe(false)
    expect(isInvitationArrival('')).toBe(false)
    expect(withoutInvitationParam('https://gps.social/fr/landing?via=invitation')).toBe('/fr/landing')
    expect(withoutInvitationParam('https://gps.social/fr/landing?a=1&via=invitation#x')).toBe('/fr/landing?a=1#x')
  })
})

describe('le bandeau : une seule fois, à la visite qui suit les trois onglets vus', () => {
  const visit = (state: InviteDeviceState): InviteDeviceState => ({ ...state, visits: state.visits + 1 })

  it('les onglets d’une page, mobile et desktop', () => {
    expect(inviteTabsOf('map', false)).toEqual(['community'])
    expect(inviteTabsOf('map', true)).toEqual(['community', 'feed'])
    expect(inviteTabsOf('feed', false)).toEqual(['feed'])
    expect(inviteTabsOf('network', true)).toEqual(['relations'])
    expect(inviteTabsOf('settings', false)).toEqual([])
    expect(inviteTabsOf(null, true)).toEqual([])
  })

  it('pas pendant la découverte : à la visite suivante, une seule fois', () => {
    let state = visit(EMPTY_INVITE_STATE)
    state = withInviteTabsSeen(state, ['community'])
    state = withInviteTabsSeen(state, ['feed'])
    expect(state.allSeenVisit).toBeUndefined()
    state = withInviteTabsSeen(state, ['relations'])
    expect(state.allSeenVisit).toBe(1)
    expect(inviteBannerVisible(state, { surveyDue: false })).toBe(false)
    state = visit(state)
    expect(inviteBannerVisible(state, { surveyDue: false })).toBe(true)
    // Montré à la visite 2 : il reste le temps de la visite, puis plus jamais.
    state = { ...state, shownVisit: state.visits }
    expect(inviteBannerVisible(state, { surveyDue: false })).toBe(true)
    expect(inviteBannerVisible(visit(state), { surveyDue: false })).toBe(false)
    // Touché ou fermé : fini.
    expect(inviteBannerVisible({ ...state, done: true }, { surveyDue: false })).toBe(false)
  })

  it('desktop : l’accueil vaut Communauté et Feeds', () => {
    let state = visit(EMPTY_INVITE_STATE)
    state = withInviteTabsSeen(state, inviteTabsOf('map', true))
    state = withInviteTabsSeen(state, inviteTabsOf('network', true))
    expect(state.allSeenVisit).toBe(1)
  })

  it('jamais avec le bandeau de l’avis beta : il attend une autre visite', () => {
    let state: InviteDeviceState = { visits: 2, seen: ['community', 'feed', 'relations'], allSeenVisit: 1 }
    expect(inviteBannerVisible(state, { surveyDue: true })).toBe(false)
    state = visit(state)
    expect(inviteBannerVisible(state, { surveyDue: false })).toBe(true)
  })

  it('un état illisible ou bricolé est ignoré', () => {
    expect(parseInviteState('{oops')).toEqual(EMPTY_INVITE_STATE)
    expect(parseInviteState(JSON.stringify({ visits: -3, seen: ['feed', 'x', 'community'], done: 'yes', shownVisit: 1.5 }))).toEqual({
      visits: 0,
      seen: ['community', 'feed'],
      allSeenVisit: undefined,
      shownVisit: undefined,
      done: undefined,
    })
  })
})

describe('Umami : les 20 noms validés le 10/12', () => {
  const NAMES = [
    'invite_banner_click', 'invite_banner_dismiss', 'invite_settings_click', 'rail_invite_click', 'invite_mecard_click',
    'invite_choice_community_click', 'invite_choice_sub_click', 'invite_post_success_bluesky', 'invite_post_success_mastodon',
    'invite_post_error', 'invite_image_removed', 'invite_image_error', 'invite_native_share_click', 'invite_native_share_done',
    'invite_copy_click', 'invite_image_download_click', 'invite_linkedin_click', 'invite_x_click', 'invite_sheet_cancel',
    'landing_via_invitation',
  ]
  it('sont dans la liste fermée, et aucun autre `invite_*`', () => {
    const names = umamiEventNames() as readonly string[]
    expect(NAMES.filter((name) => !names.includes(name))).toEqual([])
    expect(names.filter((name) => (name.startsWith('invite_') || name.includes('_invite_')) && !NAMES.includes(name))).toEqual([])
  })
})
