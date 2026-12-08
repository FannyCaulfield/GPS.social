'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AccountTransferFlowIf } from '@/components/v3/AccountTransferFlow';
import { useAppReturnLabel } from '@/components/v3/BackToAppLink';
import { BottomCardError, ErrorReference } from '@/components/v3/BottomCardError';
import { BottomSheetPanel } from '@/components/v3/BottomSheet';
import { SupportAction } from '@/components/v3/SupportAction';
import { ErrorModal } from '@/components/v3/ui/ErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { useRouter } from '@/i18n/navigation';
import { getErrorRecovery, offersRetry } from '@/lib/client-errors';
import { ONBOARDING_NETWORKS } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { AppConnectionError } from '@/lib/v3/appConnectionError';
import { appReturnPath, markAppReturn } from '@/lib/v3/appReturn';
import { markSyncWatch } from '@/lib/v3/appSyncSheet';
import type { TransferDone } from '@/lib/v3/accountTransfer';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';

/**
 * L'échec d'une connexion partie de l'app, dans l'app (05/11 ; non dessiné : la carte
 * d'erreur de l'onboarding, BottomCardError, dans une sheet en bas de l'écran — BottomSheetPanel,
 * dans le flux, posée au-dessus de la NavTab ; 05/11). Le code est toujours affiché.
 * - famille `back` (déjà lié, refus d'autorisation…) → la carte, son bouton « Retour aux réglages »
 *   (« Retour aux relations »… : l'écran d'où part la connexion, `from`) ;
 * - famille `retry` (panne, quota) → ErrorModal par-dessus, et les mêmes actions sur la page :
 *   « Réessayer » relance la connexion — un réseau sans saisie directement ; Bluesky / Mastodon avec
 *   l'identifiant ou l'instance du compte déjà lié (une reconnexion) ; sinon le choix du réseau, qui
 *   garde « Retour aux réglages ». Le marqueur de retour est reposé avant de repartir.
 * Jamais de « Réessayer » sur ERR_SRV_INTERNAL. Le réseau peut manquer (`network` null) : un échec
 * revenu sans marqueur, d'un membre (src/lib/onboarding/authReturn.ts) ; `from` vaut alors `settings`.
 * « Contacter le support » pour les codes qui y renvoient. Umami (05/11) : app_connection_error,
 * app_connection_retry, app_connection_back.
 */
export function AppConnectionErrorScreen({ code, network: networkId, from }: AppConnectionError) {
  const t = useTranslations('landingUpload.error');
  const tError = useTranslations(`apiErrors.${code}`);
  const locale = useLocale();
  const router = useRouter();
  const { reconnect } = useViewerAccounts();
  const backLabel = useAppReturnLabel()(from);
  const recovery = getErrorRecovery(code);
  const [modalOpen, setModalOpen] = useState(recovery === 'retry');
  const [retrying, setRetrying] = useState(false);
  const retryPending = useRef(false);
  const support = offersSupport(code) ? <SupportAction context={{ code, network: networkId }} /> : null;
  const network = ONBOARDING_NETWORKS.find((candidate) => candidate.id === networkId) ?? null;

  useEffect(() => {
    trackUmami('app_connection_error', networkId ? { code, network: networkId } : { code });
  }, [code, networkId]);

  const goBack = () => {
    trackUmami('app_connection_back');
    router.push(appReturnPath(from));
  };

  // Rattacher ici (ETAT_transfert_compte.md) : le compte est lié, retour à l'écran d'où partait la
  // connexion, la synchro du réseau suivie par le bandeau de l'app.
  const transferDone = (done: TransferDone) => {
    if (done.network === 'bluesky' || done.network === 'mastodon' || done.network === 'youtube') {
      markSyncWatch({ provider: done.network, network: networkId ?? done.network, since: Date.now() - 60 * 1000 });
    }
    router.replace(appReturnPath(from));
  };

  const retry = async () => {
    trackUmami('app_connection_retry', networkId ? { network: networkId } : undefined);
    if (retryPending.current) return;
    markAppReturn(from);
    // Un réseau à saisie : l'identifiant ou l'instance du compte déjà lié (une reconnexion), s'il y en a un.
    const platform = network?.provider === 'bluesky' ? 'bluesky' : network?.provider === 'mastodon' || network?.provider === 'fediverse' ? 'mastodon' : null;
    const linked = platform ? reconnect[platform] : undefined;
    const target = network?.flow === 'direct' ? { networkId: network.id, input: '' } : linked && linked.networkId === network?.id ? linked : null;
    if (!target) {
      router.push(V3_NETWORK_PATH);
      return;
    }
    retryPending.current = true;
    setRetrying(true);
    const result = await startConnection(target.networkId, { locale, input: target.input });
    if (result.status === 'redirecting') return;
    retryPending.current = false;
    setRetrying(false);
    router.push(V3_NETWORK_PATH);
  };

  const reference = <ErrorReference code={code} codeLabel={t('codeLabel')} copyLabel={t('copy')} copiedLabel={t('copied')} />;
  // Jamais de « Réessayer » sur ERR_SRV_INTERNAL (`offersRetry`) : « Retour aux … » prend sa place.
  const actions = offersRetry(code) ? (
    <>
      <PrimaryButton fullWidth loading={retrying} loadingLabel={t('retrying')} onClick={() => void retry()}>
        {t('retry')}
      </PrimaryButton>
      {support}
      <TextLink onClick={goBack}>{backLabel}</TextLink>
    </>
  ) : (
    <>
      <PrimaryButton fullWidth onClick={goBack}>
        {backLabel}
      </PrimaryButton>
      {support}
    </>
  );

  return (
    <div className="flex flex-1 flex-col justify-end pt-6">
      <BottomSheetPanel label={t('sheetLabel')}>
        {recovery === 'back' ? (
          <AccountTransferFlowIf
            enabled={code === 'ERR_AUTH_ACCOUNT_ALREADY_LINKED'}
            support={support}
            onCancel={goBack}
            onDone={transferDone}
          >
            <BottomCardError
              code={code}
              recovery="back"
              title={tError('title')}
              codeLabel={t('codeLabel')}
              copyLabel={t('copy')}
              copiedLabel={t('copied')}
              actionLabel={backLabel}
              backLabel={backLabel}
              onBack={goBack}
              actions={support ?? undefined}
            >
              <p>{tError('body')}</p>
            </BottomCardError>
          </AccountTransferFlowIf>
        ) : (
          // Sous la modale, et après sa fermeture : les mêmes actions, jamais un écran sans issue.
          <div className="flex flex-col items-center gap-5 text-center">
            <p className="font-body text-field leading-copy text-default">{tError('title')}</p>
            {reference}
            {actions}
          </div>
        )}
      </BottomSheetPanel>

      {recovery === 'retry' ? (
        <ErrorModal open={modalOpen} onOpenChange={setModalOpen} title={tError('title')} closeLabel={t('close')} actions={actions}>
          <div className="flex flex-col items-center gap-4">
            <p>{tError('body')}</p>
            {reference}
          </div>
        </ErrorModal>
      ) : null}
    </div>
  );
}
