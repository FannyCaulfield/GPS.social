import clsx from 'clsx';
import type { ComponentPropsWithRef } from 'react';

/**
 * Spinner — aucun node Figma : la maquette ne dessine aucun état de chargement.
 *
 * Extrait à la relecture pour que PrimaryButton et SecondaryButton partagent
 * exactement le même glyphe (ils l'avaient chacun recopié, avec deux tailles
 * et deux replis motion-reduce différents).
 *
 * Purement décoratif : aria-hidden, couleur héritée (currentColor). L'annonce
 * du chargement est portée par l'appelant (aria-busy + libellé sr-only).
 * Sous prefers-reduced-motion la rotation s'arrête ; l'anneau reste affiché,
 * figé.
 */

const SIZE_CLASSES = {
  sm: 'size-5',
  md: 'size-6',
} as const;

export type SpinnerProps = Omit<ComponentPropsWithRef<'svg'>, 'children'> & {
  /** sm = 20px (texte 16px), md = 24px (texte 20px). */
  size?: keyof typeof SIZE_CLASSES;
};

export function Spinner({ size = 'md', className, ...props }: SpinnerProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={clsx(
        'shrink-0 animate-spin motion-reduce:animate-none',
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}
