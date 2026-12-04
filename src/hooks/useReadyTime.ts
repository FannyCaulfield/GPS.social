'use client';

import { useEffect, useRef, useState } from 'react';
import { perfReadyRange, trackUmami, type PerfScreen, type UmamiEventData } from '@/lib/v3/umami';

/** Envoie le temps, mesuré à l'image qui suit (le navigateur a peint) ; rien si l'onglet a été caché. */
function sendReadyTime(screen: PerfScreen, start: number, wasHidden: () => boolean, data?: UmamiEventData) {
  requestAnimationFrame(() => {
    if (wasHidden()) return;
    const ms = Math.round(performance.now() - start);
    trackUmami(`perf_${screen}_ready_${perfReadyRange(ms)}`, { ...data, ms });
  });
}

/**
 * Le temps d'attente d'un écran (02/12) : de son ouverture dans l'app (le premier rendu du composant)
 * à son premier affichage utile (`ready` passe à true : la carte dessinée, les premiers posts, la
 * fiche lue). Umami : `perf_<écran>_ready_<tranche>` `{ms}` (`perfReadyRange`), une fois par ouverture.
 *
 * Rien ne part :
 * - si `enabled` est faux à l'ouverture (rien à attendre : un feed repris de la mémoire, `/discover`) ;
 * - si l'onglet a été caché pendant l'attente (le navigateur ralentit un onglet caché) ;
 * - si l'écran n'est jamais prêt (erreur : `*_load_error`), ou quitté avant.
 *
 * Le chargement de la page elle-même (téléchargement, premier affichage du navigateur) n'est pas
 * compté ici : c'est l'onglet Performance d'Umami (`data-performance`).
 */
export function useReadyTime(screen: PerfScreen, { ready, enabled = true, data }: { ready: boolean; enabled?: boolean; data?: UmamiEventData }) {
  const [start] = useState(() => (typeof performance === 'undefined' ? 0 : performance.now()));
  const [measured] = useState(enabled);
  const sentRef = useRef(false);
  const hiddenRef = useRef(false);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    if (!measured) return;
    if (document.visibilityState === 'hidden') hiddenRef.current = true;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenRef.current = true;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [measured]);

  useEffect(() => {
    if (!measured || !ready || sentRef.current) return;
    sentRef.current = true;
    sendReadyTime(screen, start, () => hiddenRef.current, dataRef.current);
  }, [measured, ready, screen, start]);
}

/**
 * La même mesure, pour une attente qui ne suit pas un composant (une carte de profil ouverte par un tap,
 * lue par un hook qui reste monté) : `startReadyTime` à la demande, puis `done` quand la réponse est
 * affichée, ou `cancel` (erreur, carte fermée ou remplacée). Le premier des deux l'emporte.
 */
export function startReadyTime(screen: PerfScreen): { done: (data?: UmamiEventData) => void; cancel: () => void } {
  const start = performance.now();
  let hidden = document.visibilityState === 'hidden';
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') hidden = true;
  };
  document.addEventListener('visibilitychange', onVisibility);
  let finished = false;
  const finish = () => {
    if (finished) return false;
    finished = true;
    document.removeEventListener('visibilitychange', onVisibility);
    return true;
  };
  return {
    done: (data) => {
      if (finish()) sendReadyTime(screen, start, () => hidden, data);
    },
    cancel: () => {
      finish();
    },
  };
}
