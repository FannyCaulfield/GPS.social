import clsx from 'clsx';
import type { ComponentPropsWithRef } from 'react';

/**
 * ProgressBar — Figma node 1:2448 (fichier kJkLML7HU3it5iJ2aT2yQP).
 *
 * Dessiné dans la maquette : l'état déterminé (piste + remplissage figé sur
 * une valeur donnée), utilisé pendant le calcul de la position dans
 * l'onboarding — c'est la seule barre d'attente du parcours, il n'y a pas de
 * spinner.
 * Ajoutés ici, non dessinés : l'état indéterminé (value omise), le clamp
 * 0-100 et le traitement de NaN comme 0, la transition de largeur et son
 * repli motion-reduce.
 */

type NativeDivProps = Omit<
  ComponentPropsWithRef<'div'>,
  'role' | 'aria-valuemin' | 'aria-valuemax' | 'aria-valuenow' | 'aria-labelledby'
>;

type ProgressBarWithLabel = NativeDivProps & {
  /** Valeur 0-100 ; absente = indéterminé. NaN est traité comme 0. */
  value?: number;
  /** Nom accessible porté par la barre elle-même. */
  label: string;
  'aria-labelledby'?: never;
};

type ProgressBarWithLabelledBy = NativeDivProps & {
  value?: number;
  label?: never;
  /** Nom accessible délégué à un élément déjà présent dans la page. */
  'aria-labelledby': string;
};

// `label` ou `aria-labelledby` : l'un des deux est requis pour un nom
// accessible, le type l'impose plutôt que de compter sur une convention.
export type ProgressBarProps = ProgressBarWithLabel | ProgressBarWithLabelledBy;

export function ProgressBar({
  value,
  label,
  'aria-labelledby': ariaLabelledBy,
  className,
  ...props
}: ProgressBarProps) {
  const isIndeterminate = value === undefined;
  const clampedValue = isIndeterminate ? 0 : Math.min(100, Math.max(0, Number.isNaN(value) ? 0 : value));

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      // Arrondi pour l'annonce seulement : un lecteur d'écran épellerait « 33,333333 ».
      aria-valuenow={isIndeterminate ? undefined : Math.round(clampedValue)}
      aria-label={label}
      aria-labelledby={ariaLabelledBy}
      className={clsx('h-1 w-full overflow-hidden rounded-pill bg-progress-track', className)}
      {...props}
    >
      <div
        className={clsx(
          'h-full rounded-pill bg-interactive transition-[width] duration-300 motion-reduce:transition-none',
          isIndeterminate && 'w-1/3 animate-pulse motion-reduce:animate-none'
        )}
        style={isIndeterminate ? undefined : { width: `${clampedValue}%` }}
      />
    </div>
  );
}
