'use client';

import { useEffect, useState } from 'react';

/**
 * `prefers-reduced-motion: reduce` — pour ce que le CSS ne coupe pas seul (animations JavaScript,
 * transitions de caméra de la carte). false avant le montage, puis suit le réglage du système.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return reduced;
}
