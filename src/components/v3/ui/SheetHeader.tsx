'use client';

import { X, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import type { ReactNode } from 'react';

/**
 * L'en-tête et le pied de la famille Publier / Signaler / Contacter (`BottomSheet dialog`) — 10/11,
 * d'après l'esquisse de la session (maquettes `kJkLML7HU3it5iJ2aT2yQP`, page 178:9020, section
 * 181:9020). Non dessinés.
 *
 * - En-tête : une tuile d'icône (violette ; rouge pour un signalement), le titre en Fragment Mono,
 *   ✕ qui ferme comme « Annuler » ; le texte d'intro dessous.
 * - Pied : l'action principale et « Annuler ». Sous le seuil desktop, empilés pleine largeur (comme
 *   avant) ; à partir de 1024 px, côte à côte à droite (« Annuler » à gauche de l'action), sous un
 *   filet qui va d'un bord à l'autre de la sheet. Les boutons reçoivent `SHEET_PRIMARY_CLASSES` /
 *   `SHEET_SECONDARY_CLASSES` : pleine largeur sur mobile, à leur taille sur desktop.
 */
export function SheetHeader({
  icon: Glyph,
  tone = 'default',
  title,
  intro,
  closeLabel,
  onClose,
  closeDisabled = false,
}: {
  icon: Icon;
  /** `certified` (07/12) : la tuile au bleu de Bluesky, icône pleine — la sheet du badge « Certifié ». */
  tone?: 'default' | 'error' | 'certified';
  title: string;
  intro?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  closeDisabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3.5">
        <span
          aria-hidden="true"
          className={clsx(
            'flex size-10 shrink-0 items-center justify-center rounded-field',
            tone === 'error' ? 'bg-error-soft text-error' : tone === 'certified' ? 'bg-platform-bluesky/10 text-platform-bluesky' : 'bg-interactive-faint text-interactive',
          )}
        >
          <Glyph size={20} weight={tone === 'certified' ? 'fill' : 'bold'} focusable="false" />
        </span>
        <p className="min-w-0 flex-1 font-display text-heading leading-[normal] text-title">{title}</p>
        <button
          type="button"
          onClick={onClose}
          disabled={closeDisabled}
          aria-label={closeLabel}
          className={clsx(
            'flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-soft text-title',
            'transition-opacity duration-150 hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
          )}
        >
          <X size={16} weight="bold" aria-hidden focusable="false" />
        </button>
      </div>
      {intro ? <p className="font-body text-body leading-copy text-default">{intro}</p> : null}
    </div>
  );
}

/** Pleine largeur sous le seuil, à sa taille et plus compact à partir de 1024 px. */
export const SHEET_PRIMARY_CLASSES = 'desktop:w-auto desktop:px-7 desktop:py-3.5 desktop:text-body';
export const SHEET_SECONDARY_CLASSES = 'desktop:w-auto';

/** Les actions : l'action principale EN PREMIER (elle reste la première au clavier et sur mobile). */
export function SheetActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        'flex flex-col gap-3',
        'desktop:-mx-8 desktop:flex-row-reverse desktop:items-center desktop:justify-start desktop:border-t desktop:border-rule desktop:px-8 desktop:pt-5',
        className,
      )}
    >
      {children}
    </div>
  );
}
