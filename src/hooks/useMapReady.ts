'use client';

import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * La carte de /app est-elle prête ? Lu par l'overlay « Calcul de votre position ».
 *
 * Contrat inchangé depuis le placeholder : un booléen, rien d'autre — l'overlay ne change pas
 * quand la carte arrive. Prête = deck.gl a fait son premier rendu avec les communautés, ou la
 * carte a fini en erreur (WebGL absent, route en échec) : l'overlay n'a pas à attendre une carte
 * qui ne viendra pas (il est de toute façon plafonné à 15 s).
 *
 * `MapReadyProvider` entoure la carte et l'overlay (page /app) ; la carte appelle
 * `useReportMapReady()` une fois prête. Sans fournisseur : jamais prête (l'overlay passe à 15 s).
 */
type MapReadyContextValue = { ready: boolean; markReady: () => void };

const MapReadyContext = createContext<MapReadyContextValue>({ ready: false, markReady: () => undefined });

export function MapReadyProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const markReady = useCallback(() => setReady(true), []);
  const value = useMemo(() => ({ ready, markReady }), [ready, markReady]);
  return createElement(MapReadyContext.Provider, { value }, children);
}

export function useMapReady(): boolean {
  return useContext(MapReadyContext).ready;
}

/** Pour la carte : à appeler quand elle est prête (premier rendu deck.gl, ou état d'erreur posé). */
export function useReportMapReady(): () => void {
  return useContext(MapReadyContext).markReady;
}
