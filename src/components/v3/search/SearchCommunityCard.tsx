'use client';

import clsx from 'clsx';
import type { MouseEvent } from 'react';
import { ShareNetwork } from '@phosphor-icons/react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { SearchCommunity } from '@/lib/types/search';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { communityName } from '@/lib/v3/communities';
import { searchCommunityHref } from '@/lib/v3/searchScreen';

/**
 * Carte d'une communauté ou d'une sous-communauté trouvée — Figma « Cat-community » 93:8144 : 196×140,
 * blanche en dark comme en light, rayon 16 ; l'icône du graphe à la couleur de la communauté (Phosphor
 * ShareNetwork plein, 32px), le libellé en capitales grasses, le nombre, « Voir sur la carte → » en
 * Fragment Mono rose souligné. Toute la carte est le lien, vers
 * /app/communaute?community=<id>[&sub=<C.k>]&from=search (17/11 : l'onglet Communauté, la carte
 * placée sur elle à son échelle, sa fiche ouverte ; fermer la fiche mobile ramène à la recherche).
 * Desktop : `onOpen` reçoit le clic et choisit la communauté sans attendre la page (`SearchScreen`).
 *
 * Le nom est celui de la réponse (le catalogue lu par le serveur : un nom renommé dans `/admin` se voit
 * tout de suite) ; la teinte, celle du catalogue de l'onglet. Une sous-communauté dit sa communauté
 * dessous (« dans <nom> »), comme la recherche de `/discover`.
 *
 * Écarts à la maquette : elle écrit « 1.2k connexions » — le chiffre
 * servi compte les comptes du graphe dans la communauté, on écrit « comptes » (13/10) ; la
 * ligne est masquée quand le chiffre est indisponible.
 */
export function SearchCommunityCard({
  community,
  onOpen,
  cta = 'map',
  className,
}: {
  community: SearchCommunity;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /**
   * Le lien du bas : « Voir sur la carte → » (une communauté trouvée), ou « Voir la fiche → » (« Votre
   * communauté » de la page du champ vide, 07/12, l'esquisse 257:32). Le même chemin dans les deux cas.
   */
  cta?: 'map' | 'sheet';
  className?: string;
}) {
  const t = useTranslations('v3Search.community');
  const format = useFormatter();
  const locale = useLocale();
  const communities = useCommunities();
  const label = communityName(community.name, locale);
  const parent = community.sub ? communityName(community.communityName, locale) : null;

  return (
    <Link
      href={searchCommunityHref(community)}
      onClick={onOpen}
      className={clsx(
        'flex h-[140px] w-[196px] shrink-0 flex-col justify-center gap-3 rounded-card bg-surface-raised p-4',
        'transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        className,
      )}
    >
      <span className="flex items-center gap-3">
        <ShareNetwork aria-hidden="true" focusable="false" size={32} weight="fill" className={clsx('shrink-0', communities.style(community.id)?.icon ?? 'text-interactive')} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 min-w-0 font-body text-label leading-[normal] font-bold break-words text-title uppercase">{label}</span>
          {parent ? <span className="line-clamp-1 min-w-0 font-body text-caption leading-[normal] text-subtle">{t('inCommunity', { name: parent })}</span> : null}
        </span>
      </span>
      {community.size !== null ? (
        <span className="font-body text-body leading-[normal] text-default">
          {t('size', { count: community.size, size: format.number(community.size, { notation: 'compact', maximumFractionDigits: 1 }) })}
        </span>
      ) : null}
      <span className="font-display text-micro leading-flat text-brand underline underline-offset-4">{t(cta === 'sheet' ? 'seeSheet' : 'see')}</span>
    </Link>
  );
}
