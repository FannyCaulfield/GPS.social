'use client';

import clsx from 'clsx';
import { useId, type ReactNode } from 'react';
import { Switch } from '@/components/v3/ui/Switch';

/**
 * Carte d'une sous-page des Réglages — Figma « Settings-card » (36:9601) et cartes de 36:9607 /
 * 36:12836 : titre (Fragment Mono 18) et Switch sur une ligne, texte, puis un contenu libre
 * (étapes, garanties, lien).
 *
 * `disabled` : la carte entière à 50 % d'opacité et le Switch inerte, comme « Messages Privés
 * Mastodon » dans la maquette ; `disabledHint` dit pourquoi (conçu ici).
 */
export function SettingsCard({
  title,
  checked,
  onCheckedChange,
  disabled = false,
  disabledHint,
  children,
  footer,
}: {
  title: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  disabledHint?: string;
  /** Texte de la carte. */
  children: ReactNode;
  /** Sous le texte : étapes, garanties, bouton. */
  footer?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 rounded-card bg-surface-soft p-5">
      <div className={clsx('flex flex-col gap-4', disabled && 'opacity-50')}>
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="font-display text-card-title leading-[normal] text-on-bg">
            {title}
          </h2>
          <Switch aria-labelledby={titleId} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
        </div>
        <div className="font-body text-body leading-copy text-on-bg-muted">{children}</div>
        {footer}
      </div>
      {disabled && disabledHint ? <p className="font-body text-caption leading-copy font-medium text-on-bg">{disabledHint}</p> : null}
    </section>
  );
}
