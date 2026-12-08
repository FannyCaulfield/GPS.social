import type { ErrorCode } from '@/lib/client-errors'
import { apiRequest, type ApiResult } from './apiRequest'

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md), côté
 * navigateur. La preuve de la connexion reste côté serveur (cookie httpOnly) : aucune de ces
 * requêtes ne porte un identifiant de profil ou de compte.
 */

export const ACCOUNT_TRANSFER_PATH = '/api/auth/transfer'
export const ACCOUNT_TRANSFER_CHOICES_PATH = '/api/auth/transfer/choices'

/** Le réseau du compte, tel que rangé en base. */
export type TransferNetwork = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin'

export type TransferOffer = {
  network: TransferNetwork
  account: { name: string | null; handle: string | null; avatar: string | null }
  /** L'autre profil n'a plus d'autre compte : il sera supprimé, son archive et ses suivis passent ici. */
  otherProfileDeleted: boolean
  /** L'autre profil a une archive X ou LinkedIn importée, qui passe ici (seulement s'il est supprimé). */
  archiveMoves: boolean
}

export type TransferDone = {
  network: TransferNetwork
  otherProfileDeleted: boolean
  /** Des choix de l'ancien profil diffèrent de ceux d'ici : l'écran « reprendre vos choix » suit. */
  choicesPending: boolean
  /** Le profil gardé a maintenant au moins un réseau récupéré (l'ancien l'était) : direction l'app. */
  hasOnboarded: boolean
}

/** Un consentement de l'écran « reprendre vos choix ». */
export type TransferChoiceKey =
  | 'automatic_reconnect'
  | 'feed'
  | 'bluesky_dm'
  | 'mastodon_dm'
  | 'research_participation'
  | 'email_newsletter'
  | 'oep_newsletter'
  | 'graph_name'

/** L'ordre de l'écran (celui des Réglages). */
export const TRANSFER_CHOICE_ORDER: readonly TransferChoiceKey[] = [
  'automatic_reconnect',
  'feed',
  'graph_name',
  'research_participation',
  'bluesky_dm',
  'mastodon_dm',
  'email_newsletter',
  'oep_newsletter',
]

export type TransferChoice = { key: TransferChoiceKey; previous: boolean; current: boolean }

export type TransferChoices = {
  choices: TransferChoice[]
  /** L'adresse de l'ancien profil, quand celui-ci n'en a pas et qu'une newsletter est proposée. */
  email: string | null
}

/** La proposition de la connexion qui vient d'échouer, ou une erreur (pas de preuve : l'écran d'erreur d'avant). */
export function fetchTransferOffer(): Promise<ApiResult<{ offer: TransferOffer }>> {
  return apiRequest<{ offer: TransferOffer }>(ACCOUNT_TRANSFER_PATH, { cache: 'no-store' })
}

/** « Rattacher ici ». */
export function confirmTransfer(): Promise<ApiResult<TransferDone>> {
  return apiRequest<TransferDone>(ACCOUNT_TRANSFER_PATH, { method: 'POST', body: '{}' })
}

export function fetchTransferChoices(): Promise<ApiResult<TransferChoices>> {
  return apiRequest<TransferChoices>(ACCOUNT_TRANSFER_CHOICES_PATH, { cache: 'no-store' })
}

/** « Plus tard », ou après la validation : les choix de l'ancien profil sont oubliés. */
export function dropTransferChoices(): Promise<ApiResult<unknown>> {
  return apiRequest(ACCOUNT_TRANSFER_CHOICES_PATH, { method: 'DELETE' })
}

/** Les consentements que gère `POST /api/newsletter/request` (les autres ont leur route). */
const NEWSLETTER_ROUTE_KEYS: readonly TransferChoiceKey[] = [
  'feed',
  'bluesky_dm',
  'mastodon_dm',
  'research_participation',
  'email_newsletter',
  'oep_newsletter',
]

/**
 * « Valider ces choix » : chaque valeur passe par la route des Réglages qui la gère (historique des
 * consentements, origine `transfer`), une à une ; la première en échec arrête et rend son code. Une
 * valeur égale à celle d'ici n'est pas envoyée (une ligne d'historique = un changement réel).
 * `email` : posé avec une newsletter quand le profil n'en a pas.
 */
export async function applyTransferChoices(
  values: Partial<Record<TransferChoiceKey, boolean>>,
  current: Partial<Record<TransferChoiceKey, boolean>>,
  email: string | null
): Promise<{ ok: true; changed: number } | { ok: false; code: ErrorCode }> {
  let changed = 0
  for (const key of TRANSFER_CHOICE_ORDER) {
    const value = values[key]
    if (value === undefined || value === current[key]) continue
    let result: ApiResult<unknown>
    if (key === 'automatic_reconnect') {
      result = await apiRequest('/api/users/automatic-reconnect', {
        method: 'POST',
        body: JSON.stringify({ automatic_reconnect: value, origin: 'transfer' }),
      })
    } else if (key === 'graph_name') {
      result = await apiRequest('/api/graph/consent_labels', {
        method: 'POST',
        body: JSON.stringify({ consent_level: value ? 'all_consent' : 'no_consent' }),
      })
    } else if (NEWSLETTER_ROUTE_KEYS.includes(key)) {
      const needsEmail = value && (key === 'email_newsletter' || key === 'oep_newsletter') && email
      result = await apiRequest('/api/newsletter/request', {
        method: 'POST',
        body: JSON.stringify({ type: key, value, origin: 'transfer', ...(needsEmail ? { email } : {}) }),
      })
    } else {
      continue
    }
    if (!result.ok) return { ok: false, code: result.code }
    changed += 1
  }
  return { ok: true, changed }
}

/**
 * Où va la personne après le rattachement, dans l'onboarding : l'ancien profil avait récupéré ses
 * réseaux et il est fondu dans celui-ci → l'app, comme un membre qui revient (Fanny, 08/12) ;
 * sinon la connexion a simplement abouti → la suite de l'onboarding.
 */
export function transferExit(done: Pick<TransferDone, 'otherProfileDeleted' | 'hasOnboarded'>): 'app' | 'continue' {
  return done.otherProfileDeleted && done.hasOnboarded ? 'app' : 'continue'
}
