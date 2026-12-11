'use client';

import clsx from 'clsx';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useId, type Ref } from 'react';
import { SEARCH_INPUT_MAX_LENGTH } from '@/lib/v3/searchScreen';
import { tipAnchor } from '@/lib/v3/tips';

/**
 * Champ de recherche — Figma « SearchField » 93:8191 : 356×56, rayon 12, bordure violette, loupe
 * Phosphor MagnifyingGlass 24px, « Recherche » en Fragment Mono.
 * - « Par défaut » (93:8192) : loupe et libellé en --color-interactive, sans fond ;
 * - « active » (93:8196) : halo --shadow-field-glow, loupe et saisie de la couleur du texte de la page.
 * L'état actif est le focus (`focus-within`), en CSS.
 *
 * Non dessinés, conçus ici : la croix « Effacer » (Phosphor X, quand le
 * champ n'est pas vide), la ligne « trois caractères au moins » sous le champ.
 *
 * Saisie à 16px : en dessous, Safari sur iPhone zoome la page au focus. Pas de correction ni de
 * majuscule automatiques : on tape des pseudos. Entrée ferme le clavier (`onSubmit`), la recherche
 * part d'elle-même.
 */
export function SearchField({
  ref,
  value,
  onChange,
  onClear,
  onSubmit,
  hint,
  tip = false,
  className,
}: {
  ref?: Ref<HTMLInputElement>;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  onSubmit?: () => void;
  /** Texte sous le champ (« trois caractères au moins ») ; la région d'annonce reste montée. */
  hint?: string | null;
  /** Le tutoriel (10/12) : le champ est l'élément montré par l'astuce « Une personne ou une communauté ». */
  tip?: boolean;
  className?: string;
}) {
  const t = useTranslations('v3Search.field');
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
      className={clsx('flex flex-col gap-1.5', className)}
    >
      <label htmlFor={id} className="sr-only">
        {t('label')}
      </label>
      <div
        {...tipAnchor(tip ? 'search_field' : null)}
        className={clsx(
          'group flex h-14 items-center gap-3 rounded-field border-control border-interactive pr-1.5 pl-4 text-interactive',
          'transition-[box-shadow,color] duration-150 motion-reduce:transition-none',
          'focus-within:text-on-bg focus-within:shadow-field-glow',
        )}
      >
        <MagnifyingGlass aria-hidden="true" focusable="false" size={24} className="shrink-0" />
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={SEARCH_INPUT_MAX_LENGTH}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t('placeholder')}
          aria-describedby={hintId}
          // Le focus se lit sur le cadre (halo) : l'input n'a pas d'anneau propre.
          className="h-full min-w-0 flex-1 bg-transparent font-display text-body leading-[normal] text-on-bg caret-interactive outline-none placeholder:text-interactive group-focus-within:placeholder:text-on-bg-muted"
        />
        {value !== '' ? (
          <button
            type="button"
            onClick={onClear}
            aria-label={t('clear')}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
          >
            <X aria-hidden="true" focusable="false" size={20} />
          </button>
        ) : null}
      </div>
      <p id={hintId} role="status" className={clsx('px-1 font-body text-caption leading-copy font-medium text-on-bg-muted', !hint && 'sr-only')}>
        {hint ?? ''}
      </p>
    </form>
  );
}
