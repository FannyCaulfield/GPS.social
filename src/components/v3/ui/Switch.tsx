'use client';

import clsx from 'clsx';
import type { ComponentPropsWithRef, MouseEvent } from 'react';

/**
 * Switch — toggle des Réglages v3. Figma kJkLML7HU3it5iJ2aT2yQP : « Toggle » de 36:8558 / 36:11754
 * (60 × 32, pastille de 28).
 *
 * Dessinés : activé (piste --color-switch-on, pastille --color-brand à droite) et désactivé (piste
 * --color-switch-off, pastille --color-interactive à gauche), en light et en dark.
 * Conçus ici : focus-visible, indisponible (`disabled` : opacité 50 %, comme la carte grisée de
 * 36:12836), transition coupée par prefers-reduced-motion.
 *
 * `role="switch"` + `aria-checked` ; nom accessible par `aria-label` ou `aria-labelledby` (le
 * libellé de la ligne). `aria-disabled` et non `disabled` natif : le switch reste atteignable au
 * clavier et annoncé ; le clic est absorbé.
 */
export type SwitchProps = Omit<ComponentPropsWithRef<'button'>, 'role' | 'aria-checked' | 'onChange' | 'disabled'> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
};

export function Switch({ checked, onCheckedChange, disabled = false, className, onClick, ...props }: SwitchProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (disabled || event.defaultPrevented) return;
    onCheckedChange(!checked);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      onClick={handleClick}
      className={clsx(
        'relative inline-flex h-8 w-15 shrink-0 items-center rounded-pill p-0.5',
        'transition-colors duration-150 motion-reduce:transition-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        checked ? 'bg-switch-on' : 'bg-switch-off',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'size-7 rounded-pill shadow-sheet transition-transform duration-150 motion-reduce:transition-none',
          checked ? 'translate-x-7 bg-brand' : 'translate-x-0 bg-interactive',
        )}
      />
    </button>
  );
}
