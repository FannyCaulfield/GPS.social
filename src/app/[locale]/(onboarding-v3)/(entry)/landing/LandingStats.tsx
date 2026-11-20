'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { usePublicStats } from '@/hooks/usePublicStats';

/**
 * Bloc Stats (verre) — Figma 1:3571 (dark) / 1:7104 (light).
 * - chargement → squelette de même gabarit, pour que rien ne saute ;
 * - erreur → le bloc disparaît, sans carte d'erreur : l'écran reste utilisable ;
 * - deux lignes (16/11) : les communautés (`stats.communities.total`, le catalogue de la version
 *   en cours, le chiffre de `/discover` ; absent → la ligne seule est masquée) et **les relations**
 *   (`followers + following` des membres : des liens, pas des comptes — « comptes » avant le 16/11). Les
 *   comptes sur la carte : sur `/discover` seulement (« ça fait bizarre » sur la Landing).
 * Nombres formatés selon la locale.
 */
const GLASS_CLASSES =
  'flex flex-col items-center gap-2 rounded-card border border-glass bg-glass px-4 py-2 text-center font-body font-medium leading-[normal] text-on-bg backdrop-blur-glass';

function StatLine({ value, label }: { value: string; label: string }) {
  return (
    <p className="flex flex-col">
      <span className="text-stat">{value}</span>
      <span className="text-body">{label}</span>
    </p>
  );
}

function SkeletonLine() {
  return (
    <span className="flex flex-col items-center" aria-hidden="true">
      {/* Même hauteur de ligne que le texte : la barre occupe la place du chiffre, puis du libellé. */}
      <span className="flex items-center text-stat">
        <span className="h-[0.7em] w-24 animate-pulse rounded-pill bg-current opacity-20 motion-reduce:animate-none" />
        &#8203;
      </span>
      <span className="flex items-center text-body">
        <span className="h-[0.7em] w-36 animate-pulse rounded-pill bg-current opacity-20 motion-reduce:animate-none" />
        &#8203;
      </span>
    </span>
  );
}

export function LandingStats({ className }: { className?: string }) {
  const t = useTranslations('landing.stats');
  const format = useFormatter();
  const { stats, isLoading, isError } = usePublicStats();

  if (isLoading) {
    return (
      <div className={className}>
        <div className={GLASS_CLASSES} role="status" aria-label={t('loading')}>
          <SkeletonLine />
          <SkeletonLine />
        </div>
      </div>
    );
  }

  if (isError || !stats) return null;

  const communities = stats.communities?.total ?? null;
  const relations = stats.connections.followers + stats.connections.following;

  return (
    <div className={className}>
      <div className={GLASS_CLASSES}>
        {communities !== null ? (
          <StatLine value={format.number(communities)} label={t('communities', { count: communities })} />
        ) : null}
        <StatLine value={format.number(relations)} label={t('relations', { count: relations })} />
      </div>
    </div>
  );
}
