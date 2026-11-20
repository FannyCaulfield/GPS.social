import { describe, expect, it } from 'vitest'
import { connectionErrorPath, onboardingReturnPath } from '@/lib/auth/onboarding-error-redirect'

/**
 * Un refus que le serveur connaît (compte déjà lié, YouTube ou LinkedIn sans session) part droit sur la
 * page de retour de la connexion, avec son réseau ; sans page de retour valable, sur l'aiguillage /auth/error.
 */
describe('onboardingReturnPath', () => {
  it.each([
    ['/fr/onboarding/upload?network=eurosky', '/fr/onboarding/upload?network=eurosky'],
    ['https://app.example/fr/onboarding/upload?network=twitter', '/fr/onboarding/upload?network=twitter'],
    ['https%3A%2F%2Fapp.example%2Fen%2Fonboarding%2Fupload%3Fnetwork%3Dlinkedin', '/en/onboarding/upload?network=linkedin'],
    ['/fr/onboarding/upload', '/fr/onboarding/upload'],
  ])('%s → %s', (url, expected) => expect(onboardingReturnPath(url)).toBe(expected))

  it.each([
    [undefined],
    [''],
    ['/fr/app'],
    ['/fr/onboarding/upload?network=twitter&next=/admin'],
    ['/fr/onboarding/upload?network=Twitter'],
    [42],
  ])('%s → null', (url) => expect(onboardingReturnPath(url)).toBeNull())

  it('une adresse absolue d’un autre hôte ne garde que le chemin : jamais de redirection ailleurs', () => {
    expect(onboardingReturnPath('https://evil.example/fr/onboarding/upload?network=x')).toBe('/fr/onboarding/upload?network=x')
    expect(onboardingReturnPath('//evil.example/fr/onboarding/upload')).toBe('/fr/onboarding/upload')
  })
})

describe('connectionErrorPath', () => {
  it('compte déjà lié, retour de l’onboarding : la page de retour du bon réseau, code v3', () => {
    expect(connectionErrorPath('BlueskyAccountAlreadyLinked', '/fr/onboarding/upload?network=eurosky'))
      .toBe('/fr/onboarding/upload?network=eurosky&error=ERR_AUTH_ACCOUNT_ALREADY_LINKED')
  })

  it('LinkedIn sans session : ERR_AUTH_REQUIRED', () => {
    expect(connectionErrorPath('LinkRequiresAccount', 'https://app.example/fr/onboarding/upload?network=linkedin'))
      .toBe('/fr/onboarding/upload?network=linkedin&error=ERR_AUTH_REQUIRED')
  })

  it('sans réseau dans le retour : ?error= seul', () => {
    expect(connectionErrorPath('TwitterAccountAlreadyLinked', '/fr/onboarding/upload'))
      .toBe('/fr/onboarding/upload?error=ERR_AUTH_ACCOUNT_ALREADY_LINKED')
  })

  it.each([[undefined], [null], ['/fr/app/settings'], ['https://evil.example/']])(
    'sans page de retour valable (%s) : l’aiguillage /auth/error, code NextAuth',
    (returnUrl) => {
      expect(connectionErrorPath('MastodonAccountAlreadyLinked', returnUrl)).toBe('/auth/error?error=MastodonAccountAlreadyLinked')
    },
  )
})
