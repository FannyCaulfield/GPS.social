'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { mapViewBounds, visibleFoundRelations, type MapRelation } from '@/lib/v3/map/network';

/** Lecture de la caméra : trois fois par seconde au plus, hors de React. */
const POLL_MS = 300;

/**
 * Mes relations retrouvées qui sont à l'écran (traits de près du look `poussiere`, 15/10).
 * Comme les tuiles : la caméra est lue dans `viewRef`, la liste ne change que quand l'ensemble des
 * relations visibles change (au plus trois fois par seconde pendant un déplacement) ; onglet caché :
 * rien n'est recalculé ; inactive (trop loin, autre look) : liste vide.
 */
export function useVisibleRelations({
  active,
  viewRef,
  size,
  relations,
}: {
  active: boolean;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  size: { width: number; height: number } | null;
  relations: readonly MapRelation[];
}): MapRelation[] {
  const [shown, setShown] = useState<MapRelation[]>([]);
  const keyRef = useRef('');

  useEffect(() => {
    if (!active || !size || relations.length === 0) {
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
      const indexes = visibleFoundRelations(relations, mapViewBounds([view.target[0], view.target[1]], view.zoom, size.width, size.height));
      const key = indexes.join(',');
      if (key === keyRef.current) return;
      keyRef.current = key;
      setShown(indexes.map((i) => relations[i]));
    };
    tick();
    const interval = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(interval);
  }, [active, size, relations, viewRef]);

  return shown;
}
