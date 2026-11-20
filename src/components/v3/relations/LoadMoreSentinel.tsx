'use client';

import { useEffect, useRef } from 'react';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * Déclenche `onVisible` quand le bas de la liste approche de l'écran (IntersectionObserver).
 * Racine = la zone qui défile (`<main>` du shell de l'app, Relations et Recherche) : sans elle, la
 * marge de 400px s'appliquait à la fenêtre, et `<main>` coupait tout ce qui dépasse, donc la suite
 * ne partait qu'une fois la sentinelle visible. Hors de `<main>` : la fenêtre.
 */
export function LoadMoreSentinel({ onVisible }: { onVisible: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onVisibleRef = useRef(onVisible);
  useEffect(() => {
    onVisibleRef.current = onVisible;
  }, [onVisible]);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onVisibleRef.current();
    }, { root: scrollRootOf(node), rootMargin: '400px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} aria-hidden="true" className="h-px" />;
}
