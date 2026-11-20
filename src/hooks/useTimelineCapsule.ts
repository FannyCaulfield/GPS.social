'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { TIMELINE_CAPSULE_MS, timelineCapsuleShows } from '@/lib/v3/feedScreen';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * La capsule de temps de Feeds : visible pendant le défilement de la zone qui défile (`<main>`,
 * retrouvée depuis `anchorRef`) et 3 s après le dernier mouvement (règle : `timelineCapsuleShows`).
 * Écouteur passif ; l'état ne change qu'à l'apparition et à la disparition, jamais à chaque pixel
 * (chaque mouvement ne fait que relancer le minuteur). Une autre liste (pastille, chargement)
 * l'efface aussitôt.
 */
export function useTimelineCapsule(anchorRef: RefObject<HTMLElement | null>, list: string): boolean {
  const [visible, setVisible] = useState(false);
  const shown = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const main = scrollRootOf(anchorRef.current);
    if (!main) return;
    let previousTop = main.scrollTop;
    const onScroll = () => {
      const top = main.scrollTop;
      const show = timelineCapsuleShows(previousTop, top);
      previousTop = top;
      if (!show) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        shown.current = false;
        setVisible(false);
      }, TIMELINE_CAPSULE_MS);
      if (!shown.current) {
        shown.current = true;
        setVisible(true);
      }
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      main.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer.current);
    };
  }, [anchorRef]);

  useEffect(() => {
    window.clearTimeout(timer.current);
    shown.current = false;
    setVisible(false);
  }, [list]);

  return visible;
}
