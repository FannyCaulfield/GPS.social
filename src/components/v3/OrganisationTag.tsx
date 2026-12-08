'use client';

import clsx from 'clsx';
import { Buildings } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';

/**
 * L'étiquette « Organisation » (Fanny, 08/12 ; `docs/etat/ETAT_carte.md`, le « @ ») : une personne
 * morale (niveau `legal` : une fiche de consent.public_accounts — média, institution, association…),
 * pour qu'on ne la prenne pas pour un membre. Sur ses lignes de compte (le « @ », la recherche, les
 * comptes influents d'une fiche), sur ses posts et ses vidéos (feed, recherche « Posts », le 💬) et à
 * côté de son nom sur sa carte de profil.
 *
 * NON DESSINÉE (proposition de la session, 08/12 ; `docs/designer/A_VOIR_DESIGNER_recherche_posts.md`) :
 * la pastille de « Tag-relation » (51:5823 : 24 px, padding 0/12 réduit à 0/8, General Sans Medium 12),
 * en contour et texte gris (neutre : ni une relation, en fond violet, ni « via GPS.social », en contour
 * rose), avec l'icône Phosphor `Buildings` — `--color-text-on-bg-muted` sur le fond de page,
 * `--color-text-subtle` sur une sheet (`backdrop="surface"`, la carte de profil). `compact` : 20 px de
 * haut, pour l'en-tête d'un post. Le texte dit « Organisation » ; le nom accessible, ce qu'il veut dire.
 */
export function OrganisationTag({
  compact = false,
  backdrop = 'page',
  className,
}: {
  compact?: boolean;
  backdrop?: 'page' | 'surface';
  className?: string;
}) {
  const t = useTranslations('v3Organisation');
  return (
    <span
      title={t('label')}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-pill border border-current px-2 font-body text-micro leading-flat font-medium whitespace-nowrap',
        backdrop === 'page' ? 'text-on-bg-muted' : 'text-subtle',
        compact ? 'h-5' : 'h-6',
        className,
      )}
    >
      <Buildings aria-hidden="true" focusable="false" weight="bold" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{t('tag')}</span>
      <span className="sr-only">{t('label')}</span>
    </span>
  );
}
