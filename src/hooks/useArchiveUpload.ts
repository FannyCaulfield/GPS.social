'use client';

import { useCallback, useRef, useState } from 'react';
import { ClientError, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import { prepareArchive, type ArchiveNetwork, type PreparedArchive } from '@/lib/v3/archive/prepareArchive';
import { sendArchive } from '@/lib/v3/archive/sendArchive';

/**
 * Parcours d'un dépôt d'archive, sans interface :
 *   idle → reading → consent → sending → (queued | error)
 * - reading : lecture du fichier dans le navigateur (décompression, détection X / LinkedIn) ;
 * - consent : fichier reconnu, en attente de l'accord de la personne — rien n'est encore parti ;
 * - sending : envoi, avec progression si le navigateur la connaît ;
 * - queued  : le serveur a créé le job. L'identifiant n'est PAS conservé : l'écran d'attente le
 *   retrouve par GET /api/import-status.
 *
 * `ERR_UPLOAD_JOB_IN_PROGRESS` n'est pas une erreur pour la personne : un import tourne déjà, on
 * rejoint l'attente comme après un succès (`queued` avec `alreadyRunning`).
 * Rien n'est relancé tout seul : un rafraîchissement repart de `idle`.
 */
export type ArchiveUploadState =
  | { phase: 'idle' }
  | { phase: 'reading' }
  | { phase: 'consent'; network: ArchiveNetwork }
  | { phase: 'sending'; network: ArchiveNetwork; progress: number | undefined }
  | { phase: 'queued'; network: ArchiveNetwork; alreadyRunning: boolean }
  /** `canResend` : erreur `retry` pendant l'envoi — l'archive lue est gardée pour un nouvel essai. */
  | { phase: 'error'; code: ErrorCode; network?: ArchiveNetwork; canResend: boolean };

export type ArchiveUploadCallbacks = {
  onQueued?: (network: ArchiveNetwork, alreadyRunning: boolean) => void;
  onError?: (code: ErrorCode, network?: ArchiveNetwork) => void;
};

export function useArchiveUpload({ onQueued, onError }: ArchiveUploadCallbacks = {}) {
  const [state, setState] = useState<ArchiveUploadState>({ phase: 'idle' });
  // L'archive préparée reste hors de l'état : un FormData de plusieurs centaines de Mo n'a rien à
  // faire dans un rendu, et l'accord de la personne doit envoyer exactement ce qui a été lu.
  const prepared = useRef<PreparedArchive | null>(null);

  const fail = useCallback(
    (code: ErrorCode, network?: ArchiveNetwork) => {
      const canResend = prepared.current !== null && getErrorRecovery(code) === 'retry';
      if (!canResend) prepared.current = null;
      setState({ phase: 'error', code, network, canResend });
      onError?.(code, network);
    },
    [onError],
  );

  const selectFile = useCallback(
    async (file: File) => {
      setState({ phase: 'reading' });
      try {
        const archive = await prepareArchive(file);
        prepared.current = archive;
        setState({ phase: 'consent', network: archive.network });
      } catch (error) {
        if (!(error instanceof ClientError)) console.error('[upload-archive] lecture impossible', error);
        fail(error instanceof ClientError ? error.code : 'ERR_CLIENT_FILE_UNSUPPORTED');
      }
    },
    [fail],
  );

  const accept = useCallback(async () => {
    const archive = prepared.current;
    if (!archive) return;
    setState({ phase: 'sending', network: archive.network, progress: undefined });

    const result = await sendArchive(archive, (progress) =>
      setState((current) => (current.phase === 'sending' ? { ...current, progress } : current)),
    );

    if (result.status === 'queued' || result.code === 'ERR_UPLOAD_JOB_IN_PROGRESS') {
      const alreadyRunning = result.status === 'error';
      prepared.current = null;
      setState({ phase: 'queued', network: archive.network, alreadyRunning });
      onQueued?.(archive.network, alreadyRunning);
      return;
    }
    fail(result.code, archive.network);
  }, [fail, onQueued]);

  /** Refus du consentement, ou retour après une erreur : on repart d'un sélecteur vide. */
  const reset = useCallback(() => {
    prepared.current = null;
    setState({ phase: 'idle' });
  }, []);

  // `accept` renvoie aussi l'archive gardée après une erreur `retry` (état `canResend`).
  return { state, selectFile, accept, reset };
}
