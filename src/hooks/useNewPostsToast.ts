'use client';

import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent, type RefObject } from 'react';
import { NEW_POSTS_TOAST_MS, newPostsToastOpens, reachedListTop } from '@/lib/v3/newPostsToast';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * Le bandeau « N nouveaux posts » : visible 5 s, puis il laisse sa place à la capsule de temps (28/12 ;
 * règles : `src/lib/v3/newPostsToast.ts`). `count` : les posts en attente (0 : pas de bandeau).
 *
 * Les 5 s ne comptent que si l'onglet du navigateur est visible, et s'arrêtent tant que le bandeau a le
 * survol de la souris ou le focus clavier (`hold`, à poser autour de lui) ; elles reprennent où elles en
 * étaient.
 */
export function useNewPostsToast(count: number, anchorRef: RefObject<HTMLElement | null>) {
  /** Un numéro par affichage (0 : fermé) : un nouvel affichage repart pour 5 s. */
  const [run, setRun] = useState(0);
  const runs = useRef(0);
  const lastShown = useRef(0);
  const countRef = useRef(count);
  const open = useCallback(() => {
    lastShown.current = countRef.current;
    runs.current += 1;
    setRun(runs.current);
  }, []);

  useEffect(() => {
    countRef.current = count;
    if (count === 0) {
      lastShown.current = 0;
      setRun(0);
    } else if (newPostsToastOpens(count, lastShown.current)) {
      open();
    }
  }, [count, open]);

  // Remonté en haut de la liste : le bandeau revient.
  const shown = run > 0 && count > 0;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const scroller = scrollRootOf(anchorRef.current);
    if (!scroller) return;
    let previousTop = scroller.scrollTop;
    const onScroll = () => {
      const top = scroller.scrollTop;
      if (reachedListTop(previousTop, top) && countRef.current > 0 && !shownRef.current) open();
      previousTop = top;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [anchorRef, open]);

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  const heldRef = useRef(held);
  heldRef.current = held;
  const sync = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!shown) {
      // Retiré sous la souris ou le focus : aucun événement de sortie ne vient.
      setHovered(false);
      setFocused(false);
      return;
    }
    let remaining = NEW_POSTS_TOAST_MS;
    let startedAt: number | null = null;
    let timer: number | undefined;
    const update = () => {
      const counting = document.visibilityState === 'visible' && !heldRef.current;
      if (counting === (startedAt !== null)) return;
      if (counting) {
        startedAt = Date.now();
        timer = window.setTimeout(() => setRun(0), remaining);
      } else {
        window.clearTimeout(timer);
        remaining = Math.max(0, remaining - (Date.now() - (startedAt ?? Date.now())));
        startedAt = null;
      }
    };
    sync.current = update;
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      sync.current = () => undefined;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [shown, run]);
  useEffect(() => sync.current(), [held]);

  const hold = {
    // La souris seulement : un doigt n'a pas de survol.
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setHovered(true);
    },
    onPointerLeave: () => setHovered(false),
    onFocus: (event: FocusEvent) => {
      if (event.target.matches(':focus-visible')) setFocused(true);
    },
    onBlur: () => setFocused(false),
  };
  return { shown, hold };
}
