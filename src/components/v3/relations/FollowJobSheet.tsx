'use client';

import { ArrowRight, Check, Info, Pause, Stop } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode } from 'react';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SupportAction } from '@/components/v3/SupportAction';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useJobSheetAtLaunch } from '@/hooks/useJobSheetAtLaunch';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import type { FollowJobView, FollowNetwork } from '@/lib/types/followJob';
import {
  BLUESKY_DAILY_FOLLOW_LIMIT,
  BLUESKY_HOURLY_FOLLOW_LIMIT,
  exceedsBlueskyDailyLimit,
  exceedsMastodonDailyLimit,
  failedOutsideOnly,
  followJobPercent,
  followJobRemainingMinutes,
  remainingHours,
  resumesToday,
  followJobSummary,
  MASTODON_DAILY_FOLLOW_LIMIT,
} from '@/lib/v3/followJobSheet';
import { isFollowJobActive } from '@/lib/v3/relations';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Sheet du job de follow — une BottomSheet (29/09), six états
 * + l'échec au lancement. Seul `done` est dessiné (« modale-success », dark 51:9979 / light
 * 51:12924 : pastille verte ✓, « C'est fait ! » en Fragment Mono, lignes en gras, « Continuez → »),
 * ici posé dans une sheet. Les autres sont DÉRIVÉS :
 * - du modèle succès (même pastille de 52px, même titre, même corps) : `running` (Spinner dans la
 *   pastille, barre, « Fermer » — le job continue), `partial` (✓ violet, « Réessayer » si des
 *   échecs passagers, « Continuer »), `paused` (pastille pause, barre arrêtée, heure de reprise) ;
 * - du modèle erreur (BottomCardError, le pendant en sheet d'ErrorModal) : `failed`
 *   (ERR_JOB_FAILED, « Réessayer » rejoue les mêmes identityIds, support), `needs_reauth`
 *   (ERR_AUTH_REAUTH_REQUIRED, action principale « Reconnecter Bluesky ») et l'échec au
 *   lancement (503 file fermée, 429, réseau…) : texte du code, « Réessayer » si famille `retry`.
 * Textes d'après les esquisses 141:2 (cas 4). `counts` compte des follows : « abonnements ».
 *
 * Dès le clic (28/12) : `retrying` (la demande est partie, pas encore de réponse, 1 à 2 s) ouvre la
 * sheet d'elle-même sur l'état « en cours », barre sans valeur ; l'écran n'a rien à ouvrir. Voir FollowJobSheet.
 */
export type FollowJobSheetContentProps = {
  /** Le job suivi ; null avec `launchError` = le POST a échoué. */
  job: FollowJobView | null;
  launchError?: ErrorCode | null;
  /** « Continuer » (done, partial) : vers l'onglet Suivi. */
  onContinue: () => void;
  onClose: () => void;
  /** Rejoue la même demande (partial, failed, échec au lancement). */
  onRetry: () => void;
  onReconnect: (network: FollowNetwork) => void;
  /** La demande est partie, sans réponse encore (premier envoi ou « Réessayer ») : `useFollowJob().starting`. */
  retrying?: boolean;
  /** Instance Mastodon de la personne : « N comptes sont injoignables depuis … » (partial). */
  mastodonInstance?: string | null;
};

export function Badge({ tone, children }: { tone: 'success' | 'soft'; children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className={clsx(
        'flex size-13 shrink-0 items-center justify-center rounded-pill',
        tone === 'success' ? 'bg-success text-on-brand' : 'bg-interactive-soft text-interactive',
      )}
    >
      {children}
    </div>
  );
}

export function Panel({ badge, title, children, actions }: { badge: ReactNode; title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-4 text-center">
        {badge}
        <h2 className="font-display text-heading leading-flat text-title">{title}</h2>
        <div className="flex w-full flex-col items-center gap-3 font-body text-body leading-copy text-strong">{children}</div>
      </div>
      <div className="flex flex-col items-center gap-4">{actions}</div>
    </div>
  );
}

export function FollowJobSheetContent({
  job,
  launchError = null,
  onContinue,
  onClose,
  onRetry,
  onReconnect,
  retrying = false,
  mastodonInstance = null,
}: FollowJobSheetContentProps) {
  const t = useTranslations('v3Relations');
  const tJob = useTranslations('v3Relations.job');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');
  const format = useFormatter();
  const errorTexts = { codeLabel: tError('codeLabel'), copyLabel: tError('copy'), copiedLabel: tError('copied'), backLabel: tJob('close') };

  // La demande part : la même forme que « en cours », le compte vient avec la réponse.
  if (retrying) {
    return (
      <Panel
        badge={
          <Badge tone="soft">
            <Spinner />
          </Badge>
        }
        title={tJob('running.title')}
        actions={
          <SecondaryButton fullWidth onClick={onClose}>
            {tJob('close')}
          </SecondaryButton>
        }
      >
        <p>{tJob('running.launching')}</p>
        <ProgressBar label={tJob('running.progress')} />
      </Panel>
    );
  }

  if (!job) {
    if (!launchError) return null;
    const messages = errorMessagesNamespace(launchError) === 'clientErrors' ? tClient : tApi;
    const retry = getErrorRecovery(launchError) === 'retry';
    return (
      <BottomCardError
        code={launchError}
        title={tJob('launchError')}
        actionLabel={retry ? tJob('retry') : tJob('back')}
        onRetry={onRetry}
        onBack={onClose}
        actions={offersSupport(launchError) ? <SupportAction context={{ code: launchError }} /> : undefined}
        {...errorTexts}
      >
        {messages(`${launchError}.body`)}
      </BottomCardError>
    );
  }

  const summary = followJobSummary(job);
  const percent = followJobPercent(job);
  const remainingMinutes = followJobRemainingMinutes(job);
  const continueButton = (primary: boolean) =>
    primary ? (
      <PrimaryButton fullWidth onClick={onContinue}>
        <span className="inline-flex items-center gap-3">
          {tJob('continue')}
          <ArrowRight aria-hidden="true" focusable="false" size={20} />
        </span>
      </PrimaryButton>
    ) : (
      <SecondaryButton fullWidth onClick={onContinue}>
        {tJob('continue')}
      </SecondaryButton>
    );
  const closeButton = (
    <SecondaryButton fullWidth onClick={onClose}>
      {tJob('close')}
    </SecondaryButton>
  );
  // Ce qui n'a pas pu être suivi pour une raison qui ne dépend pas de GPS.social (partial, failed).
  const outsideLines = (
    <>
      {summary.unavailable > 0 ? <p className="text-subtle">{tJob('partial.unavailable', { count: summary.unavailable })}</p> : null}
      {summary.unreachable > 0 ? (
        <p className="text-subtle">
          {tJob('partial.unreachable', { count: summary.unreachable, instance: mastodonInstance || t('row.yourInstance') })}
        </p>
      ) : null}
      {summary.instanceDown > 0 ? <p className="text-subtle">{tJob('partial.instanceDown', { count: summary.instanceDown })}</p> : null}
    </>
  );

  switch (job.state) {
    case 'running':
      return (
        <Panel
          badge={
            <Badge tone="soft">
              <Spinner />
            </Badge>
          }
          title={tJob('running.title')}
          actions={closeButton}
        >
          <p>{job.resolving || job.total === 0 ? tJob('running.resolving') : tJob('running.body', { done: job.done, total: job.total })}</p>
          <ProgressBar value={percent} label={tJob('running.progress')} />
          {remainingMinutes !== null ? (
            <p className="text-subtle">
              {remainingHours(remainingMinutes) !== null
                ? tJob('running.etaHours', { hours: remainingHours(remainingMinutes)! })
                : tJob('running.eta', { minutes: remainingMinutes })}
            </p>
          ) : null}
          {exceedsBlueskyDailyLimit(job) ? <p className="text-subtle">{tJob('running.dailyLimitBluesky', { limit: BLUESKY_DAILY_FOLLOW_LIMIT })}</p> : null}
          {exceedsMastodonDailyLimit(job) ? <p className="text-subtle">{tJob('running.dailyLimit', { limit: MASTODON_DAILY_FOLLOW_LIMIT })}</p> : null}
        </Panel>
      );

    case 'done':
      // Rien n'a été suivi (job sans cible, ou tout était déjà suivi) : ni « C'est fait ! », ni
      // « Retrouvez-les dans l'onglet Suivi » — il n'y a personne à retrouver (01/10).
      if (summary.followed === 0) {
        return (
          <Panel
            badge={
              <Badge tone="soft">
                <Check focusable="false" size={24} weight="bold" />
              </Badge>
            }
            title={tJob('done.nothingTitle')}
            actions={closeButton}
          >
            <p>{tJob('done.nothingBody')}</p>
          </Panel>
        );
      }
      return (
        <Panel
          badge={
            <Badge tone="success">
              <Check focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('done.title')}
          actions={continueButton(true)}
        >
          <p>
            <b className="font-bold">{tJob('done.count', { count: summary.followed })}</b>
            {summary.followedByNetwork.map(({ network, count }) => (
              <b key={network} className="block font-bold">
                {tJob('done.byNetwork', { count, network: t(`networks.${network}`) })}
              </b>
            ))}
            <span className="block">{tJob('done.hint')}</span>
          </p>
        </Panel>
      );

    case 'partial':
      return (
        <Panel
          badge={
            <Badge tone="soft">
              <Check focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('partial.title')}
          actions={
            summary.failedRetry > 0 ? (
              <>
                <PrimaryButton fullWidth onClick={onRetry}>
                  {tJob('partial.retry')}
                </PrimaryButton>
                {continueButton(false)}
              </>
            ) : (
              continueButton(true)
            )
          }
        >
          <p>{tJob('partial.body', { followed: summary.followed, failed: summary.failedRetry + summary.unavailable + summary.unreachable + summary.instanceDown })}</p>
          {outsideLines}
        </Panel>
      );

    case 'paused':
      return (
        <Panel
          badge={
            <Badge tone="soft">
              <Pause focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('paused.title')}
          actions={closeButton}
        >
          <p>
            {job.resumeAt
              ? resumesToday(new Date(job.resumeAt))
                ? tJob('paused.body', { time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }) })
                : tJob('paused.bodyLater', {
                    day: format.dateTime(new Date(job.resumeAt), { weekday: 'long' }),
                    time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }),
                  })
              : tJob('paused.bodyNoTime')}
          </p>
          <ProgressBar value={percent ?? 0} label={tJob('running.progress')} />
          <PauseWhy />
        </Panel>
      );

    case 'failed':
      if (failedOutsideOnly(summary)) {
        // Rien n'a pu être suivi, pas à cause de nous : une explication, ni code, ni « Réessayer », ni support.
        return (
          <Panel
            badge={
              <Badge tone="soft">
                <Info focusable="false" size={24} weight="bold" />
              </Badge>
            }
            title={tJob('failed.outsideTitle')}
            actions={
              <PrimaryButton fullWidth onClick={onClose}>
                {tJob('close')}
              </PrimaryButton>
            }
          >
            <p>{tJob('failed.outsideBody')}</p>
            {outsideLines}
          </Panel>
        );
      }
      return (
        <BottomCardError
          code="ERR_JOB_FAILED"
          recovery="retry"
          title={tJob('failed.title')}
          actionLabel={tJob('retry')}
          onRetry={onRetry}
          onBack={onClose}
          actions={<SupportAction context={{ code: 'ERR_JOB_FAILED' }} />}
          {...errorTexts}
        >
          <p>{tJob('failed.body')}</p>
          {summary.unavailable + summary.unreachable + summary.instanceDown > 0 ? <div className="mt-3 flex flex-col gap-2">{outsideLines}</div> : null}
        </BottomCardError>
      );

    case 'cancelled':
      // Reconnexion automatique désactivée (054, 30/09) : dérivé de `paused` (pastille douce, texte,
      // « Fermer »). Le lot déjà pris par le worker peut encore partir : le texte le dit.
      return (
        <Panel
          badge={
            <Badge tone="soft">
              <Stop focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('cancelled.title')}
          actions={closeButton}
        >
          <p>{tJob('cancelled.body', { followed: summary.followed })}</p>
        </Panel>
      );

    case 'needs_reauth': {
      const provider = job.reauthProvider ?? 'bluesky';
      const network = t(`networks.${provider}`);
      return (
        <BottomCardError
          code="ERR_AUTH_REAUTH_REQUIRED"
          recovery="retry"
          title={tJob('needsReauth.title', { network })}
          actionLabel={tJob('needsReauth.action', { network })}
          onRetry={() => onReconnect(provider)}
          onBack={onClose}
          {...errorTexts}
        >
          {tJob('needsReauth.body', { network, pending: summary.pending })}
        </BottomCardError>
      );
    }
  }
}

/**
 * « Pourquoi cette pause ? » (Fanny, 18/12) : sous la barre de la sheet en pause, un lien qui déplie l'explication
 * juste dessous (mobile et desktop, pas d'infobulle : rien au survol sur un téléphone). Le worker ne dit pas pourquoi
 * il s'est arrêté (plafond Bluesky ou attente demandée par Mastodon) : le texte couvre les deux. Umami
 * `follow_pause_why_open`, une fois par sheet ouverte ; rien au repli. Non dessiné (#48 de A_VOIR_DESIGNER_relations).
 */
function PauseWhy() {
  const t = useTranslations('v3Relations.job.paused');
  const [open, setOpen] = useState(false);
  const counted = useRef(false);
  const panelId = useId();
  return (
    <div className="flex w-full flex-col items-center gap-2">
      <TextLink
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (!open && !counted.current) {
            counted.current = true;
            trackUmami('follow_pause_why_open');
          }
          setOpen(!open);
        }}
      >
        {t('why')}
      </TextLink>
      <div id={panelId} hidden={!open} className="flex flex-col gap-2">
        <p>{t('whyNetworks')}</p>
        <p>{t('whyBluesky', { hour: BLUESKY_HOURLY_FOLLOW_LIMIT, day: BLUESKY_DAILY_FOLLOW_LIMIT })}</p>
        <p>{t('whyNothing')}</p>
      </div>
    </div>
  );
}

/**
 * La sheet elle-même : fermable à tout moment (le job continue sans elle).
 * Elle s'ouvre dès que la demande part (`retrying`) : `useJobSheetAtLaunch`.
 */
export function FollowJobSheet({ open, onOpenChange, ...content }: FollowJobSheetContentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('v3Relations.job');
  // Accent de l'« Error modal » de la maquette (51:12838 / 51:9901 : bordure --color-error, 4px à
  // gauche), repris sur la sheet pour les états d'erreur (01/10) : échec au lancement, échec du
  // job avec un code, reconnexion requise. Pas pour « ce n'est pas une erreur de GPS.social ».
  const { job, launchError, retrying: launching = false } = content;
  const active = job !== null && isFollowJobActive(job.state);
  const sheet = useJobSheetAtLaunch({ open, onOpenChange, launching, active });
  const jobError = job
    ? job.state === 'needs_reauth' || (job.state === 'failed' && !failedOutsideOnly(followJobSummary(job)))
    : Boolean(launchError);
  const isError = jobError && !launching;
  return (
    <BottomSheet
      open={sheet.open}
      onOpenChange={sheet.onOpenChange}
      label={t('sheetLabel')}
      className={isError ? 'border-t border-l-4 border-error' : undefined}
    >
      <FollowJobSheetContent {...content} onClose={sheet.onClose(content.onClose)} />
    </BottomSheet>
  );
}
