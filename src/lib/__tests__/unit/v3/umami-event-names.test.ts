import { describe, expect, it } from 'vitest'
import { isUmamiEventName, perfReadyRange, umamiEventNames } from '@/lib/v3/umami'

/**
 * Tous les noms de `UmamiEvent`, gabarits dépliés (`umamiEventNames`, la liste que lit aussi le relais) :
 * Umami refuse un nom de plus de 50 caractères (l'événement est perdu sans erreur côté navigateur) ; on
 * garde des minuscules, chiffres et `_`.
 */
describe('noms des événements Umami', () => {
  const names = umamiEventNames()

  it('sont tous dépliés', () => {
    expect(names.length).toBeGreaterThan(200)
    expect(names.filter((name) => name.includes('$'))).toEqual([])
    expect(names).toContain('onboarding_network_linkedin_click')
    expect(names).toContain('settings_feed_posts_retry')
    expect(names).toContain('relations_tab_to_follow_click')
  })

  it('tiennent dans les 50 caractères d’Umami, en minuscules, chiffres et _', () => {
    expect(names.filter((name) => name.length > 50 || !/^[a-z0-9_]+$/.test(name))).toEqual([])
  })

  it('ne se répètent pas', () => {
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })

  it('le temps d’attente des écrans : trois tranches par écran', () => {
    const screens = ['map', 'feed', 'community', 'sub_community', 'profile']
    expect(names.filter((name) => name.startsWith('perf_'))).toEqual(
      screens.flatMap((screen) => ['under_2s', '2_5s', 'over_5s'].map((range) => `perf_${screen}_ready_${range}`)),
    )
    expect([0, 1999, 2000, 4999, 5000, 60_000].map(perfReadyRange)).toEqual(['under_2s', 'under_2s', '2_5s', '2_5s', 'over_5s', 'over_5s'])
  })

  it('l’avis des beta testeurs : une partie envoyée = un nom, cinq parties depuis le 17/12', () => {
    expect(names.filter((name) => /^beta_survey_[a-z]+_sent$/.test(name))).toEqual([
      'beta_survey_context_sent',
      'beta_survey_experience_sent',
      'beta_survey_rating_sent',
      'beta_survey_trust_sent',
      'beta_survey_future_sent',
    ])
  })

  it('le relais reconnaît un nom de la liste et refuse les autres', () => {
    expect(isUmamiEventName('visit_country')).toBe(true)
    expect(isUmamiEventName('feed_tab_global_click')).toBe(true)
    expect(isUmamiEventName('feed_tab_autre_click')).toBe(false)
    expect(isUmamiEventName('<img src=x>')).toBe(false)
    expect(isUmamiEventName('')).toBe(false)
  })
})
