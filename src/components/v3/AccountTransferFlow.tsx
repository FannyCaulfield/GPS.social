'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from 'next-auth/react';
import { BottomCardError, ErrorReference } from './BottomCardError';
import { BottomCardHeader } from './BottomCardHeader';
import { PrimaryButton } from './ui/PrimaryButton';
import { Spinner } from './ui/Spinner';
import { Switch } from './ui/Switch';
import { TextLink } from './ui/TextLink';
import { errorMessagesNamespace, offersRetry, type ErrorCode } from '@/lib/client-errors';
import {
  applyTransferChoices,
  confirmTransfer,
  dropTransferChoices,
  fetchTransferChoices,
  fetchTransferOffer,
  type TransferChoice,
  type TransferChoiceKey,
  type TransferChoices,
  type TransferDone,
  type TransferOffer,
} from '@/lib/v3/accountTransfer';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md ; non
 * dessiné, dérivé de BottomCardError et de la carte « Compte déjà existant » 1:6755 / 1:10511 —
 * `docs/designer/A_VOIR_DESIGNER_onboarding.md`).
 *
 * À la place de l'écran d'erreur `ERR_AUTH_ACCOUNT_ALREADY_LINKED` (onboarding et `/app/error`) :
 * le serveur dit s'il a gardé la preuve de la connexion (GET /api/auth/transfer). Sans elle
 * (expirée, ancienne adresse, Redis absent), l'écran d'erreur d'avant (`fallback`). Avec elle :
 *  1. la proposition — le compte, « Ce compte est rattaché à un autre profil GPS.social », ce qui
 *     part avec lui, « Rattacher ici » / « Annuler », le support dessous ;
 *  2. après le rattachement, si l'autre profil est supprimé et que ses choix différaient, l'écran
 *     « reprendre vos choix » : un interrupteur par choix, pré-réglé sur la valeur de l'ancien
 *     profil ; « Valider ces choix » passe chaque valeur par la route des Réglages, « Plus tard » ne
 *     change rien ;
 *  3. `onDone` : le parent emmène la personne (l'app, ou la suite de la connexion).
 * Une erreur s'affiche DANS la carte, avec son code.
 */

export type AccountTransferFlowProps = {
  /** L'écran d'erreur d'avant, quand il n'y a pas de proposition. */
  fallback: ReactNode;
  /** Le support, sous les actions (SupportAction du parent). */
  support?: ReactNode;
  /** « Annuler » et la flèche de retour : comme « Retour » de l'écran d'erreur. */
  onCancel: () => void;
  /** Le rattachement est fait (et l'écran des choix passé) : le parent emmène la personne. */
  onDone: (done: TransferDone) => void;
};

type Phase =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'offer'; offer: TransferOffer; confirming: boolean; error: ErrorCode | null }
  | { kind: 'choices'; done: TransferDone; choices: TransferChoices; values: Partial<Record<TransferChoiceKey, boolean>>; saving: boolean; error: ErrorCode | null };

export function AccountTransferFlow({ fallback, support, onCancel, onDone }: AccountTransferFlowProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const viewed = useRef(false);
  const pending = useRef(false);
  const { update } = useSession();

  useEffect(() => {
    let alive = true;
    void fetchTransferOffer().then((result) => {
      if (!alive) return;
      if (!result.ok) {
        setPhase({ kind: 'none' });
        return;
      }
      setPhase({ kind: 'offer', offer: result.data.offer, confirming: false, error: null });
      if (!viewed.current) {
        viewed.current = true;
        trackUmami('account_transfer_offer_view', { network: result.data.offer.network });
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const finish = async (done: TransferDone) => {
    // La session relit les comptes en base : le compte rattaché y est maintenant.
    try {
      await update();
    } catch {
      // La page suivante relira la session.
    }
    onDone(done);
  };

  const confirm = async () => {
    if (phase.kind !== 'offer' || pending.current) return;
    pending.current = true;
    const offer = phase.offer;
    setPhase({ kind: 'offer', offer, confirming: true, error: null });
    const result = await confirmTransfer();
    if (!result.ok) {
      pending.current = false;
      if (result.code === 'ERR_AUTH_TRANSFER_JOB_RUNNING') trackUmami('account_transfer_error_job_running');
      if (result.code === 'ERR_AUTH_TRANSFER_EXPIRED') trackUmami('account_transfer_error_expired');
      setPhase({ kind: 'offer', offer, confirming: false, error: result.code });
      return;
    }
    const done = result.data;
    trackUmami(done.otherProfileDeleted ? 'account_transfer_confirm_profile_deleted' : 'account_transfer_confirm_profile_kept', {
      network: done.network,
    });
    if (done.choicesPending) {
      const stored = await fetchTransferChoices();
      if (stored.ok && stored.data.choices.length > 0) {
        const values = Object.fromEntries(stored.data.choices.map((choice) => [choice.key, choice.previous]));
        setPhase({ kind: 'choices', done, choices: stored.data, values, saving: false, error: null });
        pending.current = false;
        return;
      }
    }
    await finish(done);
  };

  const cancel = () => {
    trackUmami('account_transfer_cancel');
    onCancel();
  };

  const later = async () => {
    if (phase.kind !== 'choices') return;
    trackUmami('account_transfer_choices_later');
    await dropTransferChoices();
    await finish(phase.done);
  };

  const validate = async () => {
    if (phase.kind !== 'choices' || pending.current) return;
    pending.current = true;
    const current = Object.fromEntries(phase.choices.choices.map((choice) => [choice.key, choice.current]));
    setPhase({ ...phase, saving: true, error: null });
    const result = await applyTransferChoices(phase.values, current, phase.choices.email);
    if (!result.ok) {
      pending.current = false;
      setPhase({ ...phase, saving: false, error: result.code });
      return;
    }
    trackUmami('account_transfer_choices_validate', { changed: result.changed });
    await dropTransferChoices();
    await finish(phase.done);
  };

  if (phase.kind === 'none') return <>{fallback}</>;
  if (phase.kind === 'loading') {
    return (
      <div className="flex justify-center py-10" aria-busy="true">
        <Spinner />
      </div>
    );
  }
  if (phase.kind === 'choices') {
    return (
      <TransferChoicesCard
        choices={phase.choices.choices}
        values={phase.values}
        saving={phase.saving}
        error={phase.error}
        onChange={(key, value) => setPhase({ ...phase, values: { ...phase.values, [key]: value } })}
        onValidate={() => void validate()}
        onLater={() => void later()}
        support={support}
      />
    );
  }
  return (
    <TransferOfferCard
      offer={phase.offer}
      confirming={phase.confirming}
      error={phase.error}
      onConfirm={() => void confirm()}
      onCancel={cancel}
      support={support}
    />
  );
}

/** La proposition de rattachement à la place de l'erreur « déjà lié » ; l'erreur seule sinon (elle reste le repli). */
export function AccountTransferFlowIf({
  enabled,
  children,
  support,
  onCancel,
  onDone,
}: {
  enabled: boolean;
  children: ReactNode;
  support: ReactNode;
  onCancel: () => void;
  onDone: (done: TransferDone) => void;
}) {
  if (!enabled) return <>{children}</>;
  return <AccountTransferFlow fallback={children} support={support} onCancel={onCancel} onDone={onDone} />;
}

/** La photo du compte, ou son initiale. Balise <img> : l'URL vient de n'importe quelle instance. */
function TransferAccountAvatar({ name, avatar }: { name: string; avatar: string | null }) {
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase();
  return avatar ? (
    // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire.
    <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-18 shrink-0 rounded-pill object-cover" />
  ) : (
    <span aria-hidden="true" className="flex size-18 shrink-0 items-center justify-center rounded-pill bg-interactive-soft font-display text-heading text-title">
      {initial}
    </span>
  );
}

export function TransferOfferCard({
  offer,
  confirming,
  error,
  onConfirm,
  onCancel,
  support,
}: {
  offer: TransferOffer;
  confirming: boolean;
  error: ErrorCode | null;
  onConfirm: () => void;
  onCancel: () => void;
  support?: ReactNode;
}) {
  const t = useTranslations('accountTransfer');
  const tErrors = useTranslations('landingUpload.error');
  const tNetwork = useTranslations('accountTransfer.networks');
  const tError = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');

  if (error) {
    return (
      <BottomCardError
        code={error}
        recovery={offersRetry(error) ? 'retry' : 'back'}
        title={errorMessagesNamespace(error) === 'clientErrors' ? tClient(`${error}.title` as never) : tError(`${error}.title` as never)}
        codeLabel={tErrors('codeLabel')}
        copyLabel={tErrors('copy')}
        copiedLabel={tErrors('copied')}
        actionLabel={offersRetry(error) ? tErrors('retry') : t('back')}
        loading={confirming}
        loadingLabel={t('confirming')}
        onRetry={onConfirm}
        backLabel={t('back')}
        onBack={onCancel}
        actions={support}
      >
        <p>{errorMessagesNamespace(error) === 'clientErrors' ? tClient(`${error}.body` as never) : tError(`${error}.body` as never)}</p>
      </BottomCardError>
    );
  }

  const name = offer.account.name || offer.account.handle || tNetwork(offer.network);
  const items = offer.otherProfileDeleted
    ? [offer.archiveMoves ? t('moves.archiveAndFollows') : t('moves.follows'), t('moves.otherDeleted')]
    : [t('moves.otherKept')];

  return (
    <div className="flex flex-col gap-5">
      <BottomCardHeader backLabel={t('back')} onBack={onCancel} />
      <div className="flex flex-col items-center gap-4 text-center">
        <TransferAccountAvatar name={name} avatar={offer.account.avatar} />
        <div className="flex flex-col items-center gap-1">
          <p className="font-display text-label leading-flat text-title">{name}</p>
          <p className="font-body text-micro leading-flat text-subtle">
            {offer.account.handle ? t('accountLine', { handle: offer.account.handle, network: tNetwork(offer.network) }) : tNetwork(offer.network)}
          </p>
        </div>
        <h2 className="font-display text-heading leading-flat text-title">{t('title')}</h2>
        <p className="font-body text-field leading-copy text-subtle">{t('question')}</p>
        <ul className="flex w-full flex-col gap-2 text-left">
          {items.map((item) => (
            <li key={item} className="rounded-field bg-surface-raised px-3 py-2 font-body text-field leading-copy text-default">
              {item}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col items-center gap-6">
        <PrimaryButton fullWidth loading={confirming} loadingLabel={t('confirming')} onClick={onConfirm}>
          {t('confirm')}
        </PrimaryButton>
        <TextLink onClick={onCancel}>{t('cancel')}</TextLink>
        {support}
      </div>
    </div>
  );
}

export function TransferChoicesCard({
  choices,
  values,
  saving,
  error,
  onChange,
  onValidate,
  onLater,
  support,
}: {
  choices: TransferChoice[];
  values: Partial<Record<TransferChoiceKey, boolean>>;
  saving: boolean;
  error: ErrorCode | null;
  onChange: (key: TransferChoiceKey, value: boolean) => void;
  onValidate: () => void;
  onLater: () => void;
  support?: ReactNode;
}) {
  const t = useTranslations('accountTransfer.choices');
  const tErrors = useTranslations('landingUpload.error');
  const tError = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');

  return (
    <div className="flex flex-col gap-5">
      <BottomCardHeader backLabel={t('later')} onBack={onLater} />
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="font-display text-heading leading-flat text-title">{t('title')}</h2>
        <p className="font-body text-field leading-copy text-subtle">{t('body')}</p>
      </div>
      <ul className="flex flex-col gap-3">
        {choices.map((choice) => {
          const id = `transfer-choice-${choice.key}`;
          return (
            <li key={choice.key} className="flex items-center justify-between gap-4 rounded-field bg-surface-raised px-4 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span id={id} className="font-body text-field leading-flat text-title">
                  {t(`labels.${choice.key}`)}
                </span>
                <span className="font-body text-micro leading-flat text-subtle">
                  {t(choice.previous ? 'previousOn' : 'previousOff')}
                </span>
              </div>
              <Switch
                aria-labelledby={id}
                checked={values[choice.key] ?? choice.previous}
                onCheckedChange={(value) => onChange(choice.key, value)}
                disabled={saving}
              />
            </li>
          );
        })}
      </ul>
      {error ? (
        <div role="alert" className="flex flex-col items-center gap-2 text-center">
          <p className="font-body text-field leading-copy text-error">
            {errorMessagesNamespace(error) === 'clientErrors' ? tClient(`${error}.title` as never) : tError(`${error}.title` as never)}
          </p>
          <ErrorReference code={error} codeLabel={tErrors('codeLabel')} copyLabel={tErrors('copy')} copiedLabel={tErrors('copied')} />
        </div>
      ) : null}
      <div className="flex flex-col items-center gap-6">
        <PrimaryButton fullWidth loading={saving} loadingLabel={t('saving')} onClick={onValidate}>
          {error ? tErrors('retry') : t('validate')}
        </PrimaryButton>
        <TextLink onClick={onLater}>{t('later')}</TextLink>
        {error ? support : null}
      </div>
    </div>
  );
}
