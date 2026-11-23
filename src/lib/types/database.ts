/**
 * Types pour les entités de la base de données
 */

export interface DBUser {
  id: string
  name: string | null
  email: string | null
  email_verified: Date | null
  image: string | null
  has_onboarded: boolean
  hqx_newsletter: boolean
  oep_accepted: boolean
  have_seen_newsletter: boolean
  have_seen_v2: boolean
  research_accepted: boolean
  automatic_reconnect: boolean
  last_seen_at: Date | null
  created_at: Date
  updated_at: Date
}

export interface DBSocialAccount {
  id: string
  user_id: string
  provider: string
  provider_account_id: string | null
  username: string | null
  instance: string | null
  email: string | null
  is_primary: boolean
  created_at: Date
  updated_at: Date
  last_seen_at: Date | null
}

export interface DBAccount {
  id: string
  user_id: string
  type: string
  provider: string
  provider_account_id: string
  /** Mastodon : origine de l'instance (`https://hote`) ; '' pour les autres réseaux (160). */
  instance?: string
  refresh_token: string | null
  access_token: string | null
  expires_at: number | null
  token_type: string | null
  scope: string | null
  id_token: string | null
  session_state: string | null
  created_at: Date
  updated_at: Date
}

export interface DBSession {
  id: string
  session_token: string
  user_id: string
  expires: Date
  created_at: Date
  updated_at: Date
}

export interface DBVerificationToken {
  identifier: string
  token: string
  expires: Date
  created_at: Date
}

export interface DBShareEvent {
  id: string
  source_id: string
  target_id: string | null
  event_type: string
  created_at: Date
}

export interface DBNewsletterConsent {
  id: string
  user_id: string
  consent_type: string
  consent_value: boolean
  is_active: boolean
  created_at: Date
  updated_at: Date
}

export interface DBMastodonInstance {
  id: number
  instance: string
  client_id: string
  client_secret: string
  /** Droits de l'application enregistrée (migration 058). Absent tant que 058 n'est pas appliquée. */
  scopes?: string
  /**
   * Adresse de retour pour laquelle l'application a été enregistrée (migration 158). Absente (clé
   * manquante) tant que 158 n'est pas appliquée ; `null` = application d'avant 158, adresse inconnue.
   */
  redirect_uri?: string | null
  created_at: Date
}
