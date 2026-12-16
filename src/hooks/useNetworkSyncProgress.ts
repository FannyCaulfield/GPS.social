'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStatus, type AppSyncJobs } from '@/hooks/useAppStatus';
import { useSSE, type SSENetworkSyncData } from '@/hooks/useSSE';
import type { ErrorCode } from '@/lib/client-errors';
import { responseErrorCode } from '@/lib/v3/archive/sendArchive';
import { rememberFailedRoute } from '@/lib/v3/umami';

/** Providers de GET /api/network-sync/status (`fediverse` y est ramené à `mastodon`). */
export type SyncStatusProvider = 'bluesky' | 'mastodon' | 'fediverse' | 'youtube';

/** Providers des jobs de sync, tels que la route et le worker les nomment. */
export type SyncJobsProvider = 'bluesky' | 'mastodon' | 'youtube';

/** Un sync Fediverse est un job `mastodon`. */
export function toJobsProvider(provider: SyncStatusProvider): SyncJobsProvider {
  return provider === 'fediverse' ? 'mastodon' : provider;
}

/**
 * Avancement de la récupération d'un réseau par API (Mastodon, Bluesky, YouTube…), pour l'écran
 * « compte connecté ».
 * - `starting` : aucun job encore — la mise en file au signIn n'est pas attendue, la première
 *   lecture peut la devancer ;
 * - `running`  : au moins un job non terminé. `fetched` = comptes récupérés si le worker les
 *   compte (payload `fetched_total`), sinon null. Le worker ne connaît pas le total à l'avance :
 *   pas de pourcentage ;
 * - `done`     : tous les jobs terminés, au moins un `success` / `partial` ;
 * - `error`    : tous terminés sans succès (`ERR_JOB_FAILED`, `ERR_AUTH_REAUTH_REQUIRED`), ou la
 *   route de statut échoue plusieurs fois de suite.
 * `jobKey` identifie les jobs suivis (leurs ids) : useSyncBar s'en sert pour retrouver, après un
 * rechargement, l'instant où la barre a démarré.
 *
 * Sources : GET /api/network-sync/status au montage puis toutes les POLL_MS tant que ce n'est pas
 * fini, et relu aussitôt à chaque événement SSE `networkSync`.
 *
 * Ce que le worker publie en SSE (openportability-worker, src/network/jobProcessor.ts) :
 * - `main` au 21/09/2026 : démarrage, fin de la phase abonnés, issue — sans pourcentage ;
 * - branche `enhancement/network-sync-progress` : en plus, pendant la récupération, au plus un
 *   événement toutes les 2 s avec `metadata.progress_percent` (0–99, d'après les totaux annoncés
 *   par le fournisseur), `expected_total` (ce que le sync lira vraiment) et `fetched_total`.
 * La route de statut ne porte ni l'un ni l'autre pendant que ça tourne (les compteurs en cours
 * sont dans `jobs.network_sync_runs`). `fetched` et `percent` viennent donc du dernier événement
 * SSE ; sans worker à jour, `percent` reste null et l'écran retombe sur la barre au temps.
 *
 * Lire cette route passe `has_onboarded` à true dès qu'un sync a réussi (networkSyncStatusService) :
 * voulu (décidé le 21/09) — le drapeau ouvre la partie suivante, il ne ferme plus l'import d'archive
 * (/api/upload/large-files garde désormais sur « archive X déjà importée »).
 */
export type NetworkSyncProgress =
  | { state: 'loading' }
  | { state: 'starting' }
  /**
   * `percent` : avancement réel publié par le worker (SSE `progress_percent`, 0–99), si connu.
   * `expected` : relations que le sync lira vraiment (SSE `expected_total` : totaux annoncés par le
   * fournisseur, plafonnés par la pagination du worker), si connu.
   */
  | { state: 'running'; fetched: number | null; percent: number | null; expected: number | null; jobKey: string }
  | { state: 'done'; fetched: number | null; expected: number | null; jobKey: string }
  /** `jobKey` absent : c'est la route de statut elle-même qui a échoué. */
  | { state: 'error'; code: ErrorCode; jobKey?: string };

type JobView = {
  id: string;
  provider: SyncJobsProvider;
  createdAt: string;
  status: string;
  done: boolean;
  processedItems: number | null;
  followersFetched: number | null;
  followingsFetched: number | null;
  expectedTotal?: number | null;
  code?: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED';
};

const POLL_MS = 4000;
/** Échecs consécutifs de la route avant d'afficher une erreur (une coupure brève ne compte pas). */
const MAX_FAILURES = 3;

function jobFetched(job: JobView): number | null {
  if (job.processedItems !== null) return job.processedItems;
  if (job.followersFetched === null && job.followingsFetched === null) return null;
  return (job.followersFetched ?? 0) + (job.followingsFetched ?? 0);
}

/** Exporté pour les tests. */
export function summarizeJobs(jobs: JobView[]): NetworkSyncProgress {
  if (jobs.length === 0) return { state: 'starting' };

  const sum = (values: (number | null)[]) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
  };
  const fetched = sum(jobs.map(jobFetched));
  // Tous les jobs doivent annoncer leur total, sinon la somme serait fausse.
  const expected = jobs.every((job) => typeof job.expectedTotal === 'number') ? sum(jobs.map((job) => job.expectedTotal ?? null)) : null;
  const jobKey = jobs.map((job) => job.id).sort().join('+');

  if (jobs.some((job) => !job.done)) return { state: 'running', fetched, percent: null, expected, jobKey };
  if (jobs.some((job) => job.status === 'success' || job.status === 'partial')) return { state: 'done', fetched, expected, jobKey };
  const reauth = jobs.some((job) => job.code === 'ERR_AUTH_REAUTH_REQUIRED');
  return { state: 'error', code: reauth ? 'ERR_AUTH_REAUTH_REQUIRED' : 'ERR_JOB_FAILED', jobKey };
}

/** Le job attendu d'un réseau : en cours, ou fini et créé depuis `since` (ms). Exporté pour les tests. */
export function isAwaitedJob(job: Pick<JobView, 'provider' | 'done' | 'createdAt'>, provider: SyncJobsProvider, since?: number): boolean {
  if (job.provider !== provider) return false;
  if (!job.done || since === undefined) return true;
  const createdAt = Date.parse(job.createdAt);
  return Number.isNaN(createdAt) || createdAt >= since;
}

/** Avancement d'un réseau, et l'instant de son plus ancien job (ordre d'affichage). */
export type ProviderSyncProgress = { provider: SyncJobsProvider; progress: NetworkSyncProgress; createdAt: string | null };

type SseState = { fetched: number | null; percent: number | null; expected: number | null };

/** Regroupe les jobs de la route par provider. Exporté pour les tests. */
export function groupJobs(jobs: JobView[]): Map<SyncJobsProvider, JobView[]> {
  const groups = new Map<SyncJobsProvider, JobView[]>();
  for (const job of jobs) groups.set(job.provider, [...(groups.get(job.provider) ?? []), job]);
  return groups;
}

function mergeSse(progress: NetworkSyncProgress, sse: SseState | undefined): NetworkSyncProgress {
  if (!sse || (progress.state !== 'running' && progress.state !== 'done')) return progress;
  const fetched = sse.fetched !== null ? Math.max(progress.fetched ?? 0, sse.fetched) : progress.fetched;
  const expected = sse.expected ?? progress.expected;
  return progress.state === 'running'
    ? { ...progress, fetched, percent: sse.percent, expected }
    : { ...progress, fetched, expected };
}

/**
 * Avancement de TOUS les syncs de la personne — un par réseau (dernier job de chaque provider,
 * GET /api/network-sync/status sans filtre). Connecter Bluesky pendant l'import Mastodon : les
 * deux avancent côte à côte (décidé le 21/09).
 *
 * `awaiting` : le réseau qui vient d'être connecté. Tant qu'il n'a pas de job (mise en file au
 * signIn pas encore visible), il est `starting` et la lecture continue. `awaitingSince` (ms) : un
 * job déjà fini et créé avant cet instant est celui d'une connexion précédente, il ne compte pas
 * comme le job attendu (un job en cours compte toujours : la mise en file est dédoublonnée).
 * La lecture s'arrête quand plus aucun job ne tourne et que `awaiting` a son job ; le SSE ne
 * s'ouvre qu'après la première lecture, et seulement si quelque chose tourne (sheet de fin de
 * récupération de l'app, 03/11 : rien de gardé ouvert quand aucun sync n'est en cours). Trois
 * échecs de suite de la route : `routeError`.
 */
export function useNetworkSyncProgresses(
  awaiting: SyncStatusProvider | null,
  { awaitingSince }: { awaitingSince?: number } = {},
): {
  entries: ProviderSyncProgress[];
  loaded: boolean;
  routeError: ErrorCode | null;
} {
  const awaitingProvider = awaiting ? toJobsProvider(awaiting) : null;
  const [jobs, setJobs] = useState<JobView[] | null>(null);
  const [routeError, setRouteError] = useState<ErrorCode | null>(null);
  const [sse, setSse] = useState<Partial<Record<SyncJobsProvider, SseState>>>({});
  // Le pendant de `finished`, en état : c'est lui qui ouvre et ferme le SSE.
  const [following, setFollowing] = useState(false);
  const failures = useRef(0);
  const finished = useRef(false);
  const inFlight = useRef(false);
  // Dans le shell de l'app (lot 3 de la charge, 16/12) : la première lecture est celle du layout,
  // et chaque lecture faite ici la remplace (Relations y lit ses bandeaux de reconnexion).
  const store = useAppStatus()?.store ?? null;
  const fromLayout = useRef(store?.syncJobs);

  const refresh = useCallback(async () => {
    if (finished.current || inFlight.current) return;
    inFlight.current = true;
    try {
      let next: JobView[];
      if (fromLayout.current !== undefined) {
        next = fromLayout.current as JobView[];
        fromLayout.current = undefined;
      } else {
        const response = await fetch('/api/network-sync/status', { cache: 'no-store' });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) throw responseErrorCode(response.status, body);
        next = ((body as { jobs?: JobView[] } | null)?.jobs ?? []) as JobView[];
        if (store) store.syncJobs = next as AppSyncJobs;
      }

      failures.current = 0;
      const stillWaiting = awaitingProvider !== null && !next.some((job) => isAwaitedJob(job, awaitingProvider, awaitingSince));
      if (!stillWaiting && next.every((job) => job.done)) finished.current = true;
      setFollowing(!finished.current);
      setJobs(next);
    } catch (error) {
      failures.current += 1;
      if (failures.current >= MAX_FAILURES) {
        finished.current = true;
        setFollowing(false);
        const code = typeof error === 'string' ? (error as ErrorCode) : 'ERR_NET_OFFLINE';
        rememberFailedRoute(code, '/api/network-sync/status');
        setRouteError(code);
      }
    } finally {
      inFlight.current = false;
    }
  }, [awaitingProvider, awaitingSince, store]);

  useEffect(() => {
    // Le job attendu a changé : la lecture reprend, même si elle s'était arrêtée.
    finished.current = false;
    void refresh();
    const interval = window.setInterval(() => {
      if (finished.current) window.clearInterval(interval);
      else if (!document.hidden) void refresh();
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [refresh]);

  useSSE({
    onNetworkSync: (data: SSENetworkSyncData) => {
      const provider = data.provider as string;
      if (provider !== 'bluesky' && provider !== 'mastodon' && provider !== 'youtube') return;
      const metadata = data.metadata ?? {};
      const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
      setSse((current) => {
        const previous = current[provider] ?? { fetched: null, percent: null, expected: null };
        const fetched = number(metadata.fetched_total);
        const percent = number(metadata.progress_percent);
        return {
          ...current,
          [provider]: {
            fetched: fetched !== null ? Math.max(previous.fetched ?? 0, fetched) : previous.fetched,
            percent: percent !== null ? Math.max(previous.percent ?? 0, Math.min(99, percent)) : previous.percent,
            expected: number(metadata.expected_total) ?? previous.expected,
          },
        };
      });
      // Un nouveau job (autre réseau connecté entre-temps) relance la lecture.
      finished.current = false;
      void refresh();
    },
  }, following);

  const entries: ProviderSyncProgress[] = [];
  for (const [provider, group] of groupJobs(jobs ?? [])) {
    const createdAt = group.map((job) => job.createdAt).sort()[0] ?? null;
    entries.push({ provider, progress: mergeSse(summarizeJobs(group), sse[provider]), createdAt });
  }
  return { entries, loaded: jobs !== null, routeError };
}
