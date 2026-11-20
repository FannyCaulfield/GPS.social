import type { ErrorCode } from '@/lib/client-errors';
import { apiRequest } from '@/lib/v3/apiRequest';

// Types for newsletter data matching DB structure
export type ConsentType = 'email_newsletter' | 'oep_newsletter' | 'research_participation' | 'personalized_support' | 'bluesky_dm' | 'mastodon_dm' | 'feed';

/** Origine d'une écriture depuis le navigateur (F13) : `sheet` = « Continuer » sur la sheet de Feeds. */
export type ConsentOrigin = 'sheet' | 'settings';

export interface Consent {
  type: ConsentType;
  value: boolean;
  origin?: ConsentOrigin;
}

// Type pour les données brutes reçues de l'API
export interface RawNewsletterResponse {
  email?: string;
  email_newsletter?: boolean;
  oep_newsletter?: boolean;
  research_participation?: boolean;
  personalized_support?: boolean;
  bluesky_dm?: boolean;
  mastodon_dm?: boolean;
  /** Mes posts dans les feeds des autres membres. Absent = aucune ligne (ancien membre qui n'a jamais répondu). */
  feed?: boolean;
  /** F13 : origine de la ligne `feed` active (`default` semée à la création du compte, `sheet`, `settings`). Absent sans ligne. */
  feedOrigin?: 'default' | 'sheet' | 'settings';
  /** F13 : date (ISO) de « sheet vue » (première ligne d'origine `sheet`). Absent si jamais vue. */
  feedSeenAt?: string;
}

export interface NewsletterData {
  email?: string;
  consents: {
    [key in ConsentType]?: boolean;
  };
  /** F13 : état du consentement `feed` au-delà de sa valeur. `seenAt: null` = sheet jamais vue. */
  feedState: { origin: 'default' | 'sheet' | 'settings' | undefined; seenAt: string | null };
}

/**
 * Résultat d'une écriture de consentement, avec le `code` de la route en cas d'échec (écrans v3 :
 * code affiché, ERROR_RECOVERY). Les fonctions booléennes ci-dessous (ancien front) en dérivent.
 */
export type ConsentUpdateResult = { ok: true } | { ok: false; code: ErrorCode };

/**
 * POST /api/newsletter/request — plusieurs consentements en une requête, email facultatif (ajouté
 * seulement s'il a l'air d'un email).
 */
export const postNewsletterConsents = async (
  consents: Consent[],
  email?: string | null
): Promise<ConsentUpdateResult> => {
  const payload: { consents: Consent[]; email?: string } = { consents };

  // Optionally include a valid email
  if (email && typeof email === 'string' && email.trim() && email.includes('@')) {
    payload.email = email.trim();
  }

  const result = await apiRequest('/api/newsletter/request', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!result.ok) {
    console.error('Error updating newsletter consents:', result.code);
    return { ok: false, code: result.code };
  }
  return { ok: true };
};

/**
 * La sheet d'information du partage des posts a été vue (131, 10/11/2026) : aucun consentement
 * écrit, seulement la date de vue.
 */
export const postFeedNoticeSeen = async (): Promise<ConsentUpdateResult> => {
  const result = await apiRequest('/api/newsletter/request', {
    method: 'POST',
    body: JSON.stringify({ feedNoticeSeen: true }),
  });
  if (!result.ok) return { ok: false, code: result.code };
  return { ok: true };
};

/**
 * Updates multiple newsletter consents in a single request
 */
export const updateNewsletterConsents = async (
  consents: Consent[],
  email?: string | null
): Promise<boolean> => (await postNewsletterConsents(consents, email)).ok;


/**
 * Fetches all newsletter data
 */
export const fetchNewsletterData = async (): Promise<RawNewsletterResponse> => {
  const response = await fetch('/api/newsletter/request', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' }
  });

  if (!response.ok) {
    throw new Error('Failed to fetch newsletter data');
  }

  return response.json();
};

/**
 * Updates a single newsletter consent
 */
export const updateNewsletterConsent = async (
  consent: Consent,
  email?: string | null
): Promise<boolean> => (await postNewsletterConsents([consent], email)).ok;
