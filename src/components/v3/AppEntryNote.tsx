'use client';

import { useEffect } from 'react';
import { currentAppLocation, noteAppEntry } from '@/lib/v3/appBack';

/**
 * Note la page par laquelle on entre dans l'app (04/12, P7) : « ← » d'une fiche de post ou de « Mon avis »
 * n'y revient pas en arrière (`appBackStaysInApp`). Posé par le layout de `/app`, qui reste monté d'une
 * page à l'autre : seul le premier montage du document compte.
 */
export function AppEntryNote() {
  useEffect(() => {
    noteAppEntry(currentAppLocation());
  }, []);
  return null;
}
