'use client';

import { FileArchive } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef } from 'react';
import { ActionCard } from '@/components/v3/ActionCard';
import { ArchiveConsentSheet } from '@/components/v3/ArchiveConsentSheet';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { SupportAction } from '@/components/v3/SupportAction';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { Spinner } from '@/components/v3/ui/Spinner';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useArchiveUpload } from '@/hooks/useArchiveUpload';
import { Link, useRouter } from '@/i18n/navigation';
import { errorMessagesNamespace, type ErrorCode } from '@/lib/client-errors';
import { ONBOARDING_CALLBACK_PATH, ONBOARDING_NETWORK_PARAM } from '@/lib/onboarding/callback';
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks';
import { ARCHIVE_ACCEPT, type ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';
import { OnboardingShell, fluid } from '../../OnboardingShell';

const HEADER_OFFSET = fluid(8, 52);

function isNetworkId(value: string | undefined): value is OnboardingNetworkId {
  return ONBOARDING_NETWORKS.some((network) => network.id === value);
}

/** Textes d'un code d'erreur, API ou front. */
function useErrorTexts(code: ErrorCode | null) {
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  if (!code) return null;
  const t = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;
  return { title: t(`${code}.title`), body: t(`${code}.body`) };
}

/**
 * Dépôt d'archive : sélecteur de fichier → lecture locale → consentement → envoi → attente.
 * La logique est dans `useArchiveUpload` ; ici, l'affichage de chaque phase.
 * - erreur (API `ERR_UPLOAD_*` ou front `ERR_CLIENT_*`) : BottomCardError dans la sheet, on reste
 *   sur l'écran, le sélecteur revient au retour ; une erreur `retry` pendant l'envoi (hors ligne,
 *   panne) renvoie la même archive sans la relire ;
 * - succès, ou import déjà en cours : retour sur /onboarding/upload, où l'import a sa barre. Le jobId
 *   n'est pas conservé.
 * `from` : le réseau de l'écran « compte connecté » d'où l'on vient (`?network=`), pour le retour.
 * Umami : import réussi ou en échec ; depuis le 02/11, le choix du fichier, le
 * consentement (accepté, refusé), « Réessayer » et « Retour » d'une erreur, « Retour » de l'écran.
 */
export function ArchiveUploadScreen({ from }: { from?: string }) {
  const t = useTranslations('archiveUpload');
  const tNetworks = useTranslations('landingUpload.networks');
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);

  const { state, selectFile, accept, reset } = useArchiveUpload({
    onQueued: useCallback((network: ArchiveNetwork, alreadyRunning: boolean) => {
      if (alreadyRunning) trackUmami('onboarding_archive_import_error', { code: 'ERR_UPLOAD_JOB_IN_PROGRESS', network });
      else trackUmami('onboarding_archive_import_success', { network });
    }, []),
    onError: useCallback((code: ErrorCode, network?: ArchiveNetwork) => {
      trackUmami('onboarding_archive_import_error', { code, network });
    }, []),
  });

  useEffect(() => {
    // Retour sur la page d'import (/onboarding/upload), où l'archive a désormais sa barre à côté des
    // syncs (décidé le 21/09) ; plus sur /waiting. Réseau de retour : celui d'où l'on vient, sinon
    // celui de l'archive reconnue.
    if (state.phase === 'queued') {
      router.replace(`${ONBOARDING_CALLBACK_PATH}?${ONBOARDING_NETWORK_PARAM}=${isNetworkId(from) ? from : state.network}`);
    }
  }, [state, from, router]);

  const errorCode = state.phase === 'error' ? state.code : null;
  const errorTexts = useErrorTexts(errorCode);

  // Retour vers l'écran « compte connecté » d'où l'on vient, sinon vers le choix du réseau.
  const backHref = isNetworkId(from) ? `${ONBOARDING_CALLBACK_PATH}?${ONBOARDING_NETWORK_PARAM}=${from}` : V3_NETWORK_PATH;
  // Gardé après la fermeture : la sheet se ferme en animation, son texte ne doit pas changer entre-temps.
  const consentNetwork = 'network' in state ? (state.network ?? null) : null;

  const renderSheet = () => {
    switch (state.phase) {
      case 'error':
        return (
          <BottomCardError
            code={state.code}
            title={errorTexts!.title}
            codeLabel={t('error.codeLabel')}
            copyLabel={t('error.copy')}
            copiedLabel={t('error.copied')}
            actionLabel={state.canResend ? t('error.retry') : t('error.back')}
            recovery={state.canResend ? 'retry' : 'back'}
            onRetry={() => {
              trackUmami('onboarding_archive_retry', state.network ? { network: state.network } : undefined);
              void accept();
            }}
            backLabel={t('error.back')}
            onBack={() => {
              trackUmami('onboarding_archive_error_back');
              reset();
            }}
            actions={offersSupport(state.code) ? <SupportAction context={{ code: state.code, network: state.network }} /> : undefined}
          >
            <p>{errorTexts!.body}</p>
          </BottomCardError>
        );

      case 'reading':
      case 'queued':
        return (
          <div aria-busy="true" className="flex items-center justify-center gap-3 py-10 text-title">
            <Spinner />
            <p role="status" className="font-display text-body leading-flat">
              {state.phase === 'reading' ? t('reading') : t('redirecting')}
            </p>
          </div>
        );

      case 'sending':
        return (
          <div aria-busy="true" className="flex flex-col gap-4 py-10">
            <p id="archive-sending" role="status" className="font-display text-body leading-flat text-title">
              {state.progress === undefined
                ? t('sending', { network: tNetworks(state.network) })
                : t('sendingProgress', { network: tNetworks(state.network), progress: state.progress })}
            </p>
            <ProgressBar value={state.progress} aria-labelledby="archive-sending" />
          </div>
        );

      case 'idle':
      case 'consent':
        return (
          <div className="flex flex-col items-center gap-8 py-6">
            <p className="font-body text-body font-bold leading-[normal] text-strong">{t('intro')}</p>
            <ActionCard
              icon={<FileArchive />}
              title={t('pick.title')}
              description={t('pick.description')}
              onClick={() => {
                trackUmami('onboarding_archive_pick_click');
                fileInput.current?.click();
              }}
            />
            <TextLink as={Link} href={backHref} onClick={() => trackUmami('onboarding_archive_back_click')}>
              {t('back')}
            </TextLink>
          </div>
        );
    }
  };

  return (
    <>
      <OnboardingShell
        decorKind="text"
        sheetLabel={t('sheetLabel')}
        decor={
          <div style={{ paddingTop: HEADER_OFFSET }}>
            <OnboardingHeader title={t('title')} />
          </div>
        }
      >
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
        {renderSheet()}
      </OnboardingShell>

      <ArchiveConsentSheet
        network={consentNetwork}
        open={state.phase === 'consent'}
        onAccept={() => {
          trackUmami('onboarding_archive_consent_accept', consentNetwork ? { network: consentNetwork } : undefined);
          void accept();
        }}
        onDecline={() => {
          trackUmami('onboarding_archive_consent_decline', consentNetwork ? { network: consentNetwork } : undefined);
          reset();
        }}
      />
    </>
  );
}
