import clsx from 'clsx';
import { Check, CircleAlert } from 'lucide-react';
import { useId, type ComponentPropsWithRef } from 'react';

/**
 * Field — Figma node 1:1785 (fichier kJkLML7HU3it5iJ2aT2yQP).
 *
 * Dessiné dans Figma (variante `propriete1`) : vide (`input-default`, fond
 * --color-field / bordure --color-border), focus + saisie (`typing+suggestion`,
 * bordure --color-interactive ; la maquette exporte un fond blanc littéral mais
 * tokens.css documente --color-surface comme « champ en saisie », c'est cette
 * intention qui est suivie) et rempli (`typed`, fond --color-surface-raised /
 * bordure --color-border-strong).
 * Conçus ici, non dessinés : hover, disabled, error. `error` réutilise
 * --color-error pour la bordure et le message, jamais seul : icône + texte.
 *
 * « Vide » / « rempli » sont déduits en CSS pur via `:placeholder-shown`, donc
 * en champ contrôlé comme non contrôlé, sans JS — d'où le repli du placeholder
 * sur un espace quand l'appelant n'en fournit pas. Ne vaut que pour les types
 * d'input qui acceptent un placeholder (text, email, url, search, tel,
 * password, number).
 *
 * Pas de 'use client' : useId est disponible côté serveur et le composant ne
 * pose aucun gestionnaire lui-même.
 *
 * `backdrop` : le libellé et l'aide sont posés sur le fond qui porte le champ,
 * pas dans le champ. En thème dark la page est sombre mais la sheet reste
 * blanche, et leurs tokens (--color-text-strong, --color-text) n'ont qu'une
 * valeur : illisibles sur la page dark. L'appelant dit donc où il pose le
 * champ, comme pour SecondaryButton. Aucun token créé : `page` réutilise
 * --color-text-on-bg, le seul token texte à deux valeurs. L'input, lui, porte
 * son propre fond : rien n'y change.
 */

export type FieldProps = ComponentPropsWithRef<'input'> & {
  /** Libellé du champ : toujours un vrai <label>, requis pour l'a11y. */
  label: string;
  /** Passe le libellé en sr-only quand le contexte porte déjà l'information. */
  hideLabel?: boolean;
  /** Message d'erreur. Sa présence bascule le champ en aria-invalid. */
  error?: string;
  /** Texte d'aide. Reste affiché en cas d'erreur : c'est là qu'il sert le plus. */
  hint?: string;
  /** Ce que la saisie a permis de trouver (« Votre serveur : … »). Prend la place de l'aide, jamais avec une erreur. */
  success?: string;
  /**
   * Fond sur lequel le champ est posé. `surface` (défaut) : sheet, modale, carte.
   * `page` : directement sur le fond de page — libellé et aide passent en
   * --color-text-on-bg, clair en thème dark.
   */
  backdrop?: 'surface' | 'page';
};

// Classes écrites en toutes lettres : Tailwind ne génère que ce qu'il lit.
const LABEL_COLOR_CLASSES = {
  surface: 'text-strong',
  page: 'text-on-bg',
} as const;

// Sur la page, l'aide prend la même couleur que le libellé : il n'existe pas de
// variante atténuée de --color-text-on-bg. La hiérarchie tient à la taille et à la police.
const HINT_COLOR_CLASSES = {
  surface: 'text-default',
  page: 'text-on-bg',
} as const;

export function Field({
  ref,
  id: idProp,
  label,
  hideLabel = false,
  error,
  hint,
  success,
  backdrop = 'surface',
  placeholder,
  className,
  'aria-describedby': ariaDescribedByProp,
  ...rest
}: FieldProps) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const hasError = Boolean(error);
  // Un id n'existe que si l'élément qu'il désigne est rendu : aria-describedby
  // ne pointe jamais dans le vide, et vaut undefined sans hint ni erreur.
  const errorId = hasError ? `${id}-error` : undefined;
  const found = hasError ? undefined : success;
  const hintId = hint || found ? `${id}-hint` : undefined;
  const describedBy = [errorId, hintId, ariaDescribedByProp].filter(Boolean).join(' ') || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className={clsx(
          'font-display text-label leading-flat',
          LABEL_COLOR_CLASSES[backdrop],
          hideLabel && 'sr-only',
        )}
      >
        {label}
      </label>

      <input
        ref={ref}
        id={id}
        // Un placeholder est toujours présent (repli sur un espace) pour que
        // `:placeholder-shown` distingue vide et rempli.
        placeholder={placeholder || ' '}
        aria-invalid={hasError ? 'true' : undefined}
        aria-describedby={describedBy}
        className={clsx(
          // Ne pas ajouter la classe Tailwind qui retire l'outline : en v4 elle force
          // --tw-outline-style à none, ce qui éteint aussi l'anneau de focus-visible.
          'h-[50px] w-full rounded-field border-control px-4',
          // Placeholder et aide en --color-text, pas dans le gris atténué du système :
          // #787878 sur le fond du champ vide (#e0e0e0) tombe à 3,3:1 et ne se lit pas à
          // l'écran. Le placeholder reste plus clair que la valeur saisie et le champ
          // rempli change de fond : un exemple ne se confond pas avec une saisie.
          'font-display text-field text-strong placeholder:text-default',
          'transition-colors duration-150 motion-reduce:transition-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
          'placeholder-shown:bg-field not-placeholder-shown:bg-surface-raised focus-visible:bg-surface',
          'disabled:cursor-not-allowed disabled:opacity-50',
          hasError
            ? 'border-error'
            : // Au repos, même bordure (--color-border-strong) pour le champ vide et le rempli :
              // celle que la maquette donne au champ vide (#e5e7eb) est plus claire que son
              // fond (#e0e0e0), donc invisible sur un fond clair — tokens.css la note déjà
              // « à revoir ». Vide et rempli restent distingués par le fond. Le survol annonce
              // la couleur du focus.
              // `enabled:focus-visible:` et non `focus-visible:` : même spécificité que
              // `enabled:hover:` et émis après lui, l'ordre ne dépend donc pas du survol.
              'border-strong enabled:hover:border-interactive enabled:focus-visible:border-interactive',
          className,
        )}
        {...rest}
      />

      {hasError ? (
        // role="alert" : une erreur de validation est annoncée dès qu'elle
        // apparaît, sans attendre que le champ reprenne le focus.
        <p
          id={errorId}
          role="alert"
          className="flex items-start gap-1.5 font-body text-caption leading-copy text-error"
        >
          <CircleAlert aria-hidden="true" focusable="false" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {found ? (
        // role="status" : annoncé sans couper la saisie. Jamais la couleur seule : icône + texte.
        <p id={hintId} role="status" className="flex items-start gap-1.5 font-body text-caption leading-copy text-success">
          <Check aria-hidden="true" focusable="false" className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{found}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className={clsx('font-body text-caption leading-copy', HINT_COLOR_CLASSES[backdrop])}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
