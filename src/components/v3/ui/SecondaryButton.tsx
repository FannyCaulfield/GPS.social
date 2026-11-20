'use client';

import clsx from 'clsx';
import type { ComponentPropsWithRef, MouseEvent } from 'react';
import { Spinner } from './Spinner';

/**
 * SecondaryButton — Figma node 1:2391 (fichier kJkLML7HU3it5iJ2aT2yQP).
 *
 * Dessiné dans Figma : l'état au repos (fond --color-interactive-soft, bordure
 * --color-interactive, texte --color-text-title, forme pilule).
 * Conçus ici, non dessinés : hover, focus-visible, active, disabled, loading.
 * Même mécanique que PrimaryButton, et même contrat de props à une exception
 * près, `backdrop` (voir plus bas).
 *
 * - hover / active : aucune couleur inventée, une baisse d'opacité, coupée
 *   quand le bouton est désactivé ou en chargement.
 * - disabled : attribut natif, curseur not-allowed, opacité réduite.
 * - loading : le bouton reste focusable (aria-disabled, PAS disabled natif)
 *   pour que le focus clavier ne saute pas au moment où l'état change.
 *   L'activation est bloquée en absorbant le clic, que le navigateur synthétise
 *   aussi pour Entrée, Espace et la soumission implicite d'un formulaire.
 *   Le libellé garde sa place, rendu transparent par opacity-0 et surtout pas
 *   par visibility:hidden, qui le retirerait du nom accessible et laisserait
 *   le bouton anonyme ; le
 *   spinner est superposé, donc la largeur ne bouge pas.
 *
 * `backdrop` : le fond de ce bouton est translucide, sa lisibilité dépend donc
 * de ce qu'il y a dessous, et le composant ne peut pas le deviner. En thème dark
 * la page est sombre mais la sheet reste blanche : un libellé clair partout
 * serait illisible sur la sheet, un libellé sombre partout l'est sur la page
 * (environ 1,2:1). L'appelant dit donc où il pose le bouton. Aucun token créé :
 * `page` réutilise --color-text-on-bg, qui a déjà sa valeur claire en dark.
 */

export type SecondaryButtonProps = ComponentPropsWithRef<'button'> & {
  /** Affiche le spinner et bloque l'activation sans retirer le focus. */
  loading?: boolean;
  /** Texte lu par les lecteurs d'écran pendant le chargement. À toujours fournir avec `loading`. */
  loadingLabel?: string;
  /** Occupe toute la largeur du conteneur. */
  fullWidth?: boolean;
  /**
   * Fond sur lequel le bouton est posé. `surface` (défaut) : sheet, modale, carte —
   * libellé --color-text-title. `page` : directement sur le fond de page — libellé
   * --color-text-on-bg, clair en thème dark. Sans effet visible en light, où les
   * deux tokens ont la même valeur.
   */
  backdrop?: 'surface' | 'page';
};

// Classes écrites en toutes lettres : Tailwind ne génère que ce qu'il lit.
const LABEL_COLOR_CLASSES = {
  surface: 'text-title',
  page: 'text-on-bg',
} as const;

export function SecondaryButton({
  type = 'button',
  disabled = false,
  loading = false,
  loadingLabel,
  fullWidth = false,
  backdrop = 'surface',
  className,
  children,
  onClick,
  ...props
}: SecondaryButtonProps) {
  const isInactive = disabled || loading;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <button
      type={type}
      disabled={disabled}
      aria-disabled={isInactive || undefined}
      aria-busy={loading || undefined}
      onClick={handleClick}
      className={clsx(
        'relative inline-flex min-h-11 items-center justify-center rounded-pill border-control border-interactive bg-interactive-soft px-6 py-3',
        'font-display text-body leading-flat',
        LABEL_COLOR_CLASSES[backdrop],
        'transition-opacity duration-150 motion-reduce:transition-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        !isInactive && 'hover:opacity-90 active:opacity-80',
        disabled && 'cursor-not-allowed opacity-50',
        loading && !disabled && 'cursor-wait',
        fullWidth && 'w-full',
        className,
      )}
      {...props}
    >
      <span className={clsx('inline-flex items-center gap-2.5', loading && 'opacity-0')}>
        {children}
      </span>

      {loading ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner size="sm" />
          {loadingLabel ? <span className="sr-only">{loadingLabel}</span> : null}
        </span>
      ) : null}
    </button>
  );
}
