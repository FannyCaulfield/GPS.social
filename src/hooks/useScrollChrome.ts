'use client';

import { createContext, useContext, useEffect } from 'react';

/**
 * La barre d'onglets et l'en-tête collé qui partent au défilement (règle :
 * `src/lib/v3/scrollChrome.ts`). Le shell de l'app (`AppScrollShell`) pose ce contexte et écoute
 * le défilement de son `<main>` ; un écran le demande par `useScrollChrome(true)`. Par défaut,
 * rien ne bouge : un écran qui ne le demande pas garde sa barre.
 */
export type ScrollChromeValue = {
  /** La barre et l'en-tête sont rentrés. */
  retracted: boolean;
  /** Les ramène tout de suite (focus clavier, changement de pastille, retour en haut…). */
  reveal: () => void;
  setWanted: (wanted: boolean) => void;
  /** Faux tant que la liste a une suite à charger : la barre ne revient pas en bas (scrollChrome.ts). */
  setRevealAtEnd: (revealAtEnd: boolean) => void;
};

export const ScrollChromeContext = createContext<ScrollChromeValue | null>(null);

const noop = () => undefined;

/**
 * Un écran demande l'effet tant que `wanted` est vrai (Relations : pas en mode sélection). Hors du
 * shell (/dev/components) : jamais rentré. `revealAtEnd` : faux tant que la liste a une suite à
 * charger au défilement.
 */
export function useScrollChrome(wanted: boolean, revealAtEnd = true): { retracted: boolean; reveal: () => void } {
  const context = useContext(ScrollChromeContext);
  const setWanted = context?.setWanted;
  const setRevealAtEnd = context?.setRevealAtEnd;
  useEffect(() => {
    if (!setWanted) return;
    setWanted(wanted);
    return () => setWanted(false);
  }, [setWanted, wanted]);
  useEffect(() => {
    if (!setRevealAtEnd) return;
    setRevealAtEnd(revealAtEnd);
    return () => setRevealAtEnd(true);
  }, [setRevealAtEnd, revealAtEnd]);
  return { retracted: wanted && (context?.retracted ?? false), reveal: context?.reveal ?? noop };
}

/** Ramène la barre quand `open` devient vrai (une BottomSheet qui s'ouvre). Sans shell : rien. */
export function useRevealScrollChromeWhen(open: boolean) {
  const reveal = useContext(ScrollChromeContext)?.reveal;
  useEffect(() => {
    if (open) reveal?.();
  }, [open, reveal]);
}
