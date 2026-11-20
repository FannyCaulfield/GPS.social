'use client';

import { useTranslations } from 'next-intl';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SupportAction } from '@/components/v3/SupportAction';
import { ErrorModal } from '@/components/v3/ui/ErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import { offersSupport } from '@/lib/v3/supportMessage';

export type SettingsFailure = {
  code: ErrorCode;
  /** Rejoue l'action. Proposé seulement si ERROR_RECOVERY classe le code en `retry`. */
  retry?: () => void;
};

/** Le code peut-il être rejoué tel quel (ERROR_RECOVERY) ? */
export function canRetry(code: ErrorCode) {
  return getErrorRecovery(code) === 'retry';
}

/**
 * Texte d'une erreur des Réglages : titre et corps du code (apiErrors / clientErrors), code
 * copiable. ERR_NET_OFFLINE a un corps propre aux Réglages : celui du catalogue parle de l'archive.
 * Utilisé dans la modale d'erreur et dans les sheets de confirmation (déliaison, suppression).
 * Un code dont le texte renvoie au support (`offersSupport`) : lien « Contacter le support ».
 */
export function SettingsErrorMessage({ code }: { code: ErrorCode }) {
  const t = useTranslations('v3Settings.error');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');
  const messages = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;

  return (
    <div role="alert" className="flex flex-col items-center gap-3 text-center">
      <p className="font-body text-body leading-[normal] font-bold text-error">{messages(`${code}.title`)}</p>
      <p className="font-body text-field leading-copy text-default">{code === 'ERR_NET_OFFLINE' ? t('offline') : messages(`${code}.body`)}</p>
      <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
      {offersSupport(code) ? <SupportAction variant="link" context={{ code }} /> : null}
    </div>
  );
}

/**
 * Erreur d'un toggle des Réglages (l'état est déjà revenu en arrière) : modale, « Réessayer » si le
 * code est de la famille `retry`, sinon « Fermer » seul.
 */
export function SettingsErrorModal({ failure, onClose }: { failure: SettingsFailure | null; onClose: () => void }) {
  const t = useTranslations('v3Settings.error');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');

  if (!failure) return null;
  const { code, retry } = failure;
  const messages = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;

  return (
    <ErrorModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={messages(`${code}.title`)}
      closeLabel={tError('close')}
      actions={
        (retry && canRetry(code)) || offersSupport(code) ? (
          <>
            {retry && canRetry(code) ? (
              <PrimaryButton
                fullWidth
                onClick={() => {
                  onClose();
                  retry();
                }}
              >
                {tError('retry')}
              </PrimaryButton>
            ) : null}
            {offersSupport(code) ? <SupportAction context={{ code }} /> : null}
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col items-center gap-4">
        <p>{code === 'ERR_NET_OFFLINE' ? t('offline') : messages(`${code}.body`)}</p>
        <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
      </div>
    </ErrorModal>
  );
}
