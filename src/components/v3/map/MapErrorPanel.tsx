'use client';

import { useTranslations } from 'next-intl';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SupportAction } from '@/components/v3/SupportAction';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import { offersSupport } from '@/lib/v3/supportMessage';

/**
 * Ce que montre la carte (ou la vue Liste) quand sa lecture échoue — déclinaison non dessinée :
 * une carte posée au milieu de la page. Titre et corps
 * du catalogue, code copiable, « Réessayer » pour la famille `retry` (jamais pour
 * ERR_SRV_INTERNAL), « Contacter le support » quand le texte y renvoie. WebGL 2 absent ou contexte
 * perdu : la vue Liste prend la place de la carte (C4, CommunityList).
 */
export function MapErrorPanel({ code, onRetry, inline = false, publicPage = false }: {
  code: ErrorCode;
  onRetry: () => void;
  /** `/discover` : un 429 par adresse (ERR_SRV_RATE_LIMITED) montre son code, sans « Réessayer » immédiat. */
  publicPage?: boolean;
  /** `/discover` : la carte posée dans le flux (une sheet, la liste), pas au milieu de la page. */
  inline?: boolean;
}) {
  const t = useTranslations('v3Map.error');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');

  const messages = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;
  const content = (
    <>
      <p className="font-body text-body leading-[normal] font-bold text-error">{messages(`${code}.title`)}</p>
      <p className="font-body text-field leading-copy text-default">{code === 'ERR_NET_OFFLINE' ? t('offline') : messages(`${code}.body`)}</p>
      <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
      {canRetryNow(code, publicPage) ? (
        <PrimaryButton fullWidth onClick={onRetry}>
          {tError('retry')}
        </PrimaryButton>
      ) : null}
      {offersSupport(code) ? <SupportAction context={{ code }} /> : null}
    </>
  );

  if (inline) {
    return (
      <div role="alert" className="flex w-full flex-col items-center gap-4 rounded-modal border-l-4 border-error bg-surface px-6 py-6 text-center">
        {content}
      </div>
    );
  }
  return (
    <div className="absolute inset-0 flex items-center justify-center px-6">
      <div role="alert" className="flex w-full max-w-sm flex-col items-center gap-4 rounded-modal border-l-4 border-error bg-surface px-9 py-8 text-center shadow-modal">
        {content}
      </div>
    </div>
  );
}

/**
 * « Réessayer » tout de suite ? La famille `retry`, sauf ERR_SRV_INTERNAL (jamais) ; sur `/discover`
 * (16/11), pas pour un 429 par adresse (ERR_SRV_RATE_LIMITED : la limite ne se lève pas en un tap). La
 * carte connectée garde son comportement.
 */
export function canRetryNow(code: ErrorCode, publicPage = false): boolean {
  if (getErrorRecovery(code) !== 'retry' || code === 'ERR_SRV_INTERNAL') return false;
  return !(publicPage && code === 'ERR_SRV_RATE_LIMITED');
}
