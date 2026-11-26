'use client';

import { useTranslations } from 'next-intl';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { getErrorRecovery } from '@/lib/client-errors';
import type { FeedBookmarkSheetState } from '@/hooks/useFeedBookmarks';

/**
 * Ce qu'on dit après un signet — NON DESSINÉ (esquisse « À voir avec David », page Feeds, cas 15,
 * 26/11). Une BottomSheet, comme celle de ♡ ↻ :
 * - `reconnect` : gardé chez gps.social, la session n'a pas le droit (connexion d'avant les
 *   signets) ou est à reconnecter → « Reconnecter … » / « Plus tard ». Pas une erreur : pas
 *   d'accent rouge, le bouton reste plein ;
 * - `failed` : gardé chez gps.social, le réseau n'a pas répondu → il est dans Réglages › Mes
 *   signets, d'où on peut l'envoyer ; « Fermer ». (L'esquisse proposait un bandeau ; une sheet
 *   comme les autres, choix de la session.)
 * - `error` : le signet n'a pas pu être posé ou retiré (bouton revenu en arrière) : le code, et
 *   « Réessayer » si l'erreur est passagère ; accent rouge.
 */
export function FeedBookmarkSheetContent({
  state,
  busy = false,
  onReconnect,
  onRetry,
  onClose,
}: {
  state: FeedBookmarkSheetState;
  busy?: boolean;
  onReconnect: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('v3Feed.bookmark');
  const tFeed = useTranslations('v3Feed');
  const network = tFeed(`networks.${state.network}`);

  if (state.kind === 'error') {
    const canRetry = state.code !== 'ERR_SRV_INTERNAL' && getErrorRecovery(state.code) === 'retry';
    return (
      <div className="flex flex-col gap-6">
        <SettingsErrorMessage code={state.code} />
        <div className="flex flex-col gap-3">
          {canRetry ? (
            <PrimaryButton fullWidth onClick={onRetry}>
              {tFeed('action.retry')}
            </PrimaryButton>
          ) : null}
          {canRetry ? (
            <SecondaryButton fullWidth onClick={onClose}>
              {tFeed('action.close')}
            </SecondaryButton>
          ) : (
            <PrimaryButton fullWidth onClick={onClose}>
              {tFeed('action.close')}
            </PrimaryButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div role="status" className="flex flex-col gap-3">
        <p className="font-display text-heading leading-[normal] text-title">{t('kept.title')}</p>
        <p className="font-body text-body leading-copy text-default">
          {state.kind === 'reconnect' ? t('kept.reconnectBody', { network }) : t('kept.failedBody', { network })}
        </p>
      </div>
      <div className="flex flex-col gap-3">
        {state.kind === 'reconnect' ? (
          <>
            <PrimaryButton fullWidth loading={busy} loadingLabel={t('kept.reconnect', { network })} onClick={onReconnect}>
              {t('kept.reconnect', { network })}
            </PrimaryButton>
            <SecondaryButton fullWidth disabled={busy} onClick={onClose}>
              {t('kept.later')}
            </SecondaryButton>
          </>
        ) : (
          <PrimaryButton fullWidth onClick={onClose}>
            {tFeed('action.close')}
          </PrimaryButton>
        )}
      </div>
    </div>
  );
}

export function FeedBookmarkSheet({
  state,
  onOpenChange,
  ...handlers
}: {
  state: FeedBookmarkSheetState | null;
  onOpenChange: (open: boolean) => void;
  busy?: boolean;
  onReconnect: () => void;
  onRetry: () => void;
}) {
  const t = useTranslations('v3Feed.bookmark');
  return (
    <BottomSheet
      open={state !== null}
      onOpenChange={onOpenChange}
      label={t('label')}
      className={state?.kind === 'error' ? 'border-t border-l-4 border-error' : undefined}
    >
      {state ? <FeedBookmarkSheetContent state={state} {...handlers} onClose={() => onOpenChange(false)} /> : null}
    </BottomSheet>
  );
}
