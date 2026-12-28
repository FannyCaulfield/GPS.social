'use client';

import clsx from 'clsx';
import { ArrowRight, ArrowUpRight, Plus } from '@phosphor-icons/react';
import { useId, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { Switch } from '@/components/v3/ui/Switch';

/**
 * Ligne des Réglages v3 — Figma « Settings_Item » (36:8580 …) : icône 24px, libellé (Fragment Mono
 * 16), sous-texte facultatif (General Sans 13), à droite une action ; séparateur en bas, inset de
 * 24px comme le contenu.
 *
 * À droite, selon `kind` :
 * - `remove` / `add` : un bouton TEXTE à part — « Délier » (atténué) ou « + Connecter »
 *   (--color-interactive) —, nommé pour les lecteurs d'écran par `actionLabel` (« Délier X »).
 *   La maquette dessinait un ✕ seul, jugé pas assez parlant (22/09) : le sous-texte porte le compte
 *   lié (`@pseudo`). La ligne elle-même n'est pas cliquable ;
 * - `link` : toute la ligne est un lien, flèche à droite (sous-pages) ; `value` s'affiche avant ;
 * - `newTab` : toute la ligne est un lien qui s'ouvre dans un nouvel onglet, flèche oblique à droite
 *   (« À propos » : confidentialité, code source) ; `newTabLabel` le dit aux lecteurs d'écran ;
 * - `button` : toute la ligne est un bouton (déconnexion, suppression, langue) ; flèche si `chevron` ;
 * - `switch` : un Switch nommé par le libellé de la ligne ;
 * - `static` : rien.
 * `tone` : `danger` (suppression, --color-brand), `account` (libellé en General Sans, ligne du compte).
 * Conçus ici, non dessinés : hover (voile --color-interactive à 8 %), focus-visible, désactivé.
 */

type RowBase = {
  icon?: ReactNode;
  label: string;
  description?: string;
  /** Le sous-texte passe à la ligne au lieu d'être coupé (une phrase à lire en entier, pas un pseudo). */
  wrapDescription?: boolean;
  tone?: 'default' | 'account' | 'danger';
};

export type SettingsRowProps = RowBase &
  (
    | { kind: 'static' }
    | { kind: 'remove' | 'add'; actionText: string; actionLabel: string; onAction: () => void; disabled?: boolean }
    | { kind: 'link'; href: string; value?: string; onClick?: () => void }
    | { kind: 'newTab'; href: string; newTabLabel: string; onClick?: () => void }
    | { kind: 'button'; onClick: () => void; value?: string; chevron?: boolean; disabled?: boolean }
    | { kind: 'switch'; checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean }
  );

const INTERACTIVE_CLASSES = clsx(
  'block w-full px-6 text-left transition-colors duration-150 motion-reduce:transition-none',
  'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
);

const ACTION_BUTTON_CLASSES = clsx(
  'flex shrink-0 items-center gap-1 rounded-tile px-2 py-1 font-display text-label leading-[normal] whitespace-nowrap',
  'transition-colors duration-150 motion-reduce:transition-none',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
);

export function SettingsRow(props: SettingsRowProps) {
  const { icon, label, description, wrapDescription = false, tone = 'default' } = props;
  const labelId = useId();

  const text = (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span
        id={labelId}
        className={clsx(
          'text-body leading-[normal]',
          tone === 'default' && 'font-display text-on-bg',
          tone === 'account' && 'font-body font-medium text-on-bg',
          tone === 'danger' && 'font-body font-medium text-brand',
        )}
      >
        {label}
      </span>
      {description ? (
        <span className={clsx('font-body text-caption leading-[normal] font-medium text-on-bg-muted', !wrapDescription && 'truncate')}>{description}</span>
      ) : null}
    </span>
  );

  const leading = icon ? (
    <span aria-hidden="true" className="flex shrink-0 items-center justify-center text-on-bg">
      {icon}
    </span>
  ) : null;

  const value =
    (props.kind === 'link' || props.kind === 'button') && props.value ? (
      <span className="shrink-0 font-body text-caption leading-[normal] font-medium text-on-bg-muted">{props.value}</span>
    ) : null;

  const arrow = <ArrowRight aria-hidden="true" focusable="false" size={24} className="shrink-0 text-on-bg-muted" />;

  const line = (trailing: ReactNode) => (
    <span className="flex items-center gap-4 border-b border-nav py-4">
      {leading}
      {text}
      {value}
      {trailing}
    </span>
  );

  switch (props.kind) {
    case 'link':
      return (
        <Link href={props.href} onClick={props.onClick} className={INTERACTIVE_CLASSES}>
          {line(arrow)}
        </Link>
      );
    case 'newTab': {
      const trailing = (
        <>
          <span className="sr-only">{props.newTabLabel}</span>
          <ArrowUpRight aria-hidden="true" focusable="false" size={24} className="shrink-0 text-on-bg-muted" />
        </>
      );
      // Une page de l'app (la politique de confidentialité) garde sa langue : le Link localisé ; une adresse externe : un lien simple.
      return props.href.startsWith('/') ? (
        <Link href={props.href} target="_blank" rel="noopener noreferrer" onClick={props.onClick} className={INTERACTIVE_CLASSES}>
          {line(trailing)}
        </Link>
      ) : (
        <a href={props.href} target="_blank" rel="noopener noreferrer" onClick={props.onClick} className={INTERACTIVE_CLASSES}>
          {line(trailing)}
        </a>
      );
    }
    case 'button':
      return (
        <button
          type="button"
          onClick={props.disabled ? undefined : props.onClick}
          aria-disabled={props.disabled || undefined}
          className={clsx(INTERACTIVE_CLASSES, props.disabled && 'cursor-not-allowed opacity-50')}
        >
          {line(props.chevron ? arrow : null)}
        </button>
      );
    case 'switch':
      return (
        <div className="px-6">
          {line(
            <Switch
              aria-labelledby={labelId}
              checked={props.checked}
              onCheckedChange={props.onCheckedChange}
              disabled={props.disabled}
            />,
          )}
        </div>
      );
    case 'remove':
    case 'add':
      return (
        <div className="px-6">
          {line(
            <button
              type="button"
              aria-label={props.actionLabel}
              aria-disabled={props.disabled || undefined}
              onClick={props.disabled ? undefined : props.onAction}
              className={clsx(
                ACTION_BUTTON_CLASSES,
                props.kind === 'remove'
                  ? 'text-on-bg-muted hover:bg-interactive/8 hover:text-on-bg'
                  : 'text-interactive hover:bg-interactive/8',
                props.disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              {props.kind === 'add' ? <Plus aria-hidden="true" focusable="false" size={16} /> : null}
              {props.actionText}
            </button>,
          )}
        </div>
      );
    case 'static':
      return <div className="px-6">{line(null)}</div>;
  }
}
