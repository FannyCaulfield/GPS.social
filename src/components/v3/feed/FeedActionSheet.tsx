'use client';

import { useTranslations } from 'next-intl';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedAction, FeedPlatform } from '@/lib/types/feedActions';
import type { FeedActionSheetKind } from '@/lib/v3/feedScreen';

/**
 * Un ♡ ou un ↻ qui ne peut pas aboutir — NON DESSINÉ. Une BottomSheet
 * pour tous les cas (06/10), sur le modèle des sheets d'erreur de Relations et des
 * Réglages : titre et texte du code (apiErrors), code copiable, puis l'action qui convient
 * (`feedActionSheetKind`, tableau de la note F10) :
 * - `connect` : le réseau du post n'est pas lié (ni celui de son jumeau) → « Connecter Bluesky ».
 *   Ce n'est pas une erreur : pas de code, le texte dit ce qui manque ;
 * - `reconnect` : compte à reconnecter, ou droit manquant (Mastodon lié avant `write:favourites`)
 *   → reconnexion en un clic ;
 * - `unavailable` : droit manquant qu'aucune reconnexion ne donne (compte Fediverse) ;
 * - `retry` : panne passagère → « Réessayer » ;
 * - `later` (quota) et `close` (post introuvable, injoignable, instance éteinte…) : « Fermer ».
 * Le bouton du post est déjà revenu à son état d'avant.
 * Accent de l'« Error modal » (bordure --color-error, 4px à gauche) pour les erreurs, comme la
 * sheet du job de follow ; pas pour `connect`.
 */
export type FeedActionSheetState = {
  action: FeedAction;
  network: FeedPlatform;
  kind: FeedActionSheetKind;
  /** Le code de la route ; null quand l'écran a vu de lui-même que le réseau n'est pas lié. */
  code: ErrorCode | null;
};

export type FeedActionSheetContentProps = {
  state: FeedActionSheetState;
  /** Reconnexion ou nouvel essai en cours. */
  busy?: boolean;
  onConnect: () => void;
  onReconnect: () => void;
  onRetry: () => void;
  onClose: () => void;
};

export function FeedActionSheetContent({ state, busy = false, onConnect, onReconnect, onRetry, onClose }: FeedActionSheetContentProps) {
  const t = useTranslations('v3Feed');
  const tError = useTranslations('landingUpload.error');
  const network = t(`networks.${state.network}`);
  const { kind, code } = state;

  if (kind === 'connect') {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t(state.action === 'like' ? 'action.connect.likeTitle' : 'action.connect.repostTitle', { network })}</p>
          <p className="font-body text-body leading-copy text-default">{t('action.connect.body', { network })}</p>
        </div>
        <div className="flex flex-col gap-3">
          <PrimaryButton fullWidth onClick={onConnect}>
            {t('action.connect.action', { network })}
          </PrimaryButton>
          <SecondaryButton fullWidth onClick={onClose}>
            {t('action.close')}
          </SecondaryButton>
        </div>
      </div>
    );
  }

  const message =
    kind === 'unavailable' ? (
      <div role="alert" className="flex flex-col items-center gap-3 text-center">
        <p className="font-body text-body leading-[normal] font-bold text-error">{t('action.unavailable.title')}</p>
        <p className="font-body text-field leading-copy text-default">{t('action.unavailable.body')}</p>
        {code ? <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} /> : null}
      </div>
    ) : code ? (
      <SettingsErrorMessage code={code} />
    ) : null;

  return (
    <div className="flex flex-col gap-6">
      {message}
      {kind === 'reconnect' ? <p className="text-center font-body text-caption leading-copy text-subtle">{t('action.reconnect.note')}</p> : null}
      <div className="flex flex-col gap-3">
        {kind === 'reconnect' ? (
          <PrimaryButton fullWidth loading={busy} loadingLabel={t('action.reconnect.action', { network })} onClick={onReconnect}>
            {t('action.reconnect.action', { network })}
          </PrimaryButton>
        ) : null}
        {kind === 'retry' ? (
          <PrimaryButton fullWidth loading={busy} loadingLabel={t('action.retrying')} onClick={onRetry}>
            {t('action.retry')}
          </PrimaryButton>
        ) : null}
        {kind === 'reconnect' || kind === 'retry' ? (
          <SecondaryButton fullWidth disabled={busy} onClick={onClose}>
            {t('action.close')}
          </SecondaryButton>
        ) : (
          <PrimaryButton fullWidth onClick={onClose}>
            {t('action.close')}
          </PrimaryButton>
        )}
      </div>
    </div>
  );
}

export function FeedActionSheet({
  state,
  onOpenChange,
  ...handlers
}: Omit<FeedActionSheetContentProps, 'state' | 'onClose'> & {
  /** null = fermée. */
  state: FeedActionSheetState | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('v3Feed.action');
  return (
    <BottomSheet
      open={state !== null}
      onOpenChange={onOpenChange}
      label={t('label')}
      className={state && state.kind !== 'connect' ? 'border-t border-l-4 border-error' : undefined}
    >
      {state ? <FeedActionSheetContent state={state} {...handlers} onClose={() => onOpenChange(false)} /> : null}
    </BottomSheet>
  );
}
