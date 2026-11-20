'use client';

import { Plus } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';

/**
 * Le bouton + de l'onglet Feeds, qui ouvre la sheet de rédaction (04/11/2026) — NON DESSINÉ.
 * Rond, fond --color-brand comme le bouton primaire, en bas à droite de
 * la colonne de l'écran, au-dessus de la NavTab.
 *
 * Placé dans le flux, en fin d'écran, en `sticky` (règle v3-responsive : pas de mesure en JS) : il
 * reste collé au bas de la zone qui défile, au-dessus de la réserve de la NavTab
 * (`--v3-nav-space`), et descend avec elle quand elle part au défilement (`retracted`).
 */
export function FeedComposeButton({ onClick, retracted = false }: { onClick: () => void; retracted?: boolean }) {
  const t = useTranslations('v3Feed.compose');
  return (
    <div
      className={clsx(
        'pointer-events-none sticky z-10 flex justify-end px-5',
        'bottom-[calc(var(--v3-nav-space)+1rem)] transition-transform duration-200 ease-out motion-reduce:transition-none',
        retracted && 'translate-y-[var(--v3-nav-space)]',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={t('open')}
        className={clsx(
          'pointer-events-auto flex size-14 items-center justify-center rounded-full bg-brand text-on-brand shadow-lg',
          'transition-opacity duration-150 hover:opacity-90 active:opacity-80 motion-reduce:transition-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        )}
      >
        <Plus size={28} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
