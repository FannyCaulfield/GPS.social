import clsx from 'clsx';
import { CircleAlert } from 'lucide-react';
import { useId, type ComponentPropsWithRef } from 'react';

/**
 * TextAreaField — le pendant multiligne de Field (Figma 1:1785), non dessiné : mêmes tokens,
 * mêmes états (vide / focus / rempli déduits en CSS par `:placeholder-shown`, erreur = bordure
 * --color-error + icône + texte), même contrat de libellé, d'aide et de `backdrop`. Voir Field
 * pour le détail de ces choix ; seuls changent la hauteur (plusieurs lignes, redimensionnable en
 * hauteur) et le padding vertical.
 */

export type TextAreaFieldProps = ComponentPropsWithRef<'textarea'> & {
  label: string;
  hideLabel?: boolean;
  error?: string;
  hint?: string;
  backdrop?: 'surface' | 'page';
};

const LABEL_COLOR_CLASSES = {
  surface: 'text-strong',
  page: 'text-on-bg',
} as const;

const HINT_COLOR_CLASSES = {
  surface: 'text-default',
  page: 'text-on-bg',
} as const;

export function TextAreaField({
  ref,
  id: idProp,
  label,
  hideLabel = false,
  error,
  hint,
  backdrop = 'surface',
  placeholder,
  rows = 5,
  className,
  'aria-describedby': ariaDescribedByProp,
  ...rest
}: TextAreaFieldProps) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const hasError = Boolean(error);
  const errorId = hasError ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const describedBy = [errorId, hintId, ariaDescribedByProp].filter(Boolean).join(' ') || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className={clsx('font-display text-label leading-flat', LABEL_COLOR_CLASSES[backdrop], hideLabel && 'sr-only')}
      >
        {label}
      </label>

      <textarea
        ref={ref}
        id={id}
        rows={rows}
        placeholder={placeholder || ' '}
        aria-invalid={hasError ? 'true' : undefined}
        aria-describedby={describedBy}
        className={clsx(
          'w-full resize-y rounded-field border-control px-4 py-3',
          'font-display text-field leading-copy text-strong placeholder:text-default',
          'transition-colors duration-150 motion-reduce:transition-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
          'placeholder-shown:bg-field not-placeholder-shown:bg-surface-raised focus-visible:bg-surface',
          'disabled:cursor-not-allowed disabled:opacity-50',
          hasError
            ? 'border-error'
            : 'border-strong enabled:hover:border-interactive enabled:focus-visible:border-interactive',
          className,
        )}
        {...rest}
      />

      {hasError ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 font-body text-caption leading-copy text-error">
          <CircleAlert aria-hidden="true" focusable="false" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {hint ? (
        <p id={hintId} className={clsx('font-body text-caption leading-copy', HINT_COLOR_CLASSES[backdrop])}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
