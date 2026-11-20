import { describe, expect, it } from 'vitest'
import { isUmamiEventName, umamiEventNames } from '@/lib/v3/umami'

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

  it('le relais reconnaît un nom de la liste et refuse les autres', () => {
    expect(isUmamiEventName('visit_country')).toBe(true)
    expect(isUmamiEventName('feed_tab_global_click')).toBe(true)
    expect(isUmamiEventName('feed_tab_autre_click')).toBe(false)
    expect(isUmamiEventName('<img src=x>')).toBe(false)
    expect(isUmamiEventName('')).toBe(false)
  })
})
