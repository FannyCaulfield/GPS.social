'use client';

import { ArrowUUpLeft, CheckSquare } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';

/**
 * Sélection manuelle d'À suivre — Figma « Select-list » 51:5859 :
 * - repos (`selec-manual`) : « Sélectionner manuellement » (General Sans Medium 13, violet — blanc
 *   en dark) + CheckSquare de 32px, à droite ;
 * - sélection (`select-manual-2`) : « Tout sélectionner » (Fragment Mono 14 souligné, rose) à
 *   gauche, ArrowUUpLeft de 32px (annuler) à droite.
 * « Tout sélectionner » = les lignes déjà chargées (décidé le 23/09).
 */
const LINK_CLASSES =
  'rounded-tile transition-opacity duration-150 hover:opacity-70 active:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none';

export function SelectionToolbar({
  selecting,
  onStart,
  onSelectAll,
  onCancel,
  className,
}: {
  selecting: boolean;
  onStart: () => void;
  onSelectAll: () => void;
  onCancel: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Relations.selection');

  if (!selecting) {
    return (
      <div className={clsx('flex justify-end px-6', className)}>
        <button type="button" onClick={onStart} className={clsx(LINK_CLASSES, 'flex items-center gap-4 text-interactive [[data-theme=dark]_&]:text-on-bg')}>
          <span className="font-body text-caption leading-[normal] font-medium">{t('manual')}</span>
          <CheckSquare aria-hidden="true" focusable="false" size={32} />
        </button>
      </div>
    );
  }

  return (
    <div className={clsx('flex items-center justify-between px-6', className)}>
      <button type="button" onClick={onSelectAll} className={clsx(LINK_CLASSES, 'font-display text-label leading-[normal] text-brand underline underline-offset-4')}>
        {t('all')}
      </button>
      <button type="button" onClick={onCancel} aria-label={t('cancel')} className={clsx(LINK_CLASSES, 'inline-flex min-h-11 min-w-11 items-center justify-center text-brand')}>
        <ArrowUUpLeft aria-hidden="true" focusable="false" size={32} />
      </button>
    </div>
  );
}

/**
 * Barre « Suivre la sélection (3) » — Figma, bas de 51:12337 / 51:9448 : PrimaryButton pleine
 * largeur, padding 12/24, collée en bas de la zone qui défile, au-dessus de la NavTab qui passe
 * par-dessus le contenu (`--v3-nav-space` ; 0 hors du shell, /dev/components). Fond :
 * --color-bg (la maquette dark n'était pas lisible dans les variables). Désactivée à 0.
 */
export function FollowSelectionBar({ count, loading = false, onFollow, className }: { count: number; loading?: boolean; onFollow: () => void; className?: string }) {
  const t = useTranslations('v3Relations.selection');
  return (
    <div className={clsx('sticky bottom-[var(--v3-nav-space,0px)] bg-page px-6 py-3', className)}>
      <PrimaryButton fullWidth disabled={count === 0} loading={loading} onClick={onFollow}>
        {t('follow', { count })}
      </PrimaryButton>
    </div>
  );
}
