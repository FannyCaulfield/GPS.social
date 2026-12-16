'use client';

import { createContext, useContext } from 'react';
import type { ArchiveImport } from '@/hooks/useArchiveImportProgress';
import type { AppStatusSnapshot } from '@/lib/services/appStatusService';
import type { FollowJobView } from '@/lib/types/followJob';
import type { UnfollowJobView } from '@/lib/types/unfollowJob';

/** Les jobs de sync, dans la forme de `GET /api/network-sync/status` (`jobs`). */
export type AppSyncJobs = NonNullable<AppStatusSnapshot['syncJobs']>;

/**
 * Le dernier état connu de la personne, gardé pour tout le shell de l'app (lot 3 de la charge,
 * piste 9) : lu par le layout, puis tenu à jour par les hooks qui relisent ou reçoivent le SSE.
 * Un écran qui se monte part de lui au lieu de relire la route ; `undefined` = inconnu (lecture du
 * layout en échec) : il relit alors la route, comme avant. Un objet muable, pas un état React : le
 * lire ne rend rien, l'écrire ne fait rien rendre (seuls les montages suivants le lisent).
 */
export type AppStatusStore = {
  syncJobs: AppSyncJobs | undefined;
  followJob: FollowJobView | null | undefined;
  unfollowJob: UnfollowJobView | null | undefined;
};

export type ArchiveImportState = {
  archives: ArchiveImport[];
  loaded: boolean;
  /** Relire tout de suite (après « Supprimer mon archive », après un dépôt). */
  refresh: () => Promise<void>;
};

export type AppStatusContextValue = {
  store: AppStatusStore;
  /** Les archives X et LinkedIn : un seul suivi pour tout le shell (bandeau, Relations, Réglages). */
  archive: ArchiveImportState;
};

export const AppStatusContext = createContext<AppStatusContextValue | null>(null);

/** Hors du shell de l'app (onboarding, `/discover`, aperçus de l'admin) : null, chaque hook lit sa route. */
export function useAppStatus(): AppStatusContextValue | null {
  return useContext(AppStatusContext);
}
