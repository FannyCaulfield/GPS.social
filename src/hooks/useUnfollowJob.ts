'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStatus } from '@/hooks/useAppStatus';
import { useSSE, type SSEHandlers } from '@/hooks/useSSE';
import type { ErrorCode } from '@/lib/client-errors';
import { isUnfollowJobActive, toUnfollowJobView, type UnfollowJobResponse, type UnfollowJobView } from '@/lib/types/unfollowJob';
import { apiRequest } from '@/lib/v3/apiRequest';

/**
 * Le job « Ne plus suivre » vu depuis une carte de profil : POST /api/unfollow,
 * GET /api/unfollow/status, SSE `unfollowJob` (voir src/lib/types/unfollowJob.ts). Calqué sur
 * useFollowJob, en plus simple : un job par personne retirée, pas de « tout ».
 *
 * - Au montage : le dernier job de la personne, gardé seulement s'il tourne encore (en cours, en
 *   pause) — la carte de cette identité dit alors « Retrait en cours… ».
 * - Pendant le job : le SSE pousse l'état ; en secours, la route de statut est relue toutes les
 *   POLL_MS.
 * - `onEnded` : le job quitte « en cours / en pause » pendant que l'écran est ouvert.
 * - `start` : 503 (file fermée tant que UNFOLLOW_ENABLED n'est pas `true`), 429, réseau… →
 *   `launchError`. `job: null` = rien à retirer (la base ne la dit pas suivie).
 */
const POLL_MS = 15_000;

export type StartUnfollowResult = 'started' | 'nothing' | 'error';

export function useUnfollowJob({
  onEnded,
  enabled = true,
}: {
  onEnded: (job: UnfollowJobView) => void;
  /** À false (`/discover`, sans session) : aucune lecture du retrait en cours. */
  enabled?: boolean;
}) {
  const [job, setJob] = useState<UnfollowJobView | null>(null);
  const [launchError, setLaunchError] = useState<ErrorCode | null>(null);
  const [starting, setStarting] = useState(false);
  const jobRef = useRef<UnfollowJobView | null>(null);
  const onEndedRef = useRef(onEnded);
  // Le dernier retrait connu du shell de l'app (lot 3 de la charge, 16/12) : lu par le layout, tenu à
  // jour ici. Aucun retrait en cours : aucune lecture au montage.
  const store = useAppStatus()?.store ?? null;
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  const apply = useCallback((view: UnfollowJobView) => {
    const previous = jobRef.current;
    // L'événement d'un autre job (une autre carte, un autre onglet) : seul le job suivi ici compte.
    if (!previous || previous.jobId !== view.jobId) return;
    jobRef.current = view;
    setJob(view);
    if (store) store.unfollowJob = view;
    if (isUnfollowJobActive(previous.state) && !isUnfollowJobActive(view.state)) onEndedRef.current(view);
  }, [store]);

  useEffect(() => {
    if (!enabled) return;
    const known = store?.unfollowJob;
    if (known === null || (known !== undefined && !isUnfollowJobActive(known.state))) return;
    let cancelled = false;
    void (async () => {
      const result = await apiRequest<UnfollowJobResponse>('/api/unfollow/status', { cache: 'no-store' });
      if (cancelled || !result.ok) return;
      if (store && !jobRef.current) store.unfollowJob = result.data.job;
      if (!result.data.job || !isUnfollowJobActive(result.data.job.state)) return;
      // Un retrait lancé pendant la lecture (tap rapide) a la priorité.
      if (jobRef.current) return;
      jobRef.current = result.data.job;
      setJob(result.data.job);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, store]);

  const active = job !== null && isUnfollowJobActive(job.state);

  useSSE(
    useMemo<SSEHandlers>(() => ({ onUnfollowJob: (data) => apply(toUnfollowJobView(data)) }), [apply]),
    active,
  );

  useEffect(() => {
    if (!active || !job) return;
    const jobId = job.jobId;
    const interval = window.setInterval(async () => {
      if (document.hidden) return;
      const result = await apiRequest<UnfollowJobResponse>(`/api/unfollow/status?jobId=${encodeURIComponent(jobId)}`, { cache: 'no-store' });
      if (result.ok && result.data.job) apply(result.data.job);
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [active, job, apply]);

  const start = useCallback(
    async (identityId: string): Promise<StartUnfollowResult> => {
      setStarting(true);
      setLaunchError(null);
      const result = await apiRequest<UnfollowJobResponse>('/api/unfollow', { method: 'POST', body: JSON.stringify({ identityId }) });
      setStarting(false);
      if (!result.ok) {
        setLaunchError(result.code);
        return 'error';
      }
      const view = result.data.job;
      if (!view) return 'nothing';
      // Le job rendu devient celui que l'on suit ; déjà fini (retrait sans réseau, très rapide) :
      // la fin est annoncée tout de suite.
      jobRef.current = { ...view, state: 'running' };
      apply(view);
      return 'started';
    },
    [apply],
  );

  return {
    job,
    active,
    launchError,
    starting,
    /** L'identité dont le retrait tourne : sa carte dit « Retrait en cours… ». */
    pendingIdentityId: active && job ? job.identityId : null,
    start,
    clearLaunchError: () => setLaunchError(null),
  };
}
