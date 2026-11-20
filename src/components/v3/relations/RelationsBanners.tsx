'use client';

import { CaretRight, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import type { FollowJobView, FollowNetwork } from '@/lib/types/followJob';
import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';
import { followJobPercent, followJobRemainingMinutes } from '@/lib/v3/followJobSheet';

/**
 * Bandeaux en tête de liste de Relations — NON DESSINÉS.
 *
 * ReauthBanner (cas 9, esquisse 141:2) : « Bluesky n'est plus connecté… » + « Reconnecter
 * Bluesky ». Dérivé du bandeau du bloc « Connectez-vous » (Push-connect-network) : même fond
 * --color-interactive, même Fragment Mono, même chevron ; tout le bandeau est le bouton. Les deux
 * cas (« connectez » / « reconnectez ») partagent ainsi un seul motif.
 *
 * FollowJobBanner (cas 4, option A) : « Suivi en cours · 12 / 40 » + barre, quand la sheet du job
 * est fermée. Dérivé de SubHeader-relations (fond --color-interactive à 20 %) et de ProgressBar ;
 * tout le bandeau rouvre la sheet (l'esquisse ne le disait pas : chevron ajouté pour le montrer).
 */
export function ReauthBanner({ network, onReconnect, className }: { network: FollowNetwork | 'youtube'; onReconnect: () => void; className?: string }) {
  const t = useTranslations('v3Relations');
  const name = t(`networks.${network}`);
  return (
    <button
      type="button"
      onClick={onReconnect}
      className={clsx(
        'flex w-full items-center gap-4 bg-interactive px-6 py-4 text-left text-on-brand transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-surface-raised motion-reduce:transition-none',
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-body text-caption leading-copy font-medium">{t('reauth.text', { network: name })}</span>
        <span className="font-display text-label leading-[normal] underline underline-offset-4">{t('reauth.action', { network: name })}</span>
      </span>
      <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
    </button>
  );
}

/**
 * ArchiveImportBanner (04/11) : en tête d'« À suivre », tant qu'une archive X ou LinkedIn
 * reste à importer (ni importée, ni en cours) — « Importez votre archive X… » + « Importer mon
 * archive X » ; les deux : « Importer une archive ». Même motif que ReauthBanner (fond
 * --color-interactive, Fragment Mono, chevron, tout le bandeau est le bouton), plus une croix qui le
 * masque sur l'appareil. Non dessiné.
 */
export function ArchiveImportBanner({
  networks,
  onImport,
  onClose,
  className,
}: {
  networks: readonly ArchiveNetwork[];
  onImport: () => void;
  onClose: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Relations.archiveBanner');
  const which = networks.length > 1 ? 'both' : networks[0];
  if (!which) return null;
  return (
    <div className={clsx('flex w-full items-stretch bg-interactive text-on-brand', className)}>
      <button
        type="button"
        onClick={onImport}
        className="flex min-w-0 flex-1 items-center gap-4 py-4 pr-2 pl-6 text-left transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-surface-raised motion-reduce:transition-none"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-body text-caption leading-copy font-medium">{t(`text.${which}`)}</span>
          <span className="font-display text-label leading-[normal] underline underline-offset-4">{t(`action.${which}`)}</span>
        </span>
        <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        className="flex w-12 shrink-0 items-center justify-center transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-surface-raised motion-reduce:transition-none"
      >
        <X aria-hidden="true" focusable="false" size={18} />
      </button>
    </div>
  );
}

export function FollowJobBanner({ job, onOpen, className }: { job: FollowJobView; onOpen: () => void; className?: string }) {
  const t = useTranslations('v3Relations.jobBanner');
  const format = useFormatter();
  const percent = followJobPercent(job);
  const remainingMinutes = followJobRemainingMinutes(job);
  const label =
    job.state === 'paused' && job.resumeAt
      ? t('paused', { time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }) })
      : // total à 0 : « tout suivre » pas encore préparé, ou rien à suivre (le worker publie quelques
        // secondes `running` 0 / 0 avant `done`) — « 0 / 0 » ne dit rien (01/10).
        job.resolving || job.total === 0
        ? t('resolving')
        : remainingMinutes !== null
          ? t('runningEta', { done: job.done, total: job.total, minutes: remainingMinutes })
          : t('running', { done: job.done, total: job.total });

  return (
    <button
      type="button"
      onClick={onOpen}
      className={clsx(
        'flex w-full items-center gap-4 bg-interactive/20 px-6 py-3 text-left text-on-bg transition-colors duration-150 hover:bg-interactive/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        className,
      )}
    >
      <span className="min-w-0 flex-1 font-display text-label leading-[normal]">{label}</span>
      {/* Largeur portée par un conteneur : ProgressBar pose w-full, une classe w-20 ajoutée ne
          l'emporterait pas (pas de tailwind-merge). */}
      <span className="w-20 shrink-0">
        <ProgressBar value={percent} label={label} />
      </span>
      <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
      <span className="sr-only">{t('open')}</span>
    </button>
  );
}
