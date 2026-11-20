'use client';

import clsx from 'clsx';
import { CaretDown } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/**
 * Intertitres des listes de Relations (30/09, migration 052) :
 * - À suivre : « Nouveaux depuis votre dernière visite (12) » au-dessus des contacts apparus dans
 *   la liste depuis la visite précédente, puis « Déjà dans votre liste » ;
 * - Suivi : « Suivis ces 7 derniers jours (400) » (20 lignes, puis « Voir les 380 autres »), puis
 *   « Tous vos suivis » (la liste complète : un suivi récent y figure aussi).
 * NON DESSINÉ. Dérivé du titre « Communautés de vos followers »
 * (text-micro, capitales, 500) ; `tone="new"` ajoute le point violet de l'onglet À suivre
 * (RelationTab, point de notification). Pas de ligne de séparation : l'espace suffit.
 */
export function RelationsSectionTitle({
  children,
  tone = 'default',
  className,
}: {
  children: ReactNode;
  tone?: 'default' | 'new';
  className?: string;
}) {
  return (
    <h3 className={clsx('flex items-center gap-2 px-6 pt-4 pb-1 font-body text-micro leading-[normal] font-medium uppercase text-on-bg', className)}>
      {tone === 'new' ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-pill bg-brand" /> : null}
      <span className="min-w-0">{children}</span>
    </h3>
  );
}

/**
 * « Voir les 380 autres » sous les 20 premières lignes d'un bloc. Dérivé du bouton « Voir plus »
 * de « Communautés de vos followers » (pilule, text-micro, voile au survol), centré, avec un
 * chevron vers le bas. `loading` : la suite se charge.
 */
export function RelationsShowMore({
  children,
  onClick,
  loading = false,
  controls,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  loading?: boolean;
  /** id de la liste que le bouton déplie (aria-controls). */
  controls?: string;
  className?: string;
}) {
  return (
    <div className={clsx('flex justify-center px-6 py-2', className)}>
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        aria-controls={controls}
        aria-busy={loading || undefined}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-pill px-4 py-2 font-body text-micro leading-flat font-medium text-on-bg-muted transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive disabled:opacity-60 motion-reduce:transition-none"
      >
        {children}
        <CaretDown aria-hidden="true" focusable="false" size={14} className="shrink-0" />
      </button>
    </div>
  );
}
