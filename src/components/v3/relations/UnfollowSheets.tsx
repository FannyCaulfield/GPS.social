'use client';

import { Check, Pause } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SupportAction } from '@/components/v3/SupportAction';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useJobSheetAtLaunch } from '@/hooks/useJobSheetAtLaunch';
import { useUnfollowJob } from '@/hooks/useUnfollowJob';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import type { ProfileItem } from '@/lib/types/feedAuthor';
import type { FollowNetwork } from '@/lib/types/followJob';
import { isUnfollowJobActive, type UnfollowJobView } from '@/lib/types/unfollowJob';
import { profileUnfollowTarget, unfollowJobSummary, unfollowNetworksKey, type UnfollowTarget } from '@/lib/v3/unfollow';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami, type UnfollowSource } from '@/lib/v3/umami';
import { contactDisplayName } from './ContactRow';
import { Badge, Panel } from './FollowJobSheet';
import type { ProfileSheetAction } from './ProfileSheet';

/**
 * « Ne plus suivre » depuis la carte de profil (U3 ; migration 089, worker `unfollow_job`) :
 * le bouton de la carte, la confirmation, la sheet du retrait. Branché par les trois écrans qui
 * ouvrent la carte : Relations, Feeds, et `useAccountCard` (recherche, fiche de communauté, « @ »
 * de la carte).
 *
 * Non dessiné :
 * - le bouton : un SecondaryButton pleine largeur en bas de la carte, sous « Suivre » s'il y en a
 *   un (la personne peut être suivie sur un réseau et suivable sur l'autre) ;
 * - la confirmation : le modèle des sheets de confirmation des Réglages (déliaison, reconnexion
 *   automatique) — titre, corps, action principale « Ne plus suivre », « Annuler » ;
 * - la sheet du retrait : dérivée de FollowJobSheet (mêmes pastilles, même modèle d'erreur), ouverte dès la
 *   confirmation, sans attendre la réponse du serveur (28/12).
 */

type Confirm = UnfollowTarget & { name: string };

export type UnfollowConfirmContentProps = {
  name: string;
  networks: FollowNetwork[];
  onConfirm: () => void;
  onCancel: () => void;
};

export function UnfollowConfirmContent({ name, networks, onConfirm, onCancel }: UnfollowConfirmContentProps) {
  const t = useTranslations('v3Relations.unfollow.confirm');
  const key = unfollowNetworksKey(networks);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="font-display text-heading leading-[normal] break-words text-title">{t('title', { name })}</p>
        {key !== 'none' ? <p className="font-body text-body leading-copy font-bold text-strong">{t('networks', { name, networks: key })}</p> : null}
        <p className="font-body text-body leading-copy text-default">{t('body', { name })}</p>
        <p className="font-body text-body leading-copy text-default">{t('final', { name })}</p>
      </div>
      <div className="flex flex-col gap-3">
        <PrimaryButton fullWidth onClick={onConfirm}>
          {t('confirm')}
        </PrimaryButton>
        <SecondaryButton fullWidth onClick={onCancel}>
          {t('cancel')}
        </SecondaryButton>
      </div>
    </div>
  );
}

export type UnfollowJobSheetContentProps = {
  /** Le job suivi ; null avec `launchError` = le POST a échoué. */
  job: UnfollowJobView | null;
  launchError?: ErrorCode | null;
  /** Le nom de la personne retirée, tel que la carte l'affichait. */
  name: string;
  onClose: () => void;
  /** Refait la demande (partial, failed, échec au lancement). */
  onRetry: () => void;
  onReconnect: (network: FollowNetwork) => void;
  /** La demande est partie, sans réponse encore (premier envoi ou « Réessayer ») : `useUnfollowJob().starting`. */
  retrying?: boolean;
};

export function UnfollowJobSheetContent({ job, launchError = null, name, onClose, onRetry, onReconnect, retrying = false }: UnfollowJobSheetContentProps) {
  const t = useTranslations('v3Relations');
  const tJob = useTranslations('v3Relations.unfollow.job');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');
  const format = useFormatter();
  const errorTexts = { codeLabel: tError('codeLabel'), copyLabel: tError('copy'), copiedLabel: tError('copied'), backLabel: tJob('close') };

  // La demande part (`retrying`) : déjà « en cours ».
  const running = (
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
      <p>{tJob('running.body')}</p>
    </Panel>
  );
  if (retrying) return running;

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

  const summary = unfollowJobSummary(job);
  const closeButton = (primary: boolean) =>
    primary ? (
      <PrimaryButton fullWidth onClick={onClose}>
        {tJob('close')}
      </PrimaryButton>
    ) : (
      <SecondaryButton fullWidth onClick={onClose}>
        {tJob('close')}
      </SecondaryButton>
    );

  switch (job.state) {
    case 'running':
      return running;

    case 'done': {
      const key = unfollowNetworksKey(summary.removed);
      return (
        <Panel
          badge={
            <Badge tone="success">
              <Check focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('done.title')}
          actions={closeButton(true)}
        >
          <p className="font-bold">{key === 'none' ? tJob('done.noNetwork', { name }) : tJob('done.networks', { name, networks: key })}</p>
          <p className="text-subtle">{tJob('done.feed')}</p>
        </Panel>
      );
    }

    case 'partial':
      // Un réseau retiré, l'autre pas (échec passager). Deux réseaux au plus : un de chaque côté.
      return (
        <Panel
          badge={
            <Badge tone="soft">
              <Check focusable="false" size={24} weight="bold" />
            </Badge>
          }
          title={tJob('partial.title')}
          actions={
            <>
              <PrimaryButton fullWidth onClick={onRetry}>
                {tJob('partial.retry')}
              </PrimaryButton>
              {closeButton(false)}
            </>
          }
        >
          <p>
            {tJob('partial.body', {
              name,
              removed: summary.removed[0] ?? 'bluesky',
              failed: summary.failed.find((network) => !summary.removed.includes(network)) ?? summary.failed[0] ?? 'mastodon',
            })}
          </p>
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
          actions={closeButton(false)}
        >
          <p>
            {job.resumeAt
              ? tJob('paused.body', { time: format.dateTime(new Date(job.resumeAt), { hour: 'numeric', minute: '2-digit' }) })
              : tJob('paused.bodyNoTime')}
          </p>
        </Panel>
      );

    case 'failed':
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
          <p>{tJob('failed.body', { name })}</p>
        </BottomCardError>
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
          {tJob('needsReauth.body', { network, name })}
        </BottomCardError>
      );
    }
  }
}

/** La sheet du retrait : fermable à tout moment (le job continue sans elle), ouverte dès l'envoi. Accent d'erreur comme FollowJobSheet. */
export function UnfollowJobSheet({ open, onOpenChange, ...content }: UnfollowJobSheetContentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('v3Relations.unfollow.job');
  const { job, launchError, retrying: launching = false } = content;
  const sheet = useJobSheetAtLaunch({ open, onOpenChange, launching, active: job !== null && isUnfollowJobActive(job.state) });
  const isError = !launching && (job ? job.state === 'needs_reauth' || job.state === 'failed' : Boolean(launchError));
  return (
    <BottomSheet open={sheet.open} onOpenChange={sheet.onOpenChange} label={t('sheetLabel')} className={isError ? 'border-t border-l-4 border-error' : undefined}>
      <UnfollowJobSheetContent {...content} onClose={sheet.onClose(content.onClose)} />
    </BottomSheet>
  );
}

/**
 * Le retrait branché sur une carte de profil.
 * - `action(item, identityId, closeCard, offersFollow)` : le bouton « Ne plus suivre » de la carte
 *   (null : pas suivie d'après la carte, ou pas d'identité ; `offersFollow` : la carte propose déjà
 *   « Suivre », voir `profileUnfollowTarget`) ; « Retrait en cours… », inactif, pendant le job
 *   de cette identité. Le tap ferme la carte et ouvre la confirmation. Après un échec (réseau à
 *   reconnecter, échec passager), la carte relue la dit encore suivie là-bas : le bouton revient,
 *   un nouveau tap refait la demande.
 * - `onEnded` : un retrait vient de finir, ou la base n'avait rien à retirer — l'écran vide ses
 *   cartes en mémoire et relit ses listes (la marque a déjà changé Suivi, À suivre, les compteurs).
 * - `onReconnect` : « Reconnecter … » de la sheet (le détour par l'onboarding de l'écran).
 * - Umami (21/10 et 30/10) : `profile_unfollow_click` `{networks, source}` à la confirmation
 *   (pas à l'ouverture de la confirmation), `profile_unfollow_cancel` `{source}` sur « Annuler »,
 *   `profile_unfollow_retry` `{source}` à chaque « Réessayer » ; `relations_unfollow_job_end`
 *   `{state}` à la fin d'un retrait lancé d'ici.
 */
export function useProfileUnfollow({
  linked,
  source,
  onEnded,
  onReconnect,
  enabled = true,
}: {
  linked: Record<FollowNetwork, boolean>;
  source: UnfollowSource;
  onEnded?: (job: UnfollowJobView | null) => void;
  onReconnect: (network: FollowNetwork) => void;
  /** À false (`/discover`, sans session) : aucune lecture du retrait en cours. */
  enabled?: boolean;
}) {
  const tRelations = useTranslations('v3Relations');
  const tUnfollow = useTranslations('v3Relations.unfollow');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [jobSheetOpen, setJobSheetOpen] = useState(false);
  // La dernière demande faite d'ici : la sheet la nomme, « Réessayer » la refait.
  const [last, setLast] = useState<Confirm | null>(null);
  const unfollowJob = useUnfollowJob({
    enabled,
    onEnded: (job) => {
      // Un retrait lancé avant un rechargement finit sans sheet ni mesure : l'écran relit, c'est tout.
      if (last?.identityId === job.identityId) {
        trackUmami('relations_unfollow_job_end', { state: job.state });
        setJobSheetOpen(true);
      }
      onEnded?.(job);
    },
  });

  const start = async (target: Confirm, retry = false) => {
    if (retry) trackUmami('profile_unfollow_retry', { source });
    else trackUmami('profile_unfollow_click', { networks: unfollowNetworksKey(target.networks), source });
    setLast(target);
    const result = await unfollowJob.start(target.identityId);
    if (result === 'started' || result === 'error') setJobSheetOpen(true);
    // Rien à retirer : la carte était en retard sur la base, l'écran relit.
    if (result === 'nothing') onEnded?.(null);
  };

  const action = (item: ProfileItem, identityId: string | null, closeCard: () => void, offersFollow = false): ProfileSheetAction | null => {
    const target = profileUnfollowTarget(item, identityId, linked, { offersFollow });
    if (!target) return null;
    if (unfollowJob.pendingIdentityId === target.identityId) return { label: tUnfollow('pending'), onClick: () => undefined, disabled: true };
    return {
      label: tUnfollow('action'),
      onClick: () => {
        closeCard();
        setConfirm({ ...target, name: contactDisplayName(item, tRelations('row.unnamed')) });
      },
    };
  };

  return {
    action,
    sheets: {
      confirm,
      // « Annuler » ou fermeture de la confirmation ; « Ne plus suivre » passe par onConfirm.
      closeConfirm: () => {
        if (confirm) trackUmami('profile_unfollow_cancel', { source });
        setConfirm(null);
      },
      onConfirm: () => {
        const target = confirm;
        setConfirm(null);
        if (target) void start(target);
      },
      jobSheetOpen,
      setJobSheetOpen,
      unfollowJob,
      name: last?.name ?? '',
      retry: () => {
        if (last) void start(last, true);
      },
      onReconnect: (network: FollowNetwork) => {
        setJobSheetOpen(false);
        onReconnect(network);
      },
    },
  };
}

/** Les deux sheets de `useProfileUnfollow` : la confirmation, et la sheet du retrait. */
export function UnfollowSheets({ sheets }: { sheets: ReturnType<typeof useProfileUnfollow>['sheets'] }) {
  const tConfirm = useTranslations('v3Relations.unfollow.confirm');
  const { confirm, unfollowJob } = sheets;
  return (
    <>
      <BottomSheet
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) sheets.closeConfirm();
        }}
        label={confirm ? tConfirm('title', { name: confirm.name }) : ''}
      >
        {confirm ? <UnfollowConfirmContent name={confirm.name} networks={confirm.networks} onConfirm={sheets.onConfirm} onCancel={sheets.closeConfirm} /> : null}
      </BottomSheet>
      <UnfollowJobSheet
        open={sheets.jobSheetOpen}
        onOpenChange={(open) => {
          sheets.setJobSheetOpen(open);
          if (!open) unfollowJob.clearLaunchError();
        }}
        job={unfollowJob.launchError ? null : unfollowJob.job}
        launchError={unfollowJob.launchError}
        name={sheets.name}
        retrying={unfollowJob.starting}
        onClose={() => {
          sheets.setJobSheetOpen(false);
          unfollowJob.clearLaunchError();
        }}
        onRetry={sheets.retry}
        onReconnect={sheets.onReconnect}
      />
    </>
  );
}
