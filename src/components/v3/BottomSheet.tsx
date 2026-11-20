'use client';

import * as Dialog from '@radix-ui/react-dialog';
import clsx from 'clsx';
import { useCallback, useRef, type ComponentPropsWithRef, type ReactNode } from 'react';
import { useRevealScrollChromeWhen } from '@/hooks/useScrollChrome';
import { useDialogContainment } from '@/components/v3/ui/dialogContainment';

/**
 * BottomSheet — conteneur des nodes Figma 1:1807 (BottomSheetContentOnboarding)
 * et 1:1684 (BottomSheetContent), fichier kJkLML7HU3it5iJ2aT2yQP.
 *
 * Dessiné dans Figma : le panneau seul (fond --color-surface, haut arrondi
 * --radius-sheet, --shadow-sheet, marge intérieure de 32px). Le contenu —
 * BottomCard, BottomCardError, écrans d'onboarding — est passé en `children`.
 * Conçus ici, non dessinés : voile, animation d'entrée, comportement clavier.
 *
 * Construit sur @radix-ui/react-dialog, comme ErrorModal : piège à focus, Échap,
 * retour du focus à la fermeture, verrou du scroll de la page, aria-modal.
 * `src/app/_components/ui/sheet.tsx` enveloppe le même paquet mais impose une croix
 * « Close », passe par cn()/tailwind-merge (qui supprime les classes de tokens) et
 * des couleurs hors tokens : il n'est pas réutilisable sans être modifié.
 *
 * - Scroll interne : le panneau ne dépasse jamais la hauteur visible et défile
 *   en lui-même ; la page derrière ne bouge pas.
 * - Clavier mobile : iOS ne redimensionne pas la page quand le clavier s'ouvre,
 *   il réduit seulement le visualViewport — un élément `fixed; bottom: 0` passe
 *   alors SOUS le clavier. La hauteur masquée est recopiée dans --keyboard-inset
 *   et la zone d'ancrage s'arrête au-dessus : la sheet remonte avec le clavier
 *   et sa hauteur maximale se réduit d'autant.
 * - Échap : si le focus est dans un combobox dont la liste est ouverte
 *   (aria-expanded="true"), la touche ferme cette liste, pas la sheet.
 * - modal={false} : la sheet est un panneau permanent de la page (Landing), pas
 *   une interruption. Radix ne piège plus le focus, ne verrouille plus le scroll
 *   et ne masque plus le reste de la page aux lecteurs d'écran ; il ne rend pas
 *   non plus de voile, quel que soit `scrim`. La sheet ne prend pas le focus à
 *   l'ouverture : l'ordre de tabulation de la page reste celui du document.
 * - Desktop (à partir de 1024 px), TOUTES les sheets (13/11 : erreurs, précisions,
 *   formulaires) : centrée en largeur ET en hauteur, coins de 24 px partout, ombre de modale, voile
 *   flouté ; elle apparaît en fondu au lieu de monter. Sous le seuil, rien ne change : par le bas.
 *   Les sheets qui ne doivent pas s'ouvrir au centre ne s'ouvrent pas sur desktop (fiche d'une
 *   communauté, « @ » de la carte : dans le panneau).
 * - dialog (10/11 ; esquisse de la session, maquettes 181:9020) : la famille Publier /
 *   Signaler / Contacter, en plus : ses couleurs `.v3-sheet` (tokens.css), blanche en light,
 *   violet nuit en dark, et sa largeur desktop : 560 px, 600 px en `wide` (Publier). Les autres
 *   sheets gardent 448 px.
 */

// Apparence du panneau, commune à la sheet en surimpression et au panneau dans le flux.
// Les marges sont à part : un écran peut les rendre fluides (style) sans toucher au reste.
const PANEL_SURFACE_CLASSES = 'rounded-t-sheet bg-surface shadow-sheet';
const PANEL_PADDING_CLASSES = 'p-8 pb-[max(2rem,env(safe-area-inset-bottom))]';

/**
 * BottomSheetPanel — le même panneau, DANS LE FLUX de la page : ni Dialog, ni portail, ni
 * position fixe. Pour un panneau permanent (Landing, écrans d'onboarding), où la sheet est le
 * bas de l'écran et non une interruption : la mise en page se fait alors en CSS (colonne flex),
 * le panneau est dans le HTML servi et hérite du [data-theme] sans relais.
 * La BottomSheet ci-dessous reste le bon outil pour ce qui s'ouvre PAR-DESSUS un écran.
 */
export type BottomSheetPanelProps = {
  /** Nom accessible de la région (le contenu porte son propre titre visible). */
  label: string;
  children: ReactNode;
} & Omit<ComponentPropsWithRef<'section'>, 'children'>;

export function BottomSheetPanel({ label, children, className, ...props }: BottomSheetPanelProps) {
  return (
    <section aria-label={label} className={clsx(PANEL_SURFACE_CLASSES, PANEL_PADDING_CLASSES, className)} {...props}>
      {children}
    </section>
  );
}

export type BottomSheetProps = {
  /** Contrôle l'ouverture ; le composant est entièrement piloté par le parent. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Nom accessible du dialogue (Dialog.Title, non affiché : le contenu porte son propre titre visible). */
  label: string;
  children: ReactNode;
  /** Fermeture par Échap ou clic hors de la sheet. À false, seul le contenu ferme. */
  dismissible?: boolean;
  /** Voile --color-overlay derrière la sheet ; `strong` : --color-overlay-strong (la sheet de rédaction d'un post). À false la page reste visible, mais toujours inerte. */
  scrim?: boolean | 'strong';
  /** À false, la page derrière reste lisible, focusable et défilable : ni piège à focus, ni aria-hidden, ni voile. */
  modal?: boolean;
  /**
   * Le contenu fournit lui-même fond et marges (haut arrondi et ombre gardés) : une liste sur le
   * fond de page, avec un en-tête et un pied fixes et la liste qui défile entre les deux (le « @ »
   * de la carte). Le panneau ne défile plus lui-même.
   */
  bare?: boolean;
  /** La famille Publier / Signaler / Contacter : couleurs `.v3-sheet`, 560 px sur desktop (600 en `wide`). */
  dialog?: boolean | 'wide';
} & Omit<ComponentPropsWithRef<'div'>, 'children'>;

export function BottomSheet({
  open,
  onOpenChange,
  label,
  children,
  dismissible = true,
  scrim = true,
  modal: modalProp = true,
  bare = false,
  dialog = false,
  className,
  ...props
}: BottomSheetProps) {
  // Même relais de thème qu'ErrorModal : le portail sort le contenu de son
  // ancêtre [data-theme], une ancre rendue en place permet de le retrouver.
  const themeAnchorRef = useRef<HTMLSpanElement>(null);
  // Dans la zone d'aperçu de /admin/textes : rendue dans la zone, jamais modale (dialogContainment.ts).
  const containment = useDialogContainment();
  const modal = containment ? false : modalProp;
  // Dans l'app : la barre d'onglets rentrée au défilement revient à l'ouverture.
  useRevealScrollChromeWhen(open);
  const carryTheme = useCallback((portalRoot: HTMLDivElement | null) => {
    if (!portalRoot) return;
    const theme = themeAnchorRef.current?.closest('[data-theme]')?.getAttribute('data-theme');
    if (theme) {
      portalRoot.setAttribute('data-theme', theme);
    } else {
      portalRoot.removeAttribute('data-theme');
    }
  }, []);

  // Ref-callback avec nettoyage (React 19) : abonné tant que la sheet est montée.
  // La variable est écrite directement sur l'élément — aucun état, aucun re-rendu
  // pendant l'animation du clavier.
  const trackKeyboard = useCallback((anchor: HTMLDivElement | null) => {
    if (!anchor) return;
    const viewport = window.visualViewport;
    const update = () => {
      const inset = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      anchor.style.setProperty('--keyboard-inset', `${Math.round(inset)}px`);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, []);

  return (
    <>
      <span ref={themeAnchorRef} hidden />
      <Dialog.Root open={open} onOpenChange={onOpenChange} modal={modal}>
        <Dialog.Portal container={containment?.container}>
          {/* `contents` : pas de boîte, mais les variables CSS posées par data-theme s'héritent. */}
          <div ref={carryTheme} className="contents">
            {scrim && modal ? (
              <Dialog.Overlay
                className={clsx(
                  'fixed inset-0 z-50 opacity-100 transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none',
                  scrim === 'strong' ? 'bg-overlay-strong' : 'bg-overlay',
                  'desktop:backdrop-blur-sm',
                )}
              />
            ) : null}
            {/* Zone d'ancrage : tout l'écran MOINS le clavier. pointer-events-none pour que le
                clic hors de la sheet atteigne le voile ; le panneau les rétablit. */}
            <div
              ref={trackKeyboard}
              className={clsx(
                'pointer-events-none fixed inset-x-0 bottom-(--keyboard-inset) top-0 z-50 flex items-end justify-center',
                'desktop:items-center desktop:p-8',
              )}
            >
              <Dialog.Content
                // Pas de Dialog.Description : le contenu varie trop pour en désigner une.
                aria-describedby={undefined}
                className={clsx(
                  'pointer-events-auto max-h-full w-full max-w-md overscroll-contain',
                  bare ? 'flex flex-col overflow-hidden rounded-t-sheet shadow-sheet' : ['scrollbar-fine overflow-y-auto', PANEL_SURFACE_CLASSES, PANEL_PADDING_CLASSES],
                  // Desktop, toutes les sheets : centrée, coins de 24 px partout, ombre de modale, fondu.
                  'desktop:rounded-panel desktop:shadow-modal',
                  'translate-y-0 opacity-100 transition-[translate,opacity] duration-300 starting:translate-y-full motion-reduce:transition-none',
                  'desktop:duration-200 desktop:starting:translate-y-4 desktop:starting:opacity-0',
                  dialog && ['v3-sheet', dialog === 'wide' ? 'desktop:max-w-[37.5rem]' : 'desktop:max-w-[35rem]'],
                  className,
                )}
                onOpenAutoFocus={(event) => {
                  if (!modal) event.preventDefault();
                }}
                onEscapeKeyDown={(event) => {
                  const target = event.target instanceof Element ? event.target : null;
                  const inOpenCombobox = target?.closest('[role="combobox"][aria-expanded="true"]');
                  if (!dismissible || inOpenCombobox) event.preventDefault();
                }}
                onPointerDownOutside={(event) => {
                  if (!dismissible) event.preventDefault();
                }}
                onInteractOutside={(event) => {
                  if (!dismissible) event.preventDefault();
                }}
                {...props}
              >
                <Dialog.Title className="sr-only">{label}</Dialog.Title>
                {children}
              </Dialog.Content>
            </div>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
