'use client';

import { MagnifyingGlass, UsersThree } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import type { SearchEmptyKind } from '@/lib/v3/searchScreen';

/**
 * Liste de comptes vide — NON DESSINÉ, dérivé de RelationsEmptyState (un rond, un titre, un
 * sous-texte). Trois cas :
 * - `no_result` : la saisie ne trouve personne — le texte dit pourquoi (seuls les comptes
 *   identifiés et visibles sont cherchables) ;
 * - `following_unknown` : filtre « Pertinent pour vous » sans aucun suivi connu
 *   (`followingKnown: false`) ;
 * - `empty_list` : « Tous » est vide à champ vide.
 */
const KEYS = { no_result: 'noResult', following_unknown: 'followingUnknown', empty_list: 'emptyList' } as const;

export function SearchEmptyState({ kind }: { kind: SearchEmptyKind }) {
  const t = useTranslations('v3Search.empty');
  const key = KEYS[kind];
  const Glyph = kind === 'no_result' ? MagnifyingGlass : UsersThree;
  return (
    <div className="flex flex-col items-center gap-4 px-8 py-10 text-center">
      <span aria-hidden="true" className="flex size-16 items-center justify-center rounded-pill bg-surface-soft text-on-bg">
        <Glyph focusable="false" size={32} />
      </span>
      <p className="font-display text-card-title leading-[normal] text-on-bg">{t(`${key}.title`)}</p>
      <p className="font-body text-caption leading-copy font-medium text-on-bg-muted">{t(`${key}.body`)}</p>
    </div>
  );
}
