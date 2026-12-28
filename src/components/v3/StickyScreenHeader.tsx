'use client';

import clsx from 'clsx';
import type { ReactNode } from 'react';

/**
 * L'en-tête collé d'un écran de l'app — pastilles de Feeds, titre et onglets de Relations, champ
 * et chips de la recherche : la même classe, le même fond (08/10 : le même effet sur
 * Feeds et Relations ; 20/10 : la recherche aussi).
 *
 * - Collé en haut de la zone qui défile (`sticky`, dans le flux : il ne réserve rien de plus).
 * - `retracted` : rentré vers le haut au défilement vers le bas, revenu vers le haut (20/10 ;
 *   `useScrollChrome`). Glissé (`translate`), jamais retiré du flux : la liste ne saute pas. Un
 *   focus clavier dedans le fait revenir (`onFocus`).
 * - `overlay` : ce qui flotte par-dessus la liste, juste sous l'en-tête (bandeau « N nouveaux
 *   posts », capsule de temps) ; il suit l'en-tête, donc se retrouve en haut de l'écran quand
 *   l'en-tête est rentré. Il ne déplace rien ; seuls ses boutons prennent le toucher.
 * - `underAppHeader` : collé sous le bandeau du haut (`AppHeader`, 55px) qui part et revient avec lui
 *   (Feeds sur mobile, 28/12) ; rentré, il monte d'autant pour quitter l'écran. Desktop : sans effet, le
 *   bandeau y est caché.
 * - `z-20` : au-dessus des lignes (anneaux d'avatar, textes sr-only en absolu), sous la NavTab
 *   (`z-30`) et les sheets (`z-50`, en portail).
 */
export function StickyScreenHeader({
  retracted = false,
  underAppHeader = false,
  onFocus,
  overlay,
  padding = 'pt-4 pb-3',
  children,
  className,
}: {
  retracted?: boolean;
  underAppHeader?: boolean;
  onFocus?: () => void;
  overlay?: ReactNode;
  /** L'espacement de Feeds et Relations par défaut ; la recherche garde le sien (`pt-3 pb-3`). */
  padding?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-sticky-header
      onFocus={onFocus}
      className={clsx(
        'sticky z-20 flex flex-col bg-page transition-transform duration-200 ease-out motion-reduce:transition-none',
        underAppHeader ? 'top-[55px] desktop:top-0' : 'top-0',
        padding,
        retracted && (underAppHeader ? '-translate-y-[calc(100%+55px)] desktop:-translate-y-full' : '-translate-y-full'),
        className,
      )}
    >
      {children}
      {overlay ? <div className="pointer-events-none absolute inset-x-0 top-full flex flex-col items-center gap-2 px-5 pt-2">{overlay}</div> : null}
    </div>
  );
}
