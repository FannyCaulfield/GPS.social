'use client';

import { FileArchive } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef } from 'react';
import { ActionCard } from '@/components/v3/ActionCard';
import { ArchiveConsentSheet } from '@/components/v3/ArchiveConsentSheet';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { SupportAction } from '@/components/v3/SupportAction';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useArchiveImportProgress } from '@/hooks/useArchiveImportProgress';
import { useArchiveUpload } from '@/hooks/useArchiveUpload';
import { useRouter } from '@/i18n/navigation';
import { errorMessagesNamespace, type ErrorCode } from '@/lib/client-errors';
import { ARCHIVE_ACCEPT, type ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';
import { archiveCanImport, archiveReturnPath, archiveStatus, type ArchiveFrom } from '@/lib/v3/archiveImport';
import { markSyncWatch } from '@/lib/v3/appSyncSheet';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Réglages › Importer une archive X ou LinkedIn — un membre déjà inscrit (04/11 : un écran
 * de l'app, pas celui de l'onboarding). Non dessiné : la logique de /onboarding/upload-archive
 * (`useArchiveUpload` : sélecteur → lecture locale → consentement → envoi) sous l'en-tête d'une
 * sous-page des Réglages, avec la NavTab, et l'aide pour obtenir l'archive.
 * - le réseau vient du fichier (prepareArchive) ; `network` ne règle que le titre et l'aide ;
 * - archive X déjà importée (la route refuse la deuxième) ou import en cours : on le dit, pas de
 *   sélecteur ; LinkedIn se réimporte ;
 * - erreur : BottomCardError à la place du sélecteur, avec son code ; « Réessayer » si l'envoi peut
 *   être rejoué ;
 * - envoyée : retour d'où l'on vient (Relations ou Réglages), et le bandeau du haut de l'app suit
 *   l'import (marqueur `SyncWatch`), puis dit la fin.
 * Umami : `app_archive_*` (04/11), les mêmes cas que l'onboarding.
 */
export function ArchiveImportScreen({ network, from }: { network: ArchiveNetwork | null; from: ArchiveFrom }) {
  const t = useTranslations('v3Settings.archivePage');
  const tUpload = useTranslations('archiveUpload');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tNetworks = useTranslations('landingUpload.networks');
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const { archives, loaded, refresh: refreshArchives } = useArchiveImportProgress();

  const { state, selectFile, accept, reset } = useArchiveUpload({
    onQueued: useCallback((sent: ArchiveNetwork, alreadyRunning: boolean) => {
      if (alreadyRunning) trackUmami('app_archive_import_error', { code: 'ERR_UPLOAD_JOB_IN_PROGRESS', network: sent });
      else trackUmami('app_archive_import_success', { network: sent });
    }, []),
    onError: useCallback((code: ErrorCode, sent?: ArchiveNetwork) => {
      trackUmami('app_archive_import_error', { code, network: sent });
    }, []),
  });

  useEffect(() => {
    if (state.phase !== 'queued') return;
    // L'import a son job dès la réponse de la route : le bandeau du haut le suit, il est de cette connexion.
    markSyncWatch({ provider: state.network, network: state.network, since: Date.now() - 60 * 1000 });
    // Le suivi des archives est partagé par tout le shell, parti de la lecture du layout : il relit
    // maintenant pour voir le nouveau job (avant le 16/12, chaque écran relisait à son montage).
    void refreshArchives();
    router.replace(archiveReturnPath(from));
  }, [state, from, router, refreshArchives]);

  const status = network ? archiveStatus(archives, network) : null;
  const blocked = network !== null && status !== null && loaded && !archiveCanImport(network, status);
  const title = network ? t(`heading.${network}`) : t('heading.any');
  const consentNetwork = 'network' in state ? (state.network ?? null) : null;

  const renderBody = () => {
    if (blocked) {
      return <p className="font-body text-body leading-copy text-on-bg">{status === 'running' ? t('running', { network: tNetworks(network) }) : t('alreadyImported')}</p>;
    }
    switch (state.phase) {
      case 'error': {
        const texts = errorMessagesNamespace(state.code) === 'clientErrors' ? tClient : tApi;
        return (
          <BottomCardError
            code={state.code}
            title={texts(`${state.code}.title`)}
            codeLabel={tUpload('error.codeLabel')}
            copyLabel={tUpload('error.copy')}
            copiedLabel={tUpload('error.copied')}
            actionLabel={state.canResend ? tUpload('error.retry') : tUpload('error.back')}
            recovery={state.canResend ? 'retry' : 'back'}
            onRetry={() => {
              trackUmami('app_archive_retry', state.network ? { network: state.network } : undefined);
              void accept();
            }}
            backLabel={tUpload('error.back')}
            onBack={() => {
              trackUmami('app_archive_error_back');
              reset();
            }}
            actions={offersSupport(state.code) ? <SupportAction context={{ code: state.code, network: state.network }} /> : undefined}
          >
            <p>{texts(`${state.code}.body`)}</p>
          </BottomCardError>
        );
      }
      case 'reading':
      case 'queued':
        return (
          <div aria-busy="true" className="flex items-center justify-center gap-3 py-10 text-on-bg">
            <Spinner />
            <p role="status" className="font-display text-body leading-flat">
              {state.phase === 'reading' ? tUpload('reading') : tUpload('redirecting')}
            </p>
          </div>
        );
      case 'sending':
        return (
          <div aria-busy="true" className="flex flex-col gap-4 py-10">
            <p id="archive-sending" role="status" className="font-display text-body leading-flat text-on-bg">
              {state.progress === undefined
                ? tUpload('sending', { network: tNetworks(state.network) })
                : tUpload('sendingProgress', { network: tNetworks(state.network), progress: state.progress })}
            </p>
            <ProgressBar value={state.progress} aria-labelledby="archive-sending" />
          </div>
        );
      case 'idle':
      case 'consent':
        return (
          <ActionCard
            icon={<FileArchive />}
            title={tUpload('pick.title')}
            description={network === 'twitter' ? t('pick.twitter') : network === 'linkedin' ? t('pick.linkedin') : tUpload('pick.description')}
            onClick={() => {
              trackUmami('app_archive_pick_click');
              fileInput.current?.click();
            }}
          />
        );
    }
  };

  return (
    <div className="flex flex-col pb-8">
      <SettingsSubHeader title={title} backHref={archiveReturnPath(from)} />
      <div className="flex flex-col gap-6 px-6">
        <p className="font-body text-body leading-copy text-on-bg">{network ? t(`intro.${network}`) : t('intro.any')}</p>
        {network ? <p className="font-body text-caption leading-copy text-on-bg-muted">{t(`how.${network}`)}</p> : null}
        <input
          ref={fileInput}
          type="file"
          accept={ARCHIVE_ACCEPT}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Vidé tout de suite : choisir à nouveau le même fichier doit redéclencher `change`.
            event.target.value = '';
            if (file) void selectFile(file);
          }}
        />
        {renderBody()}
      </div>

      <ArchiveConsentSheet
        network={consentNetwork}
        open={state.phase === 'consent'}
        onAccept={() => {
          trackUmami('app_archive_consent_accept', consentNetwork ? { network: consentNetwork } : undefined);
          void accept();
        }}
        onDecline={() => {
          trackUmami('app_archive_consent_decline', consentNetwork ? { network: consentNetwork } : undefined);
          reset();
        }}
      />
    </div>
  );
}
