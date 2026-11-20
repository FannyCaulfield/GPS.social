'use client';

import { CaretRight } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { MyNetworkUnlinkedBlock } from '@/lib/types/myNetwork';
import { ContactRow } from './ContactRow';

/**
 * Bloc « Connectez-vous sur Mastodon pour ajouter 26 contacts » — Figma « Push-connect-network »
 * 51:12315 (light) / 51:9426 (dark), onglet À suivre seulement : cadre de 1px (violet en light,
 * blanc en dark), bandeau --color-interactive (Fragment Mono, nom du réseau en 20px, chevron),
 * 3 lignes d'aperçu à 100 / 60 / 20 % d'opacité, « et 23 autres contacts ».
 * Tout le bandeau est un bouton : il lance la connexion du réseau (`onConnect`).
 * Écarts : rayon 8 (--radius-tile) au lieu de 6 ; les aperçus sont des lignes `preview` (ToAdd
 * sans action) et non des lignes Added (l'étiquette « vous suit » n'a pas de sens ici).
 */
const PREVIEW_OPACITY = ['', 'opacity-60', 'opacity-20'] as const;

export function ConnectNetworkBlock({ block, onConnect, className }: { block: MyNetworkUnlinkedBlock; onConnect: () => void; className?: string }) {
  const t = useTranslations('v3Relations');
  const network = t(`networks.${block.network}`);
  const rest = block.count - block.preview.length;
  const big = (chunks: ReactNode) => <span className="text-number">{chunks}</span>;

  return (
    <section className={clsx('overflow-hidden rounded-tile border border-on-bg-accent', className)}>
      <button
        type="button"
        onClick={onConnect}
        className="flex w-full items-center gap-4 bg-interactive px-6 py-4 text-left text-on-brand transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-surface-raised motion-reduce:transition-none"
      >
        <span className="min-w-0 flex-1 font-display text-label leading-[normal]">
          {t.rich('connect.title', { network, count: block.count, big })}
        </span>
        <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
      </button>
      <ul aria-label={t('connect.previewLabel', { network })}>
        {block.preview.map((item, index) => (
          <li key={item.id}>
            <ContactRow mode="preview" item={item} className={PREVIEW_OPACITY[index] ?? 'opacity-20'} />
          </li>
        ))}
      </ul>
      {rest > 0 ? <p className="pb-4 text-center font-body text-label leading-[normal] text-on-bg">{t('connect.more', { count: rest })}</p> : null}
    </section>
  );
}
