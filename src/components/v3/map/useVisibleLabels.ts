'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { placeLabels, type LabelCandidate, type LabelReserve } from '@/lib/v3/map/network';

/** Lecture de la caméra : trois fois par seconde au plus, hors de React. */
const POLL_MS = 300;

/**
 * Les noms à afficher (placeLabels) : comme les tuiles et les traits, la caméra est lue dans
 * `viewRef` ; la liste ne change que quand l'ensemble des noms placés change ; onglet caché : rien
 * n'est recalculé ; inactive (échelle Carte) : liste vide. `candidates` est rangé du plus gros degré
 * au plus petit.
 */
export function useVisibleLabels<T extends LabelCandidate>({
  active,
  viewRef,
  size,
  candidates,
  fontPx,
  offsetPx,
  max,
  anchor,
  reserve,
}: {
  active: boolean;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  size: { width: number; height: number } | null;
  candidates: readonly T[];
  fontPx: number;
  offsetPx: number;
  /** Noms au plus (défaut : celui de placeLabels). */
  max?: number;
  /** `middle` : centrés sur le point (les bulles des sous-communautés, C5). */
  anchor?: 'start' | 'middle';
  /** Des noms placés ailleurs, à ne jamais chevaucher (les sous-communautés, 18/12). */
  reserve?: LabelReserve;
}): T[] {
  const [shown, setShown] = useState<T[]>([]);
  const keyRef = useRef('');

  useEffect(() => {
    if (!active || !size || candidates.length === 0) {
      if (keyRef.current !== '') {
        keyRef.current = '';
        setShown([]);
      }
      return;
    }
    const tick = () => {
      if (document.hidden) return;
      const view = viewRef.current;
      if (!view) return;
      const indexes = placeLabels(candidates, { target: [view.target[0], view.target[1]], zoom: view.zoom, ...size }, { fontPx, offsetPx, max, anchor, reserve });
      const key = indexes.join(',');
      if (key === keyRef.current) return;
      keyRef.current = key;
      setShown(indexes.map((i) => candidates[i]));
    };
    tick();
    const interval = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(interval);
  }, [active, size, candidates, viewRef, fontPx, offsetPx, max, anchor, reserve]);

  return shown;
}
