'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from '@/i18n/navigation';
import { subscribeProfileReturn, takeProfileReturn } from '@/lib/v3/ficheBack';
import type { ProfileSource } from '@/lib/v3/umami';

/**
 * Desktop (09/11) : pour l'écran qui ouvre des cartes de profil `source` (`owner` : laquelle de
 * ses sortes) — rouvrir la sienne quand la flèche d'une fiche ouverte depuis son étiquette arme le
 * billet de retour pour elle et pour cette page (`src/lib/v3/ficheBack.ts`). Vérifié au montage (l'écran
 * remonté après un retour de page) et à chaque billet armé.
 */
export function useProfileReturn<T>(source: ProfileSource, owner: string, reopen: (payload: T) => void): void {
  const pathname = usePathname();
  const reopenRef = useRef(reopen);
  reopenRef.current = reopen;
  useEffect(() => {
    const check = () => {
      const taken = takeProfileReturn(source, owner, pathname);
      if (taken) reopenRef.current(taken.payload as T);
    };
    check();
    return subscribeProfileReturn(check);
  }, [source, owner, pathname]);
}
