'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import clsx from 'clsx';
import { HomePanelFrame } from '@/components/v3/HomePanel';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { NavTab } from '@/components/v3/NavTab';
import { ScrollChromeContext, type ScrollChromeValue } from '@/hooks/useScrollChrome';
import { usePathname } from '@/i18n/navigation';
import { desktopMapMode, desktopProfileInPanel, isDesktopPanelPath } from '@/lib/v3/desktop';
import { SCROLL_ROOT_ATTRIBUTE } from '@/lib/v3/scrollRoot';
import { nextScrollChrome, scrollChromeShown } from '@/lib/v3/scrollChrome';

/**
 * Ce qui fait partir la barre d'onglets et l'en-tête collé au défilement d'une zone qui défile
 * (`scrollerRef`) : le `<main>` du shell (ci-dessous) ou, sur l'accueil desktop, le panneau du feed
 * (`HomePanel`, DK1), qui a son propre contexte.
 *
 * Le sens se lit sur la zone (écouteur passif) ; l'état ne change que quand la barre part ou
 * revient, jamais à chaque pixel. En bas de la liste, elle revient occuper la réserve (pas de vide
 * sous le dernier élément) — à la vraie fin seulement, pas pendant qu'une suite se charge.
 */
export function useScrollChromeController(scrollerRef: RefObject<HTMLElement | null>): ScrollChromeValue {
  const stateRef = useRef(scrollChromeShown());
  const revealAtEndRef = useRef(true);
  const setRevealAtEnd = useCallback((revealAtEnd: boolean) => {
    revealAtEndRef.current = revealAtEnd;
  }, []);
  const [wanted, setWanted] = useState(false);
  const [retracted, setRetracted] = useState(false);

  const reveal = useCallback(() => {
    stateRef.current = scrollChromeShown(scrollerRef.current?.scrollTop ?? 0);
    setRetracted(false);
  }, [scrollerRef]);

  useEffect(() => reveal(), [wanted, reveal]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!wanted || !scroller) return;
    const onScroll = () => {
      const next = nextScrollChrome(stateRef.current, { top: scroller.scrollTop, max: scroller.scrollHeight - scroller.clientHeight }, revealAtEndRef.current);
      const changed = next.hidden !== stateRef.current.hidden;
      stateRef.current = next;
      if (changed) setRetracted(next.hidden);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [wanted, scrollerRef]);

  return useMemo<ScrollChromeValue>(
    () => ({ retracted: wanted && retracted, reveal, setWanted, setRevealAtEnd }),
    [wanted, retracted, reveal, setRevealAtEnd],
  );
}

/**
 * Le corps du shell de l'app v3 : la zone qui défile (`<main>`) et la NavTab, plus le contexte qui
 * les fait partir au défilement (`useScrollChrome`).
 *
 * La NavTab passe PAR-DESSUS le bas de `<main>` (en absolu dans le shell) et `<main>` se termine
 * par une réserve de sa hauteur (`--v3-nav-space`, globals.css) : quand elle glisse vers le bas
 * (`translate`), rien ne se redimensionne sous le doigt, la liste gagne sa hauteur, et la fin de
 * la liste, la réserve comprise, reste au-dessus de la barre d'accueil de l'iPhone. Elle revient
 * d'elle-même au changement d'onglet (l'écran suivant ne la demande peut-être pas), quand un écran
 * cesse de la demander, et quand un de ses onglets reçoit le focus clavier.
 *
 * Desktop (à partir de 1024px, DK1) : la barre latérale (`DesktopRail`, posée par le layout)
 * remplace la NavTab, cachée en CSS ; la réserve vaut 0 (globals.css). `<main>` prend la place à
 * droite de la barre, colonne de 412px centrée, sauf l'accueil (`data-map-full-width`) et les
 * Réglages (`data-desktop-wide`, DK8 : leur cadre desktop prend la largeur).
 *
 * DK5 (06/11) : sur les pages qui s'affichent par-dessus la carte du layout (l'accueil,
 * Relations, la Recherche : `isDesktopPanelPath`), `<main>` est la zone qui défile du panneau
 * flottant (`HomePanelFrame`) — le même élément sur toutes les pages, seules ses classes changent ;
 * sous le seuil, le cadre est en `display: contents` et rien ne bouge. Ce qui couvre le panneau (la
 * liste du « @ », une carte de profil) laisse `<main>` monté, caché et inerte (liste et position
 * gardées).
 */
export function AppScrollShell({ children }: { children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  const value = useScrollChromeController(mainRef);
  const pathname = usePathname();
  const { reveal } = value;
  useEffect(() => reveal(), [pathname, reveal]);
  const inPanel = isDesktopPanelPath(pathname);
  const { covered, profile } = useHomePanel();
  const hiddenUnder = inPanel && (covered || profile !== null);

  return (
    <ScrollChromeContext.Provider value={value}>
      {/* `relative` : la zone qui défile est le bloc conteneur de ses éléments en position absolue
          (textes sr-only des lignes, pastilles). Sans lui, ils se placent par rapport à la page,
          échappent au overflow et l'allongent : la page entière défilait et la NavTab partait
          avec (iPhone SE, Relations, 29/09). */}
      <HomePanelFrame active={inPanel} profileInPanel={desktopProfileInPanel(pathname)} onHome={desktopMapMode(pathname) === 'home'}>
        <main
          ref={mainRef}
          {...{ [SCROLL_ROOT_ATTRIBUTE]: '' }}
          inert={hiddenUnder}
          className={clsx(
            'scrollbar-fine relative mx-auto flex w-full max-w-[var(--v3-panel-column,412px)] has-[[data-map-full-width]]:max-w-none desktop:has-[[data-desktop-wide]]:max-w-none min-h-0 min-w-0 flex-1 flex-col overflow-y-auto',
            // Dans le panneau (440px) : la colonne de 412px, centrée ; la carte mobile de l'accueil
            // (`data-map-full-width`) y est cachée et ne l'élargit pas. À partir de 1600px (20/11), le
            // panneau pose `--v3-panel-column` à 472px (`HomePanelFrame`) ; hors du panneau, 412px.
            inPanel && 'desktop:has-[[data-map-full-width]]:max-w-[var(--v3-panel-column,412px)]',
            hiddenUnder && 'invisible',
          )}
        >
          {children}
          <div aria-hidden="true" className="h-(--v3-nav-space) shrink-0" />
        </main>
      </HomePanelFrame>
      <NavTab retracted={value.retracted} onFocus={reveal} className="absolute inset-x-0 bottom-0 z-30 desktop:hidden" />
    </ScrollChromeContext.Provider>
  );
}
