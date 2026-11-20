'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';

/**
 * « Découvrir ma position » (overlay de position de `/app`) et la carte posée dessous sont deux
 * composants voisins : la carte inscrit ce que fait « localiser », l'overlay l'appelle. Sans carte
 * inscrite (WebGL absent, carte en erreur), l'appel ne fait rien : l'overlay se ferme sur la vue
 * d'ensemble (14/10).
 */
type MapActions = { setLocalize: (run: (() => void) | null) => void; localize: () => void };

const MapActionsContext = createContext<MapActions | null>(null);

export function MapActionsProvider({ children }: { children: ReactNode }) {
  const runRef = useRef<(() => void) | null>(null);
  const value = useMemo<MapActions>(
    () => ({
      setLocalize: (run) => {
        runRef.current = run;
      },
      localize: () => runRef.current?.(),
    }),
    [],
  );
  return <MapActionsContext.Provider value={value}>{children}</MapActionsContext.Provider>;
}

/** Pour l'overlay : recentrer la carte sur ma position (rien sans carte). */
export function useMapLocalize(): () => void {
  const actions = useContext(MapActionsContext);
  return useCallback(() => actions?.localize(), [actions]);
}

/** Pour la carte : ce que fait « localiser ». */
export function useProvideMapLocalize(run: () => void) {
  const actions = useContext(MapActionsContext);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!actions) return;
    actions.setLocalize(() => runRef.current());
    return () => actions.setLocalize(null);
  }, [actions]);
}
