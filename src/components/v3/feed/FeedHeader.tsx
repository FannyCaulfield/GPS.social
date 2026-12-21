'use client';

import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { TimelineMarker } from '@/lib/v3/feedScreen';

/**
 * Bande « 1 234 nouveaux posts en 48h » — Figma « SubHeader-relations », variante `Feed`
 * (75:7343) : même bande que Relations (--color-interactive à 20 %), une seule ligne de 40px,
 * chiffre en Fragment Mono. « en 24H » de la maquette est une coquille : 48 h (06/10).
 * `windowPosts` inconnu (null) : rien, sans message.
 */
export function FeedSubHeader({
  windowPosts,
  verified = false,
  networks = null,
  className,
}: {
  windowPosts: number | null;
  verified?: boolean;
  /** Les plateformes cochées (17/12) : le compte de ces seules plateformes, et le texte les nomme. */
  networks?: readonly string[] | null;
  className?: string;
}) {
  const t = useTranslations('v3Feed.header');
  const tn = useTranslations('v3NetworkFilter.networks');
  const format = useFormatter();
  if (windowPosts === null) return null;
  const names = networks ? format.list(networks.map((network) => tn(network)), { type: 'conjunction' }) : '';
  const key = networks ? (verified ? 'windowPostsVerifiedNetworks' : 'windowPostsNetworks') : verified ? 'windowPostsVerified' : 'windowPosts';

  return (
    <section aria-label={t('label')} className={clsx('flex min-h-10 items-center bg-interactive/20 px-8 py-2', className)}>
      <p className="font-body text-label leading-[normal] text-on-bg-muted">
        {/* L'interrupteur « Vérifiés » allumé (08/12) : le compte des seuls auteurs vérifiés, et le texte le dit. */}
        {t.rich(key, {
          count: windowPosts,
          networks: names,
          n: () => <span className="font-display text-number leading-flat text-interactive [[data-theme=dark]_&]:text-on-bg">{format.number(windowPosts)}</span>,
          b: (chunks: ReactNode) => <b className="font-bold">{chunks}</b>,
        })}
      </p>
    </section>
  );
}

/**
 * Capsule de temps — Figma « BtnTimeActive » (75:7443, aujourd'hui 93:8077). « Mes feeds » n'est
 * plus affiché (16/10 : l'en-tête du Feed s'en va, pour gagner de la hauteur ; le titre reste
 * pour le lecteur d'écran, dans FeedScreen) : la capsule flotte par-dessus le haut de la liste,
 * sous les pastilles, et ne se montre que pendant le défilement et 3 s après (`useTimelineCapsule`). La maquette ne la dessine qu'à côté du titre.
 *
 * Fond --color-switch-off (le lavande #dcd4ff de la maquette en light ; violet translucide en dark)
 * posé sur le fond de page : opaque, lisible par-dessus un post. Fondu coupé par
 * `prefers-reduced-motion`. Hors de l'arbre d'accessibilité : elle changerait trop souvent pour
 * une région `aria-live`, et chaque post dit déjà son âge. Pas un bouton (06/10).
 */
export function FeedTimeCapsule({ marker, visible, className }: { marker: TimelineMarker; visible: boolean; className?: string }) {
  const t = useTranslations('v3Feed');
  const when = marker.kind === 'now' || marker.kind === 'yesterday' ? t(`timeline.${marker.kind}`) : t(`timeline.${marker.kind}`, { count: marker.count });

  return (
    <span
      aria-hidden="true"
      className={clsx(
        'shrink-0 rounded-pill bg-page transition-opacity duration-300 motion-reduce:transition-none',
        visible ? 'opacity-100' : 'opacity-0',
        className,
      )}
    >
      <span className="block rounded-pill border border-brand bg-switch-off px-4 py-2 font-display text-micro leading-flat whitespace-nowrap text-on-bg">{when}</span>
    </span>
  );
}
