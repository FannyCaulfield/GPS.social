'use client';

import clsx from 'clsx';
import Image from 'next/image';
import type { ComponentPropsWithRef, MouseEvent } from 'react';
import type { NetworkIcon } from '@/lib/onboarding/networks';

/**
 * NetworkCard — une carte de l'écran « choix du réseau ».
 * Figma kJkLML7HU3it5iJ2aT2yQP : cartes de 1:3866 (dark) et 1:10100 (light).
 *
 * Dessiné dans Figma : l'état au repos seul (fond de la sheet, bordure 2px --color-interactive,
 * rayon --radius-card, marge 20px, icône + libellé en Fragment Mono 20px).
 * Conçus ici, non dessinés : hover, focus-visible, pressed, déjà lié.
 *
 * - hover / pressed : aucune couleur inventée, un voile --color-interactive à 8 % puis 12 %
 *   (les mêmes teintes que les tuiles de BottomCard).
 * - déjà lié : carte grisée, inerte, et « connecté » ajouté au nom accessible. `aria-disabled` et
 *   NON `disabled` natif : un bouton désactivé sort de la tabulation, et un utilisateur de lecteur
 *   d'écran ne saurait pas que ce réseau est déjà connecté. Le clic est absorbé.
 * - Les icônes sont des exports en --color-interactive à 30 % (= --color-interactive-soft),
 *   identiques en light et en dark. Leur boîte a la hauteur de la plus grande (54px) : toutes les
 *   cartes ont la même hauteur, quelle que soit l'icône.
 */
export type NetworkCardProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'disabled'> & {
  label: string;
  icon: NetworkIcon;
  /** Un compte de ce fournisseur est déjà lié : carte grisée, non cliquable. */
  linked?: boolean;
  /** Texte ajouté au nom accessible quand `linked` (« connecté »). À toujours fournir avec `linked`. */
  linkedLabel?: string;
};

export function NetworkCard({ label, icon, linked = false, linkedLabel, className, onClick, ...props }: NetworkCardProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (linked) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <button
      type="button"
      aria-disabled={linked || undefined}
      onClick={handleClick}
      className={clsx(
        'flex w-full items-center gap-4 rounded-card border-2 bg-surface p-5 text-left',
        'transition-colors duration-150 motion-reduce:transition-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        linked
          ? 'cursor-not-allowed border-strong opacity-50 grayscale'
          : 'cursor-pointer border-interactive hover:bg-interactive/8 active:bg-interactive/12',
        className,
      )}
      {...props}
    >
      <span aria-hidden="true" className="flex h-13.5 shrink-0 items-center">
        {icon.kind === 'image' ? (
          <Image
            src={icon.src}
            alt=""
            width={Math.round(icon.width)}
            height={icon.height}
            // Les exports sont en preserveAspectRatio="none" : la boîte exacte de la maquette.
            style={{ width: icon.width, height: icon.height }}
          />
        ) : (
          <span className="font-body text-[36px] font-bold leading-[normal] text-interactive-soft" style={{ width: icon.width }}>
            {icon.text}
          </span>
        )}
      </span>
      <span className="min-w-0 font-display text-cta leading-[normal] text-title">
        {label}
        {linked && linkedLabel ? <span className="sr-only"> — {linkedLabel}</span> : null}
      </span>
    </button>
  );
}
