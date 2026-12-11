'use client';

import { ArrowRight, CaretLeft } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { FeedPostSkeleton } from '@/components/v3/feed/FeedPostCard';
import { ProfilePostCard } from '@/components/v3/relations/ProfilePostCard';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import { apiRequest } from '@/lib/v3/apiRequest';
import { appBackStaysInApp, currentAppLocation } from '@/lib/v3/appBack';
import { safeHttpUrl } from '@/lib/v3/feedScreen';
import type { PostViewResponse } from '@/lib/v3/postView';
import { V3_APP_FEED_PATH } from '@/lib/v3/routes';

/**
 * La fiche d'un post, `/app/post/<id>` (27/11, demandée par Fanny ; NON DESSINÉE) : un en-tête « ← »
 * et « Post », puis la carte du feed avec ses gestes (♡ ↻ signet « Signaler ») et ses réponses
 * dépliées d'emblée (y répondre, supprimer les siennes) — `ProfilePostCard`. Le post est relu au
 * réseau à chaque ouverture ; supprimé, ou que le feed ne montre pas : une phrase et « Voir sur … ».
 * « ← » revient d'où l'on vient (l'historique, les signets…), sinon au feed. Umami : le pageview ; les
 * gestes, ceux du feed.
 */
type Load = { kind: 'loading' } | { kind: 'ready'; data: PostViewResponse } | { kind: 'error'; code: ErrorCode };

export function PostScreen({ id }: { id: string }) {
  const t = useTranslations('v3Feed');
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [now] = useState(() => Date.now());

  const read = useCallback(async () => {
    setLoad({ kind: 'loading' });
    const result = await apiRequest<PostViewResponse>(`/api/contents/post-view?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
    setLoad(result.ok ? { kind: 'ready', data: result.data } : { kind: 'error', code: result.code });
  }, [id]);

  useEffect(() => {
    void read();
  }, [read]);

  // Venu d'une page de l'app : on y revient ; entré dans l'app par cette page (lien collé…) : le feed (04/12).
  const back = () => {
    if (appBackStaysInApp(currentAppLocation())) router.back();
    else router.push(V3_APP_FEED_PATH);
  };

  const networkName = load.kind === 'ready' ? t(`networks.${load.data.network}`) : '';
  const elsewhere = load.kind === 'ready' ? safeHttpUrl(load.data.url) : null;

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center gap-4 p-6">
        <button
          type="button"
          onClick={back}
          aria-label={t('postPage.back')}
          className="flex size-6 shrink-0 items-center justify-center rounded-tile text-on-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          <CaretLeft aria-hidden="true" focusable="false" size={24} />
        </button>
        <h1 className="font-body text-label leading-[normal] font-bold uppercase text-on-bg">{t('postPage.title')}</h1>
      </header>
      <div className="flex flex-col gap-4 px-6 pb-8" aria-busy={load.kind === 'loading' || undefined}>
        {load.kind === 'loading' ? (
          <>
            <FeedPostSkeleton />
            <span role="status" className="sr-only">
              {t('postPage.loading')}
            </span>
          </>
        ) : load.kind === 'error' ? (
          <div className="flex flex-col gap-3 rounded-card border border-l-4 border-error bg-surface-raised p-4">
            <SettingsErrorMessage code={load.code} />
            {load.code !== 'ERR_SRV_INTERNAL' && load.code !== 'ERR_SRV_VALIDATION' && load.code !== 'ERR_FEED_POST_NOT_FOUND' ? (
              <SecondaryButton fullWidth onClick={() => void read()}>
                {t('postPage.retry')}
              </SecondaryButton>
            ) : null}
          </div>
        ) : load.data.post ? (
          <ProfilePostCard post={load.data.post} now={now} initialRepliesOpen openOnNetwork />
        ) : (
          <div role="status" className="flex flex-col gap-2 rounded-card bg-surface-raised p-4">
            <p className="font-body text-body leading-[normal] font-bold text-title">
              {load.data.unavailable === 'removed' ? t('postPage.removedTitle') : t('postPage.restrictedTitle')}
            </p>
            <p className="font-body text-caption leading-copy text-subtle">
              {load.data.unavailable === 'removed' ? t('postPage.removedBody', { network: networkName }) : t('postPage.restrictedBody', { network: networkName })}
            </p>
            {elsewhere ? (
              <a
                href={elsewhere}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 self-start font-body text-caption leading-flat font-semibold text-interactive underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
              >
                {t('postPage.seeOn', { network: networkName })}
                <ArrowRight aria-hidden="true" size={14} />
              </a>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
