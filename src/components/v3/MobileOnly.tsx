'use client';

import type { ReactNode } from 'react';
import { useDesktopLayout } from '@/hooks/useIsDesktop';

/**
 * Ce qui n'existe que sous le seuil desktop (DK2) : monté une fois la largeur connue, et seulement
 * sous 1024px — jamais au rendu serveur, ni un instant sur un ordinateur. Sur un téléphone, le
 * contenu arrive au rendu client qui suit l'hydratation (la fiche de `?community=`, qui s'ouvre en
 * sheet, s'ouvre donc un rendu plus tard qu'avant DK2, sans autre changement).
 */
export function MobileOnly({ children }: { children: ReactNode }) {
  return useDesktopLayout() === false ? <>{children}</> : null;
}
