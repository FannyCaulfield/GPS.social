'use client';

import { UsersThree } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { MyNetworkTab } from '@/lib/types/myNetwork';

/**
 * Liste vide de Vous suit, Suivi ou Lien mutuel — NON DESSINÉ (cas 6, esquisse 141:2 : un cercle,
 * un titre, un sous-texte). Dérivé des tuiles d'icône existantes
 * (--color-surface-soft, rond) et des titres de section de Réglages. À suivre n'a pas d'état
 * vide : l'onglet disparaît.
 *
 * Vous suit filtré par une communauté (090, `community`) et vide : même forme, NON DESSINÉ ; le
 * texte dit pourquoi le pourcentage du bloc ne donne pas de lignes, et un lien enlève le filtre.
 *
 * Filtré par plateforme (18/12, `networks`) et vide, dans tous les onglets (À suivre compris : sous le
 * filtre, l'onglet reste) : même forme, NON DESSINÉ (cas 18 du fichier « À voir avec David ») ; « Voir
 * tout le monde » enlève le filtre des plateformes (celui de la communauté reste).
 */
export function RelationsEmptyState({
  tab,
  community,
  networks,
}: {
  tab: MyNetworkTab;
  /** Vous suit filtré : le nom de la communauté et de quoi enlever le filtre. */
  community?: { name: string; onClear: () => void };
  /** Filtré par plateforme : les plateformes cochées, en toutes lettres, et de quoi enlever le filtre. */
  networks?: { names: string; onClear: () => void };
}) {
  const t = useTranslations('v3Relations.empty');
  return (
    <div className="flex flex-col items-center gap-4 px-8 py-12 text-center">
      <span aria-hidden="true" className="flex size-16 items-center justify-center rounded-pill bg-surface-soft text-on-bg">
        <UsersThree focusable="false" size={32} />
      </span>
      {networks ? (
        <>
          <p className="font-display text-card-title leading-[normal] text-on-bg">{t('networks.title')}</p>
          <p className="font-body text-caption leading-copy font-medium text-on-bg-muted">
            {t(tab === 'to_follow' ? 'networks.bodyToFollow' : 'networks.body', { networks: networks.names })}
          </p>
          <TextLink onClick={networks.onClear}>{t('networks.clear')}</TextLink>
        </>
      ) : community ? (
        <>
          <p className="font-display text-card-title leading-[normal] text-on-bg">{t('followersCommunity.title', { label: community.name })}</p>
          <p className="font-body text-caption leading-copy font-medium text-on-bg-muted">{t('followersCommunity.body')}</p>
          <TextLink onClick={community.onClear}>{t('followersCommunity.clear')}</TextLink>
        </>
      ) : tab === 'to_follow' ? null : (
        <>
          <p className="font-display text-card-title leading-[normal] text-on-bg">{t(`${tab}.title`)}</p>
          <p className="font-body text-caption leading-copy font-medium text-on-bg-muted">{t(`${tab}.body`)}</p>
        </>
      )}
    </div>
  );
}
