import type { AppStatusStore } from '@/hooks/useAppStatus';
import type { AutomaticFollowMoment, FollowJobResponse, FollowJobView } from '@/lib/types/followJob';
import { apiRequest, type ApiResult } from '@/lib/v3/apiRequest';
import { trackUmami } from '@/lib/v3/umami';

/**
 * « Tout suivre » relancé sans clic pour un membre en reconnexion automatique (Fanny, 17/12) :
 * `POST /api/follow-jobs { automatic }`, le serveur décide (réglage, file ouverte, rattrapage dû).
 *
 * - Un échec (réseau, 429…) ne s'affiche nulle part : le prochain moment rattrapera.
 * - Umami (Fanny, 17/12) : un nom par moment, seulement quand un suivi est lancé (`AUTOMATIC_FOLLOW_EVENTS`).
 * - Le job lancé est annoncé aux `useFollowJob` montés (événement `AUTOMATIC_FOLLOW_EVENT`) : le bandeau du
 *   suivi paraît, le SSE suit ; et noté dans la mémoire du shell (`store`) pour les écrans montés ensuite.
 * - Un job créé ainsi est « silencieux » : sa sheet ne s'ouvre pas d'elle-même, ni au lancement ni à la fin (le bandeau
 *   suffit) ; un clic sur « Suivre » qui ajoute au même job le rend normal (`useFollowJob`).
 */
export const AUTOMATIC_FOLLOW_EVENT = 'op:v3-automatic-follow';

const AUTOMATIC_FOLLOW_EVENTS = {
  onboarding: 'onboarding_autoreconnect_auto_follow',
  sync_done: 'app_sync_done_auto_follow',
  catchup: 'relations_auto_catchup_start',
} as const satisfies Record<AutomaticFollowMoment, string>;

const silentJobIds = new Set<string>();

export function isSilentFollowJob(jobId: string): boolean {
  return silentJobIds.has(jobId);
}

export function unmarkSilentFollowJob(jobId: string): void {
  silentJobIds.delete(jobId);
}

export async function startAutomaticFollow(moment: AutomaticFollowMoment, store?: AppStatusStore | null): Promise<FollowJobView | null> {
  const result = await apiRequest<FollowJobResponse>('/api/follow-jobs', { method: 'POST', body: JSON.stringify({ automatic: moment }) });
  if (!result.ok || !result.data.job) return null;
  const job = result.data.job;
  trackUmami(AUTOMATIC_FOLLOW_EVENTS[moment]);
  // Ajouté au job d'un clic encore en cours (Relations, feed…) : ce job garde sa sheet.
  if (job.triggeredBy === 'automatic_reconnect') silentJobIds.add(job.jobId);
  if (store) store.followJob = job;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<FollowJobView>(AUTOMATIC_FOLLOW_EVENT, { detail: job }));
  return job;
}

/**
 * « Oui, continuer » de la question « on continue ? » (Fanny, 18/12) : POST /api/users/automatic-reconnect/confirm.
 * `true` : la réponse est enregistrée ; `false` : le réglage a été éteint entre-temps (rien d'écrit). Le
 * rattrapage part ensuite de l'écran (`startAutomaticFollow('catchup')`).
 */
export async function confirmAutomaticFollow(): Promise<ApiResult<boolean>> {
  const result = await apiRequest<{ confirmed?: boolean }>('/api/users/automatic-reconnect/confirm', { method: 'POST', body: '{}' });
  return result.ok ? { ok: true, data: result.data.confirmed === true } : result;
}
