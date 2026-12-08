import type { FollowJobResponse, FollowJobView } from '@/lib/types/followJob';
import { apiRequest, type ApiResult } from '@/lib/v3/apiRequest';
import type { IdentityChoiceChange, IdentitySettings } from '@/lib/v3/memberIdentity';

/**
 * Appels des Réglages v3 qui n'avaient pas de fonction réutilisable (l'ancienne page les écrit dans
 * ses composants : ProfileCard, SwitchSettingsSection, settings/page.tsx). Mêmes routes, mêmes corps ;
 * chaque fonction rend le `code` d'erreur (ApiResult). Les consentements newsletter / CNRS / DM
 * restent dans newsletterService.
 */

export type UnlinkableProvider = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin';

/** POST /api/auth/unlink. Codes attendus : ERR_AUTH_LAST_ACCOUNT, ERR_AUTH_NOT_LINKED. */
export function unlinkAccount(provider: UnlinkableProvider): Promise<ApiResult<unknown>> {
  return apiRequest('/api/auth/unlink', { method: 'POST', body: JSON.stringify({ provider }) });
}

/**
 * DELETE /api/archive — supprimer son archive X ou LinkedIn (Mes archives, 08/12/2026). Codes
 * attendus : ERR_UPLOAD_ARCHIVE_BUSY (retry : un import ou un suivi la lit), ERR_SRV_UNAVAILABLE.
 */
export function deleteArchive(network: 'twitter' | 'linkedin'): Promise<ApiResult<{ deleted: boolean; cancelledFollowJob: boolean }>> {
  return apiRequest(`/api/archive?network=${network}`, { method: 'DELETE' });
}

/** DELETE /api/delete — suppression du compte, sans corps. */
export function deleteAccount(): Promise<ApiResult<unknown>> {
  return apiRequest('/api/delete', { method: 'DELETE' });
}

/**
 * Nom sur le graphe (consent.consent_names). Les Réglages v3 n'en montrent que deux niveaux,
 * comme l'ancienne page : `all_consent` (visible) et `no_consent`. `only_to_followers_of_followers`
 * n'est pas proposé (décidé le 22/09) et se lit comme « non visible ».
 */
export type GraphConsentLevel = 'no_consent' | 'only_to_followers_of_followers' | 'all_consent';

export async function fetchGraphNameVisible(): Promise<ApiResult<boolean>> {
  const result = await apiRequest<{ consent_level?: GraphConsentLevel }>('/api/graph/consent_labels/user');
  return result.ok ? { ok: true, data: result.data.consent_level === 'all_consent' } : result;
}

/** POST /api/graph/consent_labels, puis rafraîchissement du cache des labels (sans l'attendre, comme l'ancienne page). */
export async function setGraphNameVisible(visible: boolean): Promise<ApiResult<unknown>> {
  const result = await apiRequest('/api/graph/consent_labels', {
    method: 'POST',
    body: JSON.stringify({ consent_level: visible ? 'all_consent' : 'no_consent' }),
  });
  if (result.ok) void fetch('/api/graph/refresh-labels-cache', { method: 'POST' }).catch(() => undefined);
  return result;
}

const AUTOMATIC_RECONNECT_ROUTE = '/api/users/automatic-reconnect';

export async function fetchAutomaticReconnect(): Promise<ApiResult<boolean>> {
  const result = await apiRequest<{ automatic_reconnect?: boolean }>(AUTOMATIC_RECONNECT_ROUTE, { cache: 'no-store' });
  return result.ok ? { ok: true, data: result.data.automatic_reconnect === true } : result;
}

/** Le dernier job de follow de la personne (GET /api/follow-jobs/status) : la confirmation d'arrêt en dépend. */
export async function fetchLatestFollowJob(): Promise<ApiResult<FollowJobView | null>> {
  const result = await apiRequest<FollowJobResponse>('/api/follow-jobs/status', { cache: 'no-store' });
  return result.ok ? { ok: true, data: result.data.job ?? null } : result;
}

export function setAutomaticReconnect(enabled: boolean): Promise<ApiResult<unknown>> {
  return apiRequest(AUTOMATIC_RECONNECT_ROUTE, { method: 'POST', body: JSON.stringify({ automatic_reconnect: enabled }) });
}

/** POST /api/users/language — préférence enregistrée côté serveur (en, fr, es, de, it, sv, pt). */
export function saveLanguagePreference(language: string): Promise<ApiResult<unknown>> {
  return apiRequest('/api/users/language', { method: 'POST', body: JSON.stringify({ language }) });
}

/** POST /api/users/identity — la sheet « Un seul nom pour vos comptes » vue (103). */
export function markIdentityNoticeSeen(): Promise<ApiResult<unknown>> {
  return apiRequest('/api/users/identity', { method: 'POST', body: JSON.stringify({ noticeSeen: true }) });
}

/** POST /api/users/identity — un choix de Réglages › Mon nom et ma photo ; rend l'identité relue. */
export async function saveIdentityChoice(change: IdentityChoiceChange): Promise<ApiResult<IdentitySettings>> {
  const result = await apiRequest<{ settings: IdentitySettings }>('/api/users/identity', {
    method: 'POST',
    body: JSON.stringify(change),
  });
  return result.ok ? { ok: true, data: result.data.settings } : result;
}
