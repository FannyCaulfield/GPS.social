'use client';

import { useEffect, useRef, useState } from 'react';
import type { NetworkSyncProgress } from '@/hooks/useNetworkSyncProgress';
import { displayedPercent } from '@/lib/v3/syncDisplayProgress';

const TICK_MS = 500;
const STORAGE_PREFIX = 'op.v3.syncBarStart.';

/** Instant de départ de la barre pour ces jobs, gardé pour l'onglet (sessionStorage). */
function readStart(jobKey: string): number | null {
  try {
    const value = Number(window.sessionStorage.getItem(STORAGE_PREFIX + jobKey));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Vrai si une barre a déjà été affichée pour ces jobs dans cet onglet : SyncWaitingScreen garde
 * ainsi à l'écran un réseau suivi plus tôt (Mastodon) quand on revient d'en connecter un autre.
 */
export function hasBarStart(jobKey: string): boolean {
  return readStart(jobKey) !== null;
}

function writeStart(jobKey: string, startedAt: number) {
  try {
    window.sessionStorage.setItem(STORAGE_PREFIX + jobKey, String(startedAt));
  } catch {
    // Stockage bloqué : un rechargement relancera le délai, rien de plus.
  }
}

/**
 * Valeur de la barre de récupération d'un réseau (décidé le 21/09) : au moins 30 s pour se
 * remplir (MIN_SYNC_DISPLAY_MS), l'avancement réel du worker quand il le publie — voir src/lib/v3/syncDisplayProgress.ts.
 * `filled` : barre pleine, c'est-à-dire sync fini ET délai écoulé ; c'est seulement alors que
 * l'écran annonce la fin. La valeur ne recule jamais.
 *
 * Rechargement : le délai court depuis le PREMIER affichage de la barre pour ces jobs, pas depuis
 * le montage. L'instant est gardé en sessionStorage sous `jobKey` (ids des jobs) : recharger à 20 s
 * reprend à 20 s, recharger après le délai avec un sync fini remplit la barre aussitôt. Horloge
 * du navigateur seulement (pas `createdAt` du serveur : un décalage d'horloge fausserait le délai).
 * Autre onglet ou stockage bloqué : le délai repart du montage.
 */
export function useSyncBar(progress: NetworkSyncProgress): { percent: number; filled: boolean } {
  const failed = progress.state === 'error';
  const jobKey = progress.state === 'running' || progress.state === 'done' || progress.state === 'error' ? (progress.jobKey ?? null) : null;
  const [filled, setFilled] = useState(false);

  const startedAt = useRef<number | null>(null);
  const anchoredKey = useRef<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (startedAt.current === null) startedAt.current = Date.now();
    if (!jobKey || anchoredKey.current === jobKey) return;
    anchoredKey.current = jobKey;
    const stored = readStart(jobKey);
    if (stored !== null && stored < startedAt.current) startedAt.current = stored;
    else writeStart(jobKey, startedAt.current);
    setElapsed(Date.now() - startedAt.current);
  }, [jobKey]);

  useEffect(() => {
    if (startedAt.current === null) startedAt.current = Date.now();
    if (failed || filled) return;
    const interval = window.setInterval(() => setElapsed(Date.now() - startedAt.current!), TICK_MS);
    return () => window.clearInterval(interval);
  }, [failed, filled]);

  const realPercent = progress.state === 'running' ? progress.percent : null;
  const shown = useRef(0);
  shown.current = Math.max(shown.current, displayedPercent(progress.state, elapsed, realPercent));

  useEffect(() => {
    if (progress.state === 'done' && shown.current >= 100) setFilled(true);
  }, [progress.state, elapsed]);

  return { percent: filled ? 100 : shown.current, filled };
}
