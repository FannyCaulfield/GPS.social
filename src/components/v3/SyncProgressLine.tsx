'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SupportAction } from '@/components/v3/SupportAction';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import type { NetworkSyncProgress } from '@/hooks/useNetworkSyncProgress';
import { useSyncBar } from '@/hooks/useSyncBar';
import { errorMessagesNamespace } from '@/lib/client-errors';
import { offersSupport } from '@/lib/v3/supportMessage';
import { counterFetched, counterTotal } from '@/lib/v3/syncDisplayProgress';

/**
 * Une ligne de l'écran « Importation de vos contacts réseaux en cours… » : « Import des contacts
 * {réseau} : n/total », puis la barre. Figma « Attente-reseau » 1:6481 / 1:7284 (Frame 95 : texte
 * Fragment Mono 16, barre 4px). Une par réseau suivi, empilées — le cas à plusieurs réseaux n'est
 * pas dessiné.
 *
 * Barre : useSyncBar (au moins 30 s, avancement réel quand il est publié, reprise après
 * rechargement). Compteur calé sur la barre (counterFetched). `onFilled` : barre pleine, pour que
 * l'écran n'annonce la fin qu'une fois toutes les lignes pleines.
 * `tone` : `page` sur le fond de l'onboarding (page d'import), `surface` dans une sheet (la sheet
 * « récupération en cours » de l'app, 03/11).
 */
export function SyncProgressLine({
  network,
  progress,
  onFilled,
  tone = 'page',
}: {
  network: string;
  progress: NetworkSyncProgress;
  onFilled: (filled: boolean) => void;
  tone?: 'page' | 'surface';
}) {
  const t = useTranslations('landingUpload.syncWaiting');
  const tError = useTranslations('landingUpload.error');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const { percent, filled } = useSyncBar(progress);

  const settled = filled || progress.state === 'error';
  useEffect(() => onFilled(settled), [settled, onFilled]);

  let counter: string;
  switch (progress.state) {
    case 'loading':
    case 'starting':
      counter = t('counterStarting', { network });
      break;
    case 'running':
    case 'done': {
      const total = counterTotal(progress);
      if (total === null) {
        counter = filled ? t('counterDone', { network }) : t('counterRunning', { network });
      } else {
        counter = t('counter', { network, fetched: counterFetched(progress.fetched, total, percent, filled), total });
      }
      break;
    }
    case 'error':
      counter = t('counterFailed', { network });
      break;
  }

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className={clsx('font-display text-body leading-[normal]', tone === 'page' ? 'text-on-bg' : 'text-strong')}>
        {counter}
        {filled ? ' ✓' : null}
      </p>
      {progress.state === 'error' ? (
        <div className="flex flex-col items-start gap-3">
          <p className={clsx('font-body text-field leading-copy', tone === 'page' ? 'text-on-bg' : 'text-strong')}>
            {(errorMessagesNamespace(progress.code) === 'clientErrors' ? tClient : tApi)(`${progress.code}.body`)}
          </p>
          <ErrorReference code={progress.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
          {offersSupport(progress.code) ? (
            <SupportAction backdrop={tone} fullWidth={false} context={{ code: progress.code, network }} />
          ) : null}
        </div>
      ) : (
        <ProgressBar value={percent} label={t('progressLabel', { network })} />
      )}
    </div>
  );
}
