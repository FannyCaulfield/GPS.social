'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { edgeArrow, sameEdgeArrow, type EdgeArrow } from '@/lib/v3/map/edgeArrow';

/** Lecture de la caméra : trois fois par seconde au plus, hors de React (comme les noms). */
const POLL_MS = 300;

/**
 * La flèche au bord vers un point hors de la partie visible (DK3, `edgeArrow`) : la caméra est lue
 * dans `viewRef`, l'état ne change que quand la flèche bouge d'au moins un demi-pixel ; onglet
 * caché : rien n'est recalculé ; inactive ou sans point : aucune flèche.
 */
export function useEdgeArrow({
  active,
  point,
  viewRef,
  size,
  rightInset,
  hidden,
}: {
  active: boolean;
  /** Lu à chaque lecture, hors de React (DK4 : la carte suit l'auteur, pas de flèche) ; vrai : aucune flèche. */
  hidden?: () => boolean;
  point: readonly [number, number] | null;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  size: { width: number; height: number } | null;
  rightInset: number;
}): EdgeArrow | null {
  const [arrow, setArrow] = useState<EdgeArrow | null>(null);
  const arrowRef = useRef<EdgeArrow | null>(null);

  useEffect(() => {
    const show = (next: EdgeArrow | null, scale: number) => {
      if (sameEdgeArrow(arrowRef.current, next, scale)) return;
      arrowRef.current = next;
      setArrow(next);
    };
    if (!active || !point || !size) {
      show(null, 1);
      return;
    }
    const tick = () => {
      if (document.hidden) return;
      const view = viewRef.current;
      if (!view) return;
      if (hidden?.()) {
        show(null, 2 ** view.zoom);
        return;
      }
      show(edgeArrow(point, view, size, rightInset), 2 ** view.zoom);
    };
    tick();
    const interval = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(interval);
  }, [active, point, viewRef, size, rightInset, hidden]);

  return arrow;
}
