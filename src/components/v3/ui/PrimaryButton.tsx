'use client';

import clsx from 'clsx';
import type { ComponentPropsWithRef, MouseEvent } from 'react';
import { primaryButtonClasses } from './primaryButtonClasses';
import { Spinner } from './Spinner';

/**
 * PrimaryButton — Figma node 1:2387 (fichier kJkLML7HU3it5iJ2aT2yQP).
 *
 * Dessiné dans Figma : un frame simple, sans variantes — seul l'état au repos
 * existe (fond --color-brand, libellé blanc, forme pilule).
 * Conçus ici, non dessinés : hover, focus-visible, active, disabled, loading.
 * Même contrat de props et même mécanique que SecondaryButton : les deux
 * fichiers ne diffèrent que par leurs classes d'apparence.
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
 * Padding horizontal : px-10 (maquette) pour un bouton à la largeur de son
 * contenu ; px-6 en `fullWidth`. Un bouton pleine largeur centre son contenu,
 * le padding ne sert qu'à ce qu'il ne touche pas les bords : à 412px un libellé
 * qui tenait sur une ligne ne bouge pas, et à 320px (sheet à 2 × 32px de
 * padding, bouton de 256px) « Se connecter » + flèche (≈ 180px) tient sur une
 * ligne au lieu de passer à la ligne (audit du 22/09). Pas de nowrap : avec un
 * texte agrandi, le retour à la ligne reste le filet.
 */

export type PrimaryButtonProps = ComponentPropsWithRef<'button'> & {
  /** Affiche le spinner et bloque l'activation sans retirer le focus. */
  loading?: boolean;
  /** Texte lu par les lecteurs d'écran pendant le chargement. À toujours fournir avec `loading`. */
  loadingLabel?: string;
  /** Occupe toute la largeur du conteneur. */
  fullWidth?: boolean;
};

export function PrimaryButton({
  type = 'button',
  disabled = false,
  loading = false,
  loadingLabel,
  fullWidth = false,
  className,
  children,
  onClick,
  ...props
}: PrimaryButtonProps) {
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
        primaryButtonClasses(fullWidth),
        !isInactive && 'hover:opacity-90 active:opacity-80',
        disabled && 'cursor-not-allowed opacity-50',
        loading && !disabled && 'cursor-wait',
        className,
      )}
      {...props}
    >
      <span className={clsx('inline-flex items-center gap-3', loading && 'opacity-0')}>
        {children}
      </span>

      {loading ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner size="md" />
          {loadingLabel ? <span className="sr-only">{loadingLabel}</span> : null}
        </span>
      ) : null}
    </button>
  );
}
