'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFeedCache } from '@/components/v3/FeedCacheProvider';
import { useAppStatus } from '@/hooks/useAppStatus';
import { useSSE, type SSEHandlers } from '@/hooks/useSSE';
import type { ErrorCode } from '@/lib/client-errors';
import { toFollowJobView, type FollowJobResponse, type FollowJobView } from '@/lib/types/followJob';
import { markFollowsChanged } from '@/lib/v3/feedCache';
import { apiRequest } from '@/lib/v3/apiRequest';
import { AUTOMATIC_FOLLOW_EVENT, unmarkSilentFollowJob } from '@/lib/v3/automaticFollow';
import { isFollowJobActive, loadFollowRequest, saveFollowRequest, stoppedJobSettleDelay, type FollowRequest } from '@/lib/v3/relations';

/**
 * Le job de follow vu depuis Relations : POST /api/follow-jobs, GET /api/follow-jobs/status, SSE
 * `followJob` (voir src/lib/types/followJob.ts).
 *
 * - Au montage : le dernier job de la personne, gardé s'il tourne encore (en cours, en pause) ou
 *   attend une reconnexion — un job fini depuis longtemps ne rouvre rien.
 * - Pendant le job : le SSE pousse l'état ; en secours (SSE coupé, onglet revenu au premier plan),
 *   la route de statut est relue toutes les POLL_MS.
 * - `onEnded` : le job quitte « en cours / en pause » pendant que l'écran est ouvert (sheet de fin,
 *   rechargement des listes). La mémoire de Feeds (F12) est prévenue aussi : « Mes abonnements »
 *   gardé sera relu par post au retour sur Feeds (05/11 : voir les posts de qui on suit).
 * - `start` : 503 (file fermée tant que FOLLOW_JOBS_ENABLED n'est pas `true`), 429, réseau… →
 *   `launchError` (famille `retry` pour la plupart). `job: null` = rien à suivre.
 * - Un « tout suivre » lancé sans clic ailleurs dans l'app (`startAutomaticFollow`, 17/12) est repris ici
 *   (`AUTOMATIC_FOLLOW_EVENT`) comme un job lu au montage : bandeau, SSE, `onEnded`.
 */
const POLL_MS = 15_000;

export type StartFollowResult = 'started' | 'nothing' | 'error';

export function useFollowJob({
  onEnded,
  enabled = true,
}: {
  onEnded: (job: FollowJobView) => void;
  /** À false (`/discover`, sans session) : aucune lecture du job en cours. */
  enabled?: boolean;
}) {
  const [job, setJob] = useState<FollowJobView | null>(null);
  const [launchError, setLaunchError] = useState<ErrorCode | null>(null);
  const [starting, setStarting] = useState(false);
  const [request, setRequest] = useState<FollowRequest | null>(null);
  const jobRef = useRef<FollowJobView | null>(null);
  const onEndedRef = useRef(onEnded);
  const feedCache = useFeedCache();
  // Le dernier job connu du shell de l'app (lot 3 de la charge, 16/12) : lu par le layout, tenu à jour
  // ici à chaque état reçu. Rien à garder : aucune lecture au montage.
  const store = useAppStatus()?.store ?? null;
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  const apply = useCallback((view: FollowJobView) => {
    const previous = jobRef.current;
    // Un événement d'un autre job pendant qu'un job tourne : ignoré (un seul job actif par personne).
    if (previous && previous.jobId !== view.jobId && isFollowJobActive(previous.state)) return;
    jobRef.current = view;
    setJob(view);
    if (store) store.followJob = view;
    if (previous && previous.jobId === view.jobId && isFollowJobActive(previous.state) && !isFollowJobActive(view.state)) {
      markFollowsChanged(feedCache);
      onEndedRef.current(view);
    }
  }, [feedCache, store]);

  useEffect(() => {
    if (!enabled) return;
    // Fini depuis longtemps : rien. Arrêté à l'instant (054) : gardé, l'écran relit ses listes quand
    // le worker a fini son lot (stoppedJobSettleDelay) — sans bandeau ni sheet, il n'est pas actif.
    const kept = (view: FollowJobView) =>
      isFollowJobActive(view.state) || view.state === 'needs_reauth' || stoppedJobSettleDelay(view) !== null;
    // Connu du shell et rien à garder : pas de lecture. À garder : relu, il a pu bouger depuis.
    const known = store?.followJob;
    if (known === null || (known !== undefined && !kept(known))) return;
    let cancelled = false;
    void (async () => {
      const result = await apiRequest<FollowJobResponse>('/api/follow-jobs/status', { cache: 'no-store' });
      if (cancelled || !result.ok) return;
      if (store && !jobRef.current) store.followJob = result.data.job;
      if (!result.data.job) return;
      const view = result.data.job;
      if (!kept(view)) return;
      // Un job lancé pendant la lecture (clic rapide) a la priorité.
      if (jobRef.current) return;
      jobRef.current = view;
      setJob(view);
      const saved = loadFollowRequest();
      if (saved?.jobId === view.jobId) setRequest(saved);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, store]);

  // « Tout suivre » lancé sans clic (fin d'une récupération, rattrapage de Relations) : suivi ici aussi.
  useEffect(() => {
    if (!enabled) return;
    const onAutomatic = (event: Event) => {
      const view = (event as CustomEvent<FollowJobView>).detail;
      if (!view) return;
      // Le même job que celui en cours : l'état reçu le met à jour ; un autre job pendant qu'un job tourne :
      // ignoré (apply). Sinon il devient le job suivi.
      apply(view);
    };
    window.addEventListener(AUTOMATIC_FOLLOW_EVENT, onAutomatic);
    return () => window.removeEventListener(AUTOMATIC_FOLLOW_EVENT, onAutomatic);
  }, [enabled, apply]);

  const active = job !== null && isFollowJobActive(job.state);

  useSSE(
    useMemo<SSEHandlers>(() => ({ onFollowJob: (data) => apply(toFollowJobView(data)) }), [apply]),
    active,
  );

  useEffect(() => {
    if (!active || !job) return;
    const jobId = job.jobId;
    const interval = window.setInterval(async () => {
      if (document.hidden) return;
      const result = await apiRequest<FollowJobResponse>(`/api/follow-jobs/status?jobId=${encodeURIComponent(jobId)}`, { cache: 'no-store' });
      if (result.ok && result.data.job) apply(result.data.job);
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [active, job, apply]);

  const launch = useCallback(
    async (
      body: { identityIds: string[] } | { feedAuthor: string } | { searchAccount: string } | { mapAccounts: string[] },
      identityIds: string[],
    ): Promise<StartFollowResult> => {
      setStarting(true);
      setLaunchError(null);
      const result = await apiRequest<FollowJobResponse>('/api/follow-jobs', { method: 'POST', body: JSON.stringify(body) });
      setStarting(false);
      if (!result.ok) {
        setLaunchError(result.code);
        return 'error';
      }
      const view = result.data.job;
      if (!view) return 'nothing';
      // Un clic qui ajoute au « tout suivre » lancé sans clic : ce job retrouve sa sheet de fin.
      unmarkSilentFollowJob(view.jobId);
      saveFollowRequest({ jobId: view.jobId, identityIds });
      setRequest(loadFollowRequest() ?? { jobId: view.jobId, identityIds });
      // Nouveau job ou cibles ajoutées au job en cours : on repart de son état.
      jobRef.current = null;
      apply(view);
      return 'started';
    },
    [apply],
  );
  const start = useCallback((identityIds: string[]) => launch({ identityIds }, identityIds), [launch]);
  /** Suivre l'auteur d'un post du feed (F8) : `follow.identityId` de POST /api/contents/author. */
  const startFeedAuthor = useCallback((identityId: string) => launch({ feedAuthor: identityId }, [identityId]), [launch]);
  /** Suivre un résultat de la recherche (S5) : `identityId` d'une ligne de GET /api/search. */
  const startSearchAccount = useCallback((identityId: string) => launch({ searchAccount: identityId }, [identityId]), [launch]);
  /** Suivre la sélection du « @ » de la carte (C3) : `identityId` des lignes de GET /api/graph/v3/map/screen. */
  const startMapAccounts = useCallback((identityIds: string[]) => launch({ mapAccounts: identityIds }, identityIds), [launch]);

  const pendingIdentityIds = useMemo(
    () => new Set(active && job && request?.jobId === job.jobId ? request.identityIds : []),
    [active, job, request],
  );

  return {
    job,
    active,
    launchError,
    starting,
    /** Id X de la dernière demande de ce job : « Réessayer » les rejoue. */
    lastIdentityIds: request && job && request.jobId === job.jobId ? request.identityIds : null,
    pendingIdentityIds,
    start,
    startFeedAuthor,
    startSearchAccount,
    startMapAccounts,
    clearLaunchError: () => setLaunchError(null),
  };
}
