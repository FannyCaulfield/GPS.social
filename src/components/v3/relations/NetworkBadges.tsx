'use client';

import clsx from 'clsx';
import { Butterfly, LinkedinLogo, MastodonLogo, XLogo, YoutubeLogo, type Icon } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import type { MyNetworkNetwork } from '@/lib/types/myNetwork';

/**
 * Réseaux d'un contact — Figma « RS relations » (variante « 3 ») : pastilles de 18px qui se
 * chevauchent (pas de 15px), à la couleur du réseau, logo blanc de 10px, anneau de découpe blanc
 * (blanc aussi en dark, comme la maquette). Ordre de la maquette : Mastodon, Bluesky, X ;
 * YouTube et LinkedIn (réservés) ensuite. Un réseau n'apparaît qu'une fois.
 */
const ORDER: MyNetworkNetwork[] = ['mastodon', 'bluesky', 'twitter', 'youtube', 'linkedin'];

/** Le logo et la couleur de chaque réseau (aussi les cases du filtre par plateforme, `NetworkFilterSheet`). */
export const NETWORK_GLYPHS: Record<MyNetworkNetwork, { Glyph: Icon; bg: string }> = {
  mastodon: { Glyph: MastodonLogo, bg: 'bg-platform-mastodon' },
  bluesky: { Glyph: Butterfly, bg: 'bg-platform-bluesky' },
  twitter: { Glyph: XLogo, bg: 'bg-platform-x' },
  youtube: { Glyph: YoutubeLogo, bg: 'bg-platform-youtube' },
  linkedin: { Glyph: LinkedinLogo, bg: 'bg-platform-linkedin' },
};

export function orderNetworks(networks: readonly MyNetworkNetwork[]): MyNetworkNetwork[] {
  return ORDER.filter((network) => networks.includes(network));
}

export function NetworkBadges({ networks, className }: { networks: readonly MyNetworkNetwork[]; className?: string }) {
  const t = useTranslations('v3Relations');
  const ordered = orderNetworks(networks);
  if (ordered.length === 0) return null;
  const names = ordered.map((network) => t(`networks.${network}`)).join(', ');

  return (
    <span role="img" aria-label={t('row.networks', { networks: names })} className={clsx('flex shrink-0 items-center', className)}>
      {ordered.map((network, index) => {
        const { Glyph, bg } = NETWORK_GLYPHS[network];
        return (
          <span
            key={network}
            className={clsx('flex size-5 items-center justify-center rounded-pill border-2 border-surface-raised text-on-brand', bg, index > 0 && '-ml-[5px]')}
          >
            <Glyph aria-hidden="true" focusable="false" size={10} weight="bold" />
          </span>
        );
      })}
    </span>
  );
}
