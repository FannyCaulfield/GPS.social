'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NetworkSyncProgress } from '@/hooks/useNetworkSyncProgress';
import { useSSE, type SSEImportJobData } from '@/hooks/useSSE';

/** Réseau d'une archive, d'après le type de job. */
export type ArchiveImportNetwork = 'twitter' | 'linkedin';

export type ArchiveImport = {
  jobId: string;
  network: ArchiveImportNetwork;
  createdAt: string | null;
  /** Même forme que l'avancement d'un sync : une SyncProgressLine l'affiche telle quelle. */
  progress: NetworkSyncProgress;
};

type ImportStats = { total?: number; processed?: number; progress?: number };

type LatestJob = {
  jobId: string;
  jobType?: string;
  createdAt?: string;
  status: string;
  stats?: ImportStats;
  totalItems?: number;
};

const POLL_MS = 4000;
const ACTIVE = new Set(['pending', 'processing']);

function numberOr(value: unknown, fallback: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Avancement d'un job d'import d'archive, ramené à la forme d'un sync. Exporté pour les tests.
 * - `stats.processed` / `stats.total` : relations traitées / à traiter (worker d'import) ;
 * - pourcentage : `stats.progress` du worker s'il est là (0–100), sinon processed / total ;
 * - `completed` → done, `failed` → ERR_JOB_FAILED, le reste → running.
 * Le `jobKey` est préfixé (`import:`) : il ne peut pas croiser celui d'un sync dans useSyncBar.
 */
export function importJobProgress(job: LatestJob): NetworkSyncProgress {
  const jobKey = `import:${job.jobId}`;
  const total = numberOr(job.stats?.total, numberOr(job.totalItems, null));
  const processed = numberOr(job.stats?.processed, null);
  const expected = total !== null && total > 0 ? total : null;

  if (job.status === 'failed') return { state: 'error', code: 'ERR_JOB_FAILED', jobKey };
  if (job.status === 'completed') return { state: 'done', fetched: processed ?? expected, expected, jobKey };

  const reported = numberOr(job.stats?.progress, null);
  const percent =
    reported !== null ? Math.min(99, Math.max(0, reported)) : expected !== null && processed !== null ? Math.min(99, Math.floor((processed / expected) * 100)) : null;
  return { state: 'running', fetched: processed, percent, expected, jobKey };
}

/** Types de job d'archive suivis, et le réseau de chacun. */
const ARCHIVE_JOB_TYPES = {
  large_file_import: 'twitter',
  linkedin_archive_import: 'linkedin',
} as const satisfies Record<string, ArchiveImportNetwork>;

type ArchiveJobType = keyof typeof ARCHIVE_JOB_TYPES;
const JOB_TYPES = Object.keys(ARCHIVE_JOB_TYPES) as ArchiveJobType[];

/**
 * Les derniers imports d'archive de la personne — le dernier de X ET le dernier de LinkedIn (décidé
 * le 21/09 : les deux ont leur barre, à côté de celles des syncs). GET /api/import-status?jobType=…
 * pour chaque type, au montage puis toutes les POLL_MS tant qu'un job tourne ; les SSE `importJob`
 * d'un job suivi mettent l'avancement à jour en direct, ceux d'un job inconnu font relire la route.
 * Le jobId n'est jamais stocké côté client. Le SSE ne s'ouvre qu'après la première lecture, et
 * seulement si un import tourne (le layout de l'app le monte à chaque arrivée, 04/11).
 */
export function useArchiveImportProgress(): {
  archives: ArchiveImport[];
  loaded: boolean;
  /** Relire tout de suite (après « Supprimer mon archive » : la ligne revient à « à importer »). */
  refresh: () => Promise<void>;
} {
  const [jobs, setJobs] = useState<Partial<Record<ArchiveJobType, LatestJob>>>({});
  const [loaded, setLoaded] = useState(false);
  // Le pendant de `active`, en état : c'est lui qui ouvre et ferme le SSE.
  const [following, setFollowing] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(true);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const results = await Promise.all(
        JOB_TYPES.map(async (jobType) => {
          const response = await fetch(`/api/import-status?jobType=${jobType}`, { cache: 'no-store' });
          if (!response.ok) throw new Error(`import-status ${response.status}`);
          const body = (await response.json().catch(() => null)) as { job?: LatestJob | null } | null;
          return [jobType, body?.job ?? null] as const;
        }),
      );
      const next: Partial<Record<ArchiveJobType, LatestJob>> = {};
      for (const [jobType, job] of results) if (job) next[jobType] = job;
      active.current = Object.values(next).some((job) => job && ACTIVE.has(job.status));
      setFollowing(active.current);
      setJobs(next);
      setLoaded(true);
    } catch {
      // Réseau coupé ou route en erreur : la prochaine lecture retentera ; l'écran garde le dernier
      // état connu.
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => {
      if (active.current) void refresh();
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const knownJobIds = Object.values(jobs).map((job) => job?.jobId);
  useSSE({
    onImportJob: (data: SSEImportJobData) => {
      // Job déjà suivi : l'événement porte l'avancement, pas besoin de relire la route. Job inconnu
      // (archive envoyée depuis un autre onglet) : on relit pour avoir son type et sa date.
      if (!knownJobIds.includes(data.jobId)) {
        active.current = true;
        void refresh();
        return;
      }
      setJobs((current) => {
        const next = { ...current };
        for (const jobType of JOB_TYPES) {
          const job = next[jobType];
          if (job?.jobId === data.jobId) {
            next[jobType] = { ...job, status: data.status || job.status, stats: { ...job.stats, ...data.stats } };
          }
        }
        return next;
      });
      active.current = true;
    },
  }, following);

  const archives: ArchiveImport[] = [];
  for (const jobType of JOB_TYPES) {
    const job = jobs[jobType];
    if (!job) continue;
    archives.push({ jobId: job.jobId, network: ARCHIVE_JOB_TYPES[jobType], createdAt: job.createdAt ?? null, progress: importJobProgress(job) });
  }
  return { archives, loaded, refresh };
}
