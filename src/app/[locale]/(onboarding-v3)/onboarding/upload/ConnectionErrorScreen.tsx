'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { clearPendingConnection } from '@/lib/onboarding/pendingConnection';
import { AccountTransferFlowIf } from '@/components/v3/AccountTransferFlow';
import { BottomCardError, ErrorReference } from '@/components/v3/BottomCardError';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { SupportAction } from '@/components/v3/SupportAction';
import { ErrorModal } from '@/components/v3/ui/ErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useAppReturn } from '@/hooks/useAppReturn';
import { useRouter } from '@/i18n/navigation';
import type { ApiErrorCode } from '@/lib/api-errors';
import { getErrorRecovery, offersRetry } from '@/lib/client-errors';
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import { appConnectionErrorPath } from '@/lib/v3/appConnectionError';
import { V3_APP_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import { ONBOARDING_CALLBACK_PATH, ONBOARDING_NETWORK_PARAM } from '@/lib/onboarding/callback';
import { markSyncWatch } from '@/lib/v3/appSyncSheet';
import { transferExit, type TransferDone } from '@/lib/v3/accountTransfer';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';
import { OnboardingShell, fluid } from '../../OnboardingShell';

const HEADER_OFFSET = fluid(8, 52);

/**
 * Échec d'une connexion, au retour du fournisseur (`?error=ERR_…`). Le code est toujours affiché.
 * - famille `back` (déjà lié, refus d'autorisation, pas de session…) → BottomCardError dans la
 *   sheet ; son bouton ramène au choix du réseau ;
 * - famille `retry` (panne, quota) → ErrorModal par-dessus l'écran ; « Réessayer » relance
 *   `startConnection` pour le même réseau. Un réseau à saisie (instance, identifiant) ne peut pas
 *   être relancé d'ici — la saisie est perdue — : il repart du choix du réseau. Jamais de
 *   « Réessayer » sur ERR_SRV_INTERNAL (`offersRetry`) : « Retour » devient l'action principale.
 * Le réseau peut manquer (`networkId` null) : un échec revenu sans marqueur de `pendingConnection`
 * (`/auth/error`, `/auth/signin`, src/lib/onboarding/authReturn.ts) ; le texte est celui du code.
 * Rien n'est relancé sans clic : un rafraîchissement réaffiche la même erreur.
 *
 * Un code dont le texte renvoie au support (`offersSupport` : ERR_AUTH_ACCOUNT_ALREADY_LINKED,
 * ERR_SRV_INTERNAL…) : « Contacter le support » sous l'action principale ouvre la SupportSheet, code
 * et réseau joints (maquette 36:9557 / 36:12910 ; « Connexion avec X » non tranché, pas fait).
 */
export function ConnectionErrorScreen({ code, networkId }: { code: ApiErrorCode; networkId: OnboardingNetworkId | null }) {
  const t = useTranslations('landingUpload.error');
  const support = offersSupport(code) ? <SupportAction context={{ code, network: networkId }} /> : null;
  const tError = useTranslations(`apiErrors.${code}`);
  const locale = useLocale();
  const router = useRouter();
  const recovery = getErrorRecovery(code);
  const [modalOpen, setModalOpen] = useState(recovery === 'retry');
  const [retrying, setRetrying] = useState(false);
  const retryPending = useRef(false);

  const network = ONBOARDING_NETWORKS.find((candidate) => candidate.id === networkId);
  // Umami (02/11) : l'échec affiché, une fois ; « Réessayer » ; « Retour ».
  useEffect(() => {
    trackUmami('onboarding_connection_error', networkId ? { code, network: networkId } : { code });
  }, [code, networkId]);
  const backLabel = t('back');
  const goBack = () => {
    trackUmami('onboarding_connection_back');
    router.push(V3_NETWORK_PATH);
  };

  // Rattacher ici (ETAT_transfert_compte.md). L'ancien profil, déjà récupéré, est fondu dans celui-ci :
  // la personne revient comme un membre, dans l'app (Fanny, 08/12), la synchro suivie par le bandeau.
  // Sinon la connexion a abouti : la suite de l'onboarding, comme au retour d'un réseau.
  const transferDone = (done: TransferDone) => {
    const network = networkId ?? done.network;
    if (transferExit(done) === 'app') {
      if (done.network === 'bluesky' || done.network === 'mastodon' || done.network === 'youtube') {
        markSyncWatch({ provider: done.network, network, since: Date.now() - 60 * 1000 });
      }
      router.replace(V3_APP_PATH);
      return;
    }
    router.replace(`${ONBOARDING_CALLBACK_PATH}?${ONBOARDING_NETWORK_PARAM}=${encodeURIComponent(network)}`);
  };

  const retry = async () => {
    trackUmami('onboarding_connection_retry', networkId ? { network: networkId } : undefined);
    if (!network || network.flow !== 'direct') {
      // Un réseau à saisie repart du choix du réseau : c'est le « Réessayer » déjà compté.
      router.push(V3_NETWORK_PATH);
      return;
    }
    if (retryPending.current) return;
    retryPending.current = true;
    setRetrying(true);
    const result = await startConnection(network.id, { locale });
    if (result.status !== 'redirecting') {
      retryPending.current = false;
      setRetrying(false);
    }
  };

  const reference = (
    <ErrorReference code={code} codeLabel={t('codeLabel')} copyLabel={t('copy')} copiedLabel={t('copied')} />
  );

  // Famille `retry` : « Réessayer », sauf ERR_SRV_INTERNAL — alors « Retour » prend sa place.
  const retryActions = offersRetry(code) ? (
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
    <>
      <OnboardingShell
        decorKind="text"
        sheetLabel={t('sheetLabel')}
        decor={
          <div style={{ paddingTop: HEADER_OFFSET }}>
            <OnboardingHeader title={t('headerTitle')} />
          </div>
        }
      >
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
          // Sous la modale, et après sa fermeture : les mêmes actions, pour ne jamais laisser un écran sans issue.
          <div className="flex flex-col items-center gap-5 text-center">
            <p className="font-body text-field leading-copy text-default">{tError('title')}</p>
            {reference}
            {retryActions}
          </div>
        )}
      </OnboardingShell>

      {recovery === 'retry' ? (
        <ErrorModal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title={tError('title')}
          closeLabel={t('close')}
          actions={retryActions}
        >
          <div className="flex flex-col items-center gap-4">
            <p>{tError('body')}</p>
            {reference}
          </div>
        </ErrorModal>
      ) : null}
    </>
  );
}

/**
 * La page de retour d'une connexion en échec : une connexion partie de l'app (marqueur appReturn :
 * lier un compte depuis les Réglages, « Connecter … » de Relations, Feeds…) part sur `/app/error`,
 * dans l'app (05/11) ; sinon l'écran d'erreur de l'onboarding. Rien n'est affiché tant que le
 * marqueur n'est pas lu (un instant), ni pendant le renvoi. La connexion en attente (`pendingConnection`)
 * est effacée : un échec peut arriver ici sans passer par /auth/error, qui la consommait.
 */
export function ConnectionErrorGate({ code, networkId }: { code: ApiErrorCode; networkId: OnboardingNetworkId | null }) {
  const from = useAppReturn();
  const router = useRouter();
  useEffect(() => clearPendingConnection(), []);
  useEffect(() => {
    if (from) router.replace(appConnectionErrorPath({ code, network: networkId, from }));
  }, [from, code, networkId, router]);
  return from === null ? <ConnectionErrorScreen code={code} networkId={networkId} /> : null;
}
