'use client';

import { X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';

/**
 * « Communautés de vos followers » — Figma « Follow-communities » 51:5951 (onglet Vous suit) :
 * titre General Sans Medium 12 en capitales, pastilles (fond de la couleur à 12 %, point, texte
 * Medium 12), 5 puis « Voir plus ».
 * Écarts : couleurs = la palette des communautés (la
 * maquette avait une autre palette ici, incohérente avec les anneaux) ; texte des pastilles en
 * couleur du texte et non de la communauté (Science ou Art sur fond sombre passaient sous 3:1),
 * le point garde la couleur. « Voir moins » ajouté pour replier.
 * Numéros hors de la version ignorés (catalogue, C6). Vide : rien (le bloc est masqué).
 *
 * Filtre de la liste (090, 16 et 21/10 ; NON DESSINÉ) : avec `onSelect`, chaque pastille est
 * un bouton à bascule (`aria-pressed`) qui réduit Vous suit à sa communauté ; un second clic
 * l'enlève, une seule à la fois. La pastille cochée prend le fond plein de sa communauté (celui de
 * l'étiquette de communauté, `style.tag`), point de la couleur du texte ; elle reste visible même
 * repliée. « ✕ Toutes » enlève le filtre. Le pourcentage ne promet pas un nombre de lignes : la
 * liste ne montre que les personnes que GPS.social sait nommer.
 */
export type FollowersCommunityStat = { community: number; percentage: number };

const COLLAPSED = 5;

export function FollowersCommunities({
  stats,
  selected = null,
  selectedLabel = null,
  highlighted = null,
  onSelect,
  onClear,
  onExpandedChange,
  className,
}: {
  stats: FollowersCommunityStat[];
  /** La communauté qui filtre la liste ; null = aucune. */
  selected?: number | null;
  /** Desktop, DK5 : le nom du filtre quand c'est une sous-communauté de `selected` (122). */
  selectedLabel?: string | null;
  /**
   * Desktop, DK5 (esquisse D8) : la communauté de la modale « Vos relations dans <nom> » ouverte sur
   * la carte — sa pastille allumée comme une pastille cochée, sans filtrer la liste.
   */
  highlighted?: number | null;
  /** Sans lui, les pastilles ne sont pas cliquables. */
  onSelect?: (community: number) => void;
  /** Enlève le filtre (« ✕ Toutes »). */
  onClear?: () => void;
  /** Le bloc déplié ou replié (mesure Umami de l'écran). */
  onExpandedChange?: (expanded: boolean) => void;
  className?: string;
}) {
  const t = useTranslations('v3Relations');
  const format = useFormatter();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const communities = useCommunities();

  const known = stats.filter((stat) => communities.has(stat.community)).sort((a, b) => b.percentage - a.percentage);
  if (known.length === 0) return null;
  // La pastille cochée reste visible quand la liste est repliée.
  const shown = expanded
    ? known
    : known.filter((stat, index) => index < COLLAPSED || stat.community === selected || stat.community === highlighted);
  const hidden = known.length - shown.length;
  const selectedName = selected !== null ? (selectedLabel ?? communities.name(selected)) : null;

  return (
    <section className={clsx('flex flex-col gap-3 px-6', className)}>
      <h2 className="font-body text-micro leading-[normal] font-medium uppercase text-on-bg">{t('followersCommunities.title')}</h2>
      <ul id={listId} className="flex flex-wrap items-center gap-2">
        {shown.map((stat) => {
          const style = communities.style(stat.community);
          const name = communities.name(stat.community);
          if (!style || !name) return null;
          const label = t('followersCommunities.chip', {
            label: name,
            percent: format.number(stat.percentage / 100, { style: 'percent', maximumFractionDigits: 0 }),
          });
          if (!onSelect) {
            return (
              <li key={stat.community} className={clsx('flex items-center gap-1.5 rounded-pill px-3 py-1.5', style.chip)}>
                <span aria-hidden="true" className={clsx('size-2 rounded-pill', style.dot)} />
                <span className="font-body text-micro leading-flat font-medium text-on-bg">{label}</span>
              </li>
            );
          }
          const pressed = stat.community === selected || stat.community === highlighted;
          return (
            <li key={stat.community}>
              <button
                type="button"
                data-relations-pill=""
                aria-pressed={pressed}
                onClick={() => onSelect(stat.community)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-pill px-3 py-1.5 font-body text-micro leading-flat font-medium',
                  'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
                  pressed ? style.tag : clsx(style.chip, 'text-on-bg hover:bg-interactive/20'),
                )}
              >
                <span aria-hidden="true" className={clsx('size-2 rounded-pill', pressed ? 'bg-current' : style.dot)} />
                {label}
              </button>
            </li>
          );
        })}
        {hidden > 0 || (expanded && known.length > COLLAPSED) ? (
          <li>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => {
                onExpandedChange?.(!expanded);
                setExpanded(!expanded);
              }}
              className="rounded-pill px-2 py-1.5 font-body text-micro leading-flat font-medium text-on-bg-muted transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
            >
              {expanded ? t('followersCommunities.less') : t('followersCommunities.more')}
            </button>
          </li>
        ) : null}
      </ul>
      {/* Région toujours présente : le lecteur d'écran annonce la pose et le retrait du filtre. */}
      <div className={clsx('flex flex-wrap items-center gap-x-2 gap-y-1', !(onSelect && selectedName) && 'sr-only')}>
        <p role="status" className="font-body text-caption leading-copy font-medium text-on-bg-muted">
          {onSelect && selectedName ? t('followersCommunities.filtered', { label: selectedName }) : null}
        </p>
        {onSelect && selectedName && onClear ? (
          <button
            type="button"
            onClick={onClear}
            aria-label={t('followersCommunities.clearLabel', { label: selectedName })}
            className="inline-flex items-center gap-1 rounded-pill px-2 py-1.5 font-body text-micro leading-flat font-medium text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
          >
            <X aria-hidden="true" focusable="false" size={12} weight="bold" />
            {t('followersCommunities.clear')}
          </button>
        ) : null}
      </div>
    </section>
  );
}
