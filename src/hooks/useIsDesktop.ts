'use client';

import { useSyncExternalStore } from 'react';
import { DESKTOP_MAP_RIGHT_INSET, DESKTOP_MAP_RIGHT_INSET_WIDE, DESKTOP_MEDIA_QUERY, DESKTOP_WIDE_MEDIA_QUERY } from '@/lib/v3/desktop';

/**
 * Au-dessus du seuil desktop (`DESKTOP_MIN_WIDTH`, 1024px) ? Lu par `matchMedia` sur la requête
 * du variant CSS `desktop:`, jamais par une mesure de l'écran (règle v3-responsive).
 *
 * Le serveur ne connaît pas la largeur : **faux au rendu serveur et à l'hydratation**, puis la vraie
 * valeur au premier rendu client (`useSyncExternalStore`, `getServerSnapshot`). La mise en page,
 * elle, tient par le CSS seul ; ce hook ne décide que de ce qui se monte (le feed du panneau) et de
 * ce qui se comporte autrement. Sous le seuil, il reste faux : rien de desktop n'est monté.
 */
function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(DESKTOP_MEDIA_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function snapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function serverSnapshot(): boolean {
  return false;
}

/**
 * Au-dessus du seuil, lu à l'instant (hors du rendu : au moment d'un appel). Faux côté serveur.
 * Pour ce qui se décide une fois, à l'appel, sans attendre un rendu (DK7 : demander les positions).
 */
export function isDesktopNow(): boolean {
  return snapshot();
}

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

function unknownSnapshot(): null {
  return null;
}

/**
 * La mise en page, une fois connue (DK2) : null au rendu serveur et à l'hydratation, puis vrai ou
 * faux. Pour ce qui ne doit JAMAIS se montrer d'un côté du seuil, même un instant : la fiche mobile
 * (une sheet qui s'ouvre) ne se monte qu'une fois la largeur connue, sous le seuil (`MobileOnly`).
 */
export function useDesktopLayout(): boolean | null {
  return useSyncExternalStore<boolean | null>(subscribe, snapshot, unknownSnapshot);
}

function subscribeWide(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(DESKTOP_WIDE_MEDIA_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function wideSnapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_WIDE_MEDIA_QUERY).matches;
}

/**
 * La place du panneau déplié à droite de la carte (caméra, cadrage, flèches au bord) : 456px, 516px à
 * partir de 1600px (`DESKTOP_WIDE_MIN_WIDTH`, 20/11), la même requête que le variant CSS `wide:` qui
 * élargit le panneau. Faux (456) au rendu serveur, comme `useIsDesktop`.
 */
export function useDesktopMapRightInset(): number {
  return useSyncExternalStore(subscribeWide, wideSnapshot, serverSnapshot) ? DESKTOP_MAP_RIGHT_INSET_WIDE : DESKTOP_MAP_RIGHT_INSET;
}
