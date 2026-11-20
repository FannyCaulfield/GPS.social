import type { ComponentPropsWithRef, ReactNode } from 'react';
import { CircleCheck, OctagonAlert, X } from 'lucide-react';
import clsx from 'clsx';

/**
 * Toast — Figma nodes 1:1672 (ToastSuccess) et 1:1678 (ToastError), fichier
 * kJkLML7HU3it5iJ2aT2yQP. Un seul composant : variant="success|error" pilote
 * l'icône, la couleur d'accent et la sémantique ARIA.
 *
 * Dessiné dans Figma : disposition icône + titre + corps + croix de fermeture,
 * fond sombre, bordure teintée, rayon 12px.
 * Décidé hors Figma (cf. tokens.css) : fond et textes toujours sombres dans les
 * deux thèmes, accent success/error au lieu du rose de la maquette, pastille
 * --color-error-soft derrière l'icône d'erreur.
 * Conçus ici, non dessinés : états hover / focus-visible / active du bouton de
 * fermeture, entrée en fondu via @starting-style avec repli motion-reduce (pas
 * de keyframes custom).
 *
 * Purement présentationnel : ni minuteur, ni portail, ni positionnement. Pas de
 * 'use client' : le seul gestionnaire (onDismiss) vient de l'appelant.
 */

export type ToastProps = {
  /** Variante sémantique : détermine icône, couleur et rôle ARIA. */
  variant: 'success' | 'error';
  /** Titre court du toast (ex. "Succès" / "Erreur"), fourni par l'appelant. */
  title: string;
  /** Corps du message. */
  children: ReactNode;
  /** Callback de fermeture. Le bouton n'apparaît que si `dismissLabel` est aussi fourni. */
  onDismiss?: () => void;
  /** Libellé accessible du bouton de fermeture (obligatoire pour l'afficher). */
  dismissLabel?: string;
} & Omit<ComponentPropsWithRef<'div'>, 'title' | 'children'>;

const ICON_BY_VARIANT = {
  success: CircleCheck,
  error: OctagonAlert,
} as const;

// Pastille derrière l'icône : --color-error-soft est documenté pour cet usage dans tokens.css.
// Il n'existe pas de --color-success-soft et la maquette ne dessine aucune pastille en succès :
// on n'en fabrique pas (teinter --color-success avec un modificateur d'opacité reviendrait à
// inventer une valeur de couleur). La boîte garde la même taille, donc les deux variantes
// s'alignent. Écart signalé au rapport de relecture.
const ICON_BADGE_CLASSES = {
  success: '',
  error: 'bg-error-soft',
} as const;

const ICON_COLOR_CLASSES = {
  success: 'text-success',
  error: 'text-error',
} as const;

// Largeur de bordure : la maquette dessine 1px sur trois côtés et 4px sur le bord gauche
// (liseré d'accent). Le seul token de largeur de bordure du projet est --border-width-control
// (1.5px, pensé pour les champs/boutons) : on l'applique uniformément et on signale l'écart.
const BORDER_CLASSES = {
  success: 'border-control border-success',
  error: 'border-control border-error',
} as const;

const ROLE_BY_VARIANT = {
  success: 'status',
  error: 'alert',
} as const;

const ARIA_LIVE_BY_VARIANT = {
  success: 'polite',
  error: 'assertive',
} as const;

export function Toast({
  variant,
  title,
  children,
  onDismiss,
  dismissLabel,
  className,
  ...props
}: ToastProps) {
  const Icon = ICON_BY_VARIANT[variant];
  const showDismiss = Boolean(onDismiss && dismissLabel);

  return (
    <div
      role={ROLE_BY_VARIANT[variant]}
      aria-live={ARIA_LIVE_BY_VARIANT[variant]}
      aria-atomic="true"
      className={clsx(
        'flex w-full max-w-[380px] items-center gap-3 rounded-field bg-surface-inverse px-4 py-[18px]',
        BORDER_CLASSES[variant],
        // Entrée en fondu/translation via @starting-style : pas de @keyframes à déclarer,
        // ce composant ne touche à aucun fichier CSS. Repli intégral si mouvement réduit.
        'transition-[opacity,transform] duration-200 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none motion-reduce:starting:translate-y-0 motion-reduce:starting:opacity-100',
        className
      )}
      {...props}
    >
      <span
        className={clsx(
          'flex size-8 shrink-0 items-center justify-center rounded-pill',
          ICON_BADGE_CLASSES[variant]
        )}
      >
        <Icon aria-hidden="true" focusable="false" className={clsx('size-5', ICON_COLOR_CLASSES[variant])} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="w-full font-body text-body font-semibold leading-flat text-on-inverse">{title}</p>
        {/* <div> et non <p> : `children` est un ReactNode, il peut contenir des blocs. */}
        <div className="w-full font-body text-caption leading-copy text-on-inverse-subtle">{children}</div>
      </div>

      {showDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-pill text-on-inverse-subtle transition-colors duration-150 hover:text-on-inverse active:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <X aria-hidden="true" focusable="false" className="size-5" />
        </button>
      ) : null}
    </div>
  );
}
