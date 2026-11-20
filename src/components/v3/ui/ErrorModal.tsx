'use client';

/*
 * ErrorModal — Figma node 1:2456 (« ModalError »), fichier kJkLML7HU3it5iJ2aT2yQP.
 *
 * Dessiné dans Figma : pastille d'icône d'erreur, titre, corps de texte, une
 * zone d'actions (deux boutons + un lien texte « Fermer »).
 * Conçus ici, non dessinés : le voile (--color-overlay, absent de la maquette),
 * l'état `dismissible=false`, le bouton de fermeture en icône (la maquette ne
 * montre que le lien texte : le consommateur le reproduit en passant un
 * TextLink dans `actions`), ses états hover / focus-visible / active, et
 * l'entrée animée avec son repli motion-reduce.
 *
 * Bâti sur @radix-ui/react-dialog : piège à focus, Échap, restauration du
 * focus, verrouillage du scroll, aria-modal et aria-labelledby/describedby
 * viennent de Radix. `role="alertdialog"` est posé explicitement : une erreur
 * est une interruption, pas un dialogue neutre.
 */

import * as Dialog from '@radix-ui/react-dialog';
import clsx from 'clsx';
import { OctagonAlert, X } from 'lucide-react';
import { useCallback, useRef, type ComponentPropsWithRef, type ReactNode } from 'react';
import { useDialogContainment } from './dialogContainment';

export type ErrorModalProps = {
  /** Contrôle l'ouverture ; le composant est entièrement piloté par le parent. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Titre de l'erreur, relié via aria-labelledby (Dialog.Title). */
  title: string;
  /** Corps du message, relié via aria-describedby (Dialog.Description). */
  children: ReactNode;
  /** Emplacement pour les actions du consommateur (PrimaryButton, SecondaryButton, TextLink…). */
  actions?: ReactNode;
  /** Libellé accessible du bouton de fermeture ; sa présence seule affiche le bouton. */
  closeLabel?: string;
  /** Fermeture par clic sur le voile ou touche Échap. À false, seuls `closeLabel` et `actions` ferment. */
  dismissible?: boolean;
} & Omit<ComponentPropsWithRef<'div'>, 'title' | 'children'>;

export function ErrorModal({
  open,
  onOpenChange,
  title,
  children,
  actions,
  closeLabel,
  dismissible = true,
  className,
  ...props
}: ErrorModalProps) {
  /*
   * Le piège de ce composant. Les tokens prennent la valeur du [data-theme]
   * ANCÊTRE le plus proche, or Radix portale le voile et le panneau dans
   * document.body : ils sortent de cet ancêtre et rendraient toujours dans le
   * thème de la racine.
   *
   * Une ancre masquée est rendue en place, donc dans le bon sous-arbre. Quand
   * le contenu portalisé est monté — à CHAQUE ouverture, Radix le démonte à la
   * fermeture — le ref-callback de sa racine lit le data-theme le plus proche de
   * l'ancre et le recopie sur cette racine. Tout se passe au commit, avant le
   * premier paint : aucun flash du mauvais thème. Aucun état, aucun effet,
   * aucun re-rendu, et le thème est relu à chaque ouverture (un thème lu une
   * seule fois au montage serait périmé après une bascule light/dark).
   * Sans ancêtre [data-theme], rien n'est posé et la racine (:root) s'applique.
   */
  const themeAnchorRef = useRef<HTMLSpanElement>(null);
  // Dans la zone d'aperçu de /admin/textes : rendue dans la zone, jamais modale (dialogContainment.ts).
  const containment = useDialogContainment();
  const carryTheme = useCallback((portalRoot: HTMLDivElement | null) => {
    if (!portalRoot) return;
    const theme = themeAnchorRef.current?.closest('[data-theme]')?.getAttribute('data-theme');
    if (theme) {
      portalRoot.setAttribute('data-theme', theme);
    } else {
      portalRoot.removeAttribute('data-theme');
    }
  }, []);

  return (
    <>
      <span ref={themeAnchorRef} hidden />
      <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!containment}>
        <Dialog.Portal container={containment?.container}>
          {/* `contents` : pas de boîte, mais les variables CSS posées par data-theme s'héritent. */}
          <div ref={carryTheme} className="contents">
            <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay opacity-100 transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none" />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <Dialog.Content
                role="alertdialog"
                className={clsx(
                  // max-h-full + overflow-y-auto : un long message reste atteignable sur petit écran.
                  'relative flex max-h-full w-full max-w-sm flex-col items-center gap-5 overflow-y-auto scrollbar-fine rounded-modal bg-surface px-9 py-8 shadow-modal',
                  'scale-100 opacity-100 transition-[opacity,transform] duration-200 starting:scale-95 starting:opacity-0 motion-reduce:transition-none',
                  className,
                )}
                onOpenAutoFocus={(event) => {
                  if (containment) event.preventDefault();
                }}
                onEscapeKeyDown={(event) => {
                  if (!dismissible) event.preventDefault();
                }}
                onPointerDownOutside={(event) => {
                  if (!dismissible) event.preventDefault();
                }}
                onInteractOutside={(event) => {
                  if (!dismissible) event.preventDefault();
                }}
                {...props}
              >
                <div className="flex flex-col items-center gap-4">
                  <div className="flex size-13 shrink-0 items-center justify-center rounded-pill bg-error-soft">
                    <OctagonAlert aria-hidden="true" focusable="false" className="size-[26px] text-error" />
                  </div>
                  <div className="flex flex-col items-center gap-2 text-center">
                    <Dialog.Title className="font-display text-heading leading-flat text-title">
                      {title}
                    </Dialog.Title>
                    {/* asChild + <div> : `children` est un ReactNode, il peut contenir des paragraphes. */}
                    <Dialog.Description asChild>
                      <div className="font-body text-field leading-copy text-default">{children}</div>
                    </Dialog.Description>
                  </div>
                </div>

                {actions ? (
                  <div className="flex w-full flex-col items-center gap-6">{actions}</div>
                ) : null}

                {/* En DERNIER dans le DOM (positionné en absolu, donc toujours en haut à droite à
                    l'écran) : Radix donne le focus initial au premier élément focusable, qui est
                    ainsi la première action et non la croix. */}
                {closeLabel ? (
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label={closeLabel}
                      className="absolute right-3 top-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-subtle transition-opacity duration-150 hover:opacity-70 active:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
                    >
                      <X aria-hidden="true" focusable="false" className="size-5" />
                    </button>
                  </Dialog.Close>
                ) : null}
              </Dialog.Content>
            </div>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
