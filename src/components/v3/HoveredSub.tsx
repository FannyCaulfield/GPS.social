'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

/**
 * **La sous-communauté survolée** (DK6, esquisse D7 `139:9193`, 05/11 ; la fiche et la carte
 * liées) : une pilule de la fiche du panneau survolée allume sa bulle sur la carte ; une bulle
 * survolée sur la carte allume sa pilule. À part du reste de l'état, comme le lien feed → carte : il
 * change à chaque survol, la carte et la fiche seules le lisent. Null : rien de survolé (et sur mobile).
 */
const HoveredSubContext = createContext<string | null>(null);
const SetHoveredSubContext = createContext<(key: string | null) => void>(() => undefined);

export function HoveredSubProvider({ children }: { children: ReactNode }) {
  const [hovered, setHovered] = useState<string | null>(null);
  return (
    <SetHoveredSubContext.Provider value={setHovered}>
      <HoveredSubContext.Provider value={hovered}>{children}</HoveredSubContext.Provider>
    </SetHoveredSubContext.Provider>
  );
}

/** La sous-communauté survolée, dans la fiche du panneau ou sur la carte (clé `C.k`) ; null : aucune. */
export function useHoveredSub(): string | null {
  return useContext(HoveredSubContext);
}

/** Dire quelle sous-communauté est survolée (null : plus aucune) ; stable. */
export function useSetHoveredSub(): (key: string | null) => void {
  return useContext(SetHoveredSubContext);
}
