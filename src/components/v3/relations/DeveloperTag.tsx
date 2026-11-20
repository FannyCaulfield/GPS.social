'use client';

import clsx from 'clsx';
import { Code } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';

/**
 * Easter egg (proposition, /dev/components#easter_egg) : sur la carte de profil du compte qui a
 * codé l'application, cette étiquette remplace celle de sa communauté (et de sa sous-communauté).
 * Même forme que l'étiquette de communauté (rayon 4, padding 2/6, 13 px), à la couleur de la
 * marque : aucune teinte de communauté, pour qu'on ne la prenne pas pour une communauté.
 * - `solid` : le texte seul, General Sans Bold, comme une communauté ;
 * - `code` : la police mono de l'app et l'icône Phosphor `Code` (</>), le clin d'œil au métier.
 * Non dessinée par la maquette. Le compte se reconnaît à son identifiant fixe (DID Bluesky,
 * compte Mastodon complet), jamais au pseudo : pas encore branché sur les écrans.
 */
export type DeveloperTagLook = 'solid' | 'code';

export function DeveloperTag({ look = 'solid', className }: { look?: DeveloperTagLook; className?: string }) {
  const t = useTranslations('v3Relations');
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-tag bg-brand px-1.5 py-0.5 text-caption leading-[normal] text-on-brand',
        look === 'code' ? 'font-display font-medium' : 'font-body font-bold',
        className,
      )}
    >
      {look === 'code' ? <Code aria-hidden className="size-3.5 shrink-0" weight="bold" /> : null}
      {t('profile.appDeveloper')}
    </span>
  );
}
