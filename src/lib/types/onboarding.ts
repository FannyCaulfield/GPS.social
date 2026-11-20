/**
 * Contrat de GET /api/onboarding/results — écran Résultat de l'onboarding v3.
 * Partagé entre la route et le front.
 */

export type OnboardingResultProvider = 'twitter' | 'linkedin' | 'mastodon' | 'bluesky' | 'fediverse' | 'youtube'

/** Statut du dernier job de la source. Une source dont le dernier job tourne n'est pas listée. */
export type OnboardingResultStatus = 'success' | 'partial' | 'failed' | 'needs_reauth'

export type OnboardingResultSource = {
  /** Eurosky est rangé sous `bluesky` ; un compte Fediverse (Pixelfed, Misskey…) sous `fediverse`. */
  provider: OnboardingResultProvider
  status: OnboardingResultStatus
  /** Abonnés + abonnements dédoublonnés. 0 si `failed` ou `needs_reauth`. */
  contacts: number
  /**
   * Contacts dont l'identité a un compte sur un autre réseau (bluesky ou mastodon) — la
   * définition de matching_found. Toujours 0 pour YouTube et LinkedIn (aucun dictionnaire).
   * Le pourcentage se calcule côté front.
   */
  matched: number
  /** ISO 8601. */
  jobFinishedAt: string
}

export type OnboardingResultsResponse = {
  sources: OnboardingResultSource[]
}
