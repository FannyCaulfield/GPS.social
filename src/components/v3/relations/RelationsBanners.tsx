'use client';

import { CaretRight, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { FollowJobView, FollowNetwork } from '@/lib/types/followJob';
import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';
import { followJobPercent, followJobRemainingMinutes, remainingHours, resumesToday } from '@/lib/v3/followJobSheet';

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

/**
 * AutoFollowNote (17/12, Fanny, après les avis des beta testeurs) : en tête d'« À suivre », en reconnexion
 * automatique seulement — GPS.social suit ces personnes pour vous ; « en train de » pendant un suivi (le
 * bandeau du suivi, juste dessous, en montre l'avancement : rien de dupliqué). Une ligne d'information, pas
 * un bouton : le fond pâle de FollowJobBanner (--color-interactive à 10 %), le texte des bandeaux. Non dessinée.
 */
export function AutoFollowNote({ running, className }: { running: boolean; className?: string }) {
  const t = useTranslations('v3Relations.autoFollowNote');
  return <p className={clsx('w-full bg-interactive/10 px-6 py-3 font-body text-caption leading-copy font-medium text-on-bg', className)}>{t(running ? 'running' : 'idle')}</p>;
}

/**
 * AutoFollowConfirm (Fanny, 18/12) : la question « on continue ? », une seule fois, à la place d'AutoFollowNote,
 * pour un membre qui a allumé la reconnexion automatique avant la livraison (ou ne l'a jamais touchée) — tant
 * qu'il n'a pas répondu, rien ne part sans clic. Le fond pâle d'AutoFollowNote, son texte, puis deux boutons
 * pilule côte à côte (SecondaryButton posé sur la page, PrimaryButton) ; en attente de la route, le bouton
 * touché tourne, l'autre est désactivé. Non dessinée (#47 de A_VOIR_DESIGNER_relations).
 */
export function AutoFollowConfirm({
  busy,
  onYes,
  onNo,
  className,
}: {
  /** La réponse en cours d'envoi, ou null. */
  busy: 'yes' | 'no' | null;
  onYes: () => void;
  onNo: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Relations.autoFollowConfirm');
  return (
    <section aria-labelledby="v3-auto-follow-confirm" className={clsx('flex w-full flex-col gap-3 bg-interactive/10 px-6 py-4', className)}>
      <p id="v3-auto-follow-confirm" className="font-body text-caption leading-copy font-medium text-on-bg">
        {t('text')}
      </p>
      <div className="flex flex-wrap gap-3">
        <SecondaryButton backdrop="page" className="flex-1 px-4! whitespace-nowrap text-label!" disabled={busy === 'yes'} loading={busy === 'no'} loadingLabel={t('saving')} onClick={onNo}>
          {t('no')}
        </SecondaryButton>
        <PrimaryButton className="flex-1 px-4! py-3! whitespace-nowrap text-label!" disabled={busy === 'no'} loading={busy === 'yes'} loadingLabel={t('saving')} onClick={onYes}>
          {t('yes')}
        </PrimaryButton>
      </div>
    </section>
  );
}

export function FollowJobBanner({ job, onOpen, className }: { job: FollowJobView; onOpen: () => void; className?: string }) {
  const t = useTranslations('v3Relations.jobBanner');
  const format = useFormatter();
  const percent = followJobPercent(job);
  const remainingMinutes = followJobRemainingMinutes(job);
  const label =
    job.state === 'paused' && job.resumeAt
      ? resumesToday(new Date(job.resumeAt))
        ? t('paused', { time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }) })
        : t('pausedLater', {
            day: format.dateTime(new Date(job.resumeAt), { weekday: 'long' }),
            time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }),
          })
      : // total à 0 : « tout suivre » pas encore préparé, ou rien à suivre (le worker publie quelques
        // secondes `running` 0 / 0 avant `done`) — « 0 / 0 » ne dit rien (01/10).
        job.resolving || job.total === 0
        ? t('resolving')
        : remainingMinutes !== null
          ? remainingHours(remainingMinutes) !== null
            ? t('runningEtaHours', { done: job.done, total: job.total, hours: remainingHours(remainingMinutes)! })
            : t('runningEta', { done: job.done, total: job.total, minutes: remainingMinutes })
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
