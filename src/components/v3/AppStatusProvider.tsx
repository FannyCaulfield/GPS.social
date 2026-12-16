'use client';

import { useMemo, useRef, type ReactNode } from 'react';
import { AppStatusContext, type AppStatusContextValue, type AppStatusStore } from '@/hooks/useAppStatus';
import { useArchiveImportCore } from '@/hooks/useArchiveImportProgress';
import type { AppStatusSnapshot } from '@/lib/services/appStatusService';

/**
 * L'état de la personne lu par le layout de `/app` (`appStatusService.snapshot`), passé à tous les
 * écrans du shell (lot 3 de la charge, piste 9, 16/12/2026). Avant lui, chaque arrivée sur `/app`
 * relisait six routes (newsletter, statut des syncs, deux statuts d'archive, suivi, retrait) ; ce
 * qui ne tourne pas n'est plus relu. Les archives sont suivies ici une seule fois (le bandeau du
 * haut, Relations et les Réglages lisaient chacun les leurs).
 */
export function AppStatusProvider({ snapshot, children }: { snapshot: AppStatusSnapshot; children: ReactNode }) {
  const store = useRef<AppStatusStore>({
    syncJobs: snapshot.syncJobs,
    followJob: snapshot.followJob,
    unfollowJob: snapshot.unfollowJob,
  }).current;
  const archive = useArchiveImportCore({ enabled: true, initial: snapshot.archiveJobs });
  const value = useMemo<AppStatusContextValue>(() => ({ store, archive }), [store, archive]);
  return <AppStatusContext.Provider value={value}>{children}</AppStatusContext.Provider>;
}
