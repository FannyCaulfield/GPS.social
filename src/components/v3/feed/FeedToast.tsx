'use client';

import { ArrowCircleUp } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { FeedFallbackNotice } from '@/lib/v3/feedScreen';

/**
 * Bandeaux du fil — Figma « ToastFeed » (75:7431), trois variantes : même boîte (rayon 12,
 * contour fin, liseré gauche épais), sur le fond de la page.
 * - `NewPosts` (75:7432, liseré --color-brand) : « 12 nouveaux posts — Actualisez pour les
 *   afficher. » Tout le bandeau est le bouton ; la liste ne bouge pas tant qu'on ne le touche pas.
 *   Il flotte par-dessus la liste, centré sous les pastilles, à la largeur de son texte comme sur
 *   la maquette (FeedScreen, 08/10) : il ne pousse plus rien en apparaissant. Il part après 5 s
 *   (28/12, `useNewPostsToast`). Apparition en
 *   fondu, coupée par `prefers-reduced-motion`.
 * - `NoNewPost` (75:7434, liseré --color-interactive) : « Mes abonnements » vide, le Global est
 *   servi à la place. La maquette n'écrit qu'un texte (`no_posts`) : les deux autres raisons en
 *   sont dérivées.
 * - `LastUpdate` (75:7436, liseré Category/3 = --color-hue-3, la teinte Category/3 de la palette) : fil pas à jour.
 */
/** La boîte des bandeaux, reprise par le bandeau de fin de récupération de l'app (AppSyncBanner). */
export const TOAST_BOX_SHAPE = 'flex items-center gap-3 rounded-field border border-l-4 px-4 py-3 text-left text-on-bg';
const BOX_SHAPE = TOAST_BOX_SHAPE;
const BOX = `${BOX_SHAPE} w-full`;
const BODY = 'font-body text-caption leading-copy';
const bold = (chunks: ReactNode) => <b className="font-bold">{chunks}</b>;

/**
 * `compact` — desktop, le panneau de l'accueil (05/11 : la carte posée au milieu du premier
 * post, « un peu moche ») : une pilule d'une ligne, « ↑ N nouveaux posts », juste sous les pastilles ;
 * elle flotte sans pousser la liste et ne couvre presque rien. Non dessinée.
 */
export function NewPostsToast({ count, onRefresh, className, compact = false }: { count: number; onRefresh: () => void; className?: string; compact?: boolean }) {
  const t = useTranslations('v3Feed.toast.newPosts');
  if (compact) {
    return (
      <button
        type="button"
        onClick={onRefresh}
        className={clsx(
          'inline-flex w-fit max-w-full items-center gap-1.5 rounded-pill border border-brand bg-page py-1.5 pr-3.5 pl-2.5 text-on-bg shadow-sheet',
          'transition-opacity duration-150 starting:opacity-0 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
          className,
        )}
      >
        <ArrowCircleUp aria-hidden="true" focusable="false" size={20} className="shrink-0 text-brand" />
        <span className="font-body text-label leading-[normal] font-semibold whitespace-nowrap">{t('title', { count })}</span>
        <span className="sr-only">{t('body')}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onRefresh}
      className={clsx(
        BOX_SHAPE,
        'w-fit max-w-full border-brand bg-page transition-opacity duration-150 starting:opacity-0 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        className,
      )}
    >
      {/* Icône de la maquette : Phosphor ArrowCircleUp, 32px. */}
      <ArrowCircleUp aria-hidden="true" focusable="false" size={32} className="shrink-0 text-brand" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-body text-body leading-[normal] font-semibold">{t('title', { count })}</span>
        <span className={clsx(BODY, 'text-on-bg-muted')}>{t('body')}</span>
      </span>
    </button>
  );
}

/** La boîte des deux bandeaux d'information (liseré violet : repli ; ambre : pas à jour). */
export function FeedNoticeBox({ tone, children, className }: { tone: 'fallback' | 'stale'; children: ReactNode; className?: string }) {
  return (
    <p role="status" className={clsx(BOX, BODY, tone === 'stale' ? 'border-hue-3' : 'border-interactive', className)}>
      <span>{children}</span>
    </p>
  );
}

export function FallbackToast({ reason, className }: { reason: FeedFallbackNotice; className?: string }) {
  const t = useTranslations('v3Feed.toast.fallback');
  return (
    <FeedNoticeBox tone="fallback" className={className}>
      {t.rich(reason, { b: bold })}
    </FeedNoticeBox>
  );
}

/** `since` : de quand date ce qui est affiché (ms) ; null → « n'est peut-être pas à jour ». */
export function StaleToast({ since, now, className }: { since: number | null; now: number; className?: string }) {
  const t = useTranslations('v3Feed.toast.stale');
  const format = useFormatter();
  return (
    <FeedNoticeBox tone="stale" className={className}>
      {since === null ? t.rich('unknown', { b: bold }) : t.rich('since', { b: bold, when: format.relativeTime(new Date(since), new Date(now)) })}
    </FeedNoticeBox>
  );
}
