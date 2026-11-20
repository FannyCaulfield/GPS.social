'use client';

import { EnvelopeSimple } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import type { ApiResult } from '@/lib/v3/apiRequest';
import { isPlausibleEmail, postSupportRequest, supportMessageMaxLength, type SupportContext } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';
import { BottomSheet } from './BottomSheet';
import { ErrorReference } from './BottomCardError';
import { Field } from './ui/Field';
import { PrimaryButton } from './ui/PrimaryButton';
import { SecondaryButton } from './ui/SecondaryButton';
import { SHEET_PRIMARY_CLASSES, SHEET_SECONDARY_CLASSES, SheetActions, SheetHeader } from './ui/SheetHeader';
import { TextAreaField } from './ui/TextAreaField';

/**
 * SupportSheet — écrire au support depuis le front v3 (`POST /api/support`, via
 * `postSupportRequest`). Non dessinée : BottomSheet par-dessus l'écran, mêmes primitives et même
 * logique d'erreur que les sheets des Réglages.
 *
 * - Email obligatoire : la sheet s'ouvre souvent SANS session (retour de connexion en échec).
 *   Prérempli par `defaultEmail` quand l'appelant en connaît un.
 * - Le code d'erreur et le réseau (`context`) sont joints au message envoyé ; le code est affiché
 *   (ErrorReference) pour que la personne sache ce qui part.
 * - Succès : confirmation dans la sheet, « Fermer ». Erreur : dans la sheet, avec son code ;
 *   « Réessayer » seulement pour la famille `retry`, sinon retour au formulaire (saisie gardée).
 * - La sheet ne se ferme pas pendant l'envoi. Rien n'est gardé après la fermeture.
 * - Famille Publier / Signaler / Contacter (10/11) : `BottomSheet dialog` (centrée sur
 *   desktop, violet nuit en dark), en-tête à icône et ✕, actions côte à côte sur desktop.
 *
 * `origin` (10/11) : d'où s'ouvre la sheet, qui choisit son titre, son texte et l'exemple du
 * message — `error` (défaut : « Contacter le support » d'un écran en erreur, le code joint), `about`
 * (« Contacter l'équipe » de la carte « À propos » de la barre desktop, par-dessus la carte), `contact`
 * (Réglages › À propos, « ici » de Mentions légales).
 * `send` : remplaçable pour la vitrine /dev/components (aucun vrai envoi).
 * Umami : `support_request_sent` à l'envoi réussi, avec le code joint seulement (30/10).
 */

export type SupportOrigin = 'error' | 'about' | 'contact';

/** Les textes qui changent selon `origin` (clés de `v3Support`). */
const ORIGIN_TEXTS = {
  error: { title: 'title', intro: 'intro', placeholder: 'messagePlaceholder' },
  about: { title: 'titleTeam', intro: 'introAbout', placeholder: 'messagePlaceholderAbout' },
  contact: { title: 'titleTeam', intro: 'introContact', placeholder: 'messagePlaceholderContact' },
} as const satisfies Record<SupportOrigin, { title: string; intro: string; placeholder: string }>;

type Status = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; code: ErrorCode };

export type SupportSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context?: SupportContext;
  origin?: SupportOrigin;
  defaultEmail?: string | null;
  send?: (email: string, message: string, context: SupportContext) => Promise<ApiResult<unknown>>;
};

export function SupportSheet({ open, onOpenChange, context = {}, origin = 'error', defaultEmail, send = postSupportRequest }: SupportSheetProps) {
  const t = useTranslations('v3Support');
  const texts = ORIGIN_TEXTS[origin];
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');

  // null = pas encore saisi : on affiche `defaultEmail`, qui peut arriver après le montage (session).
  const [typedEmail, setEmail] = useState<string | null>(null);
  const email = typedEmail ?? defaultEmail ?? '';
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<{ email?: string; message?: string }>({});
  const [status, setStatus] = useState<Status>({ kind: 'form' });

  const sending = status.kind === 'sending';

  const reset = () => {
    setEmail(null);
    setMessage('');
    setErrors({});
    setStatus({ kind: 'form' });
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && sending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const submit = async () => {
    if (sending) return;
    setStatus({ kind: 'sending' });
    const result = await send(email, message, context);
    if (result.ok) trackUmami('support_request_sent', context.code ? { code: context.code } : undefined);
    setStatus(result.ok ? { kind: 'sent' } : { kind: 'failed', code: result.code });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = {
      email: !email.trim() ? t('emailRequired') : !isPlausibleEmail(email) ? t('emailInvalid') : undefined,
      message: !message.trim() ? t('messageRequired') : undefined,
    };
    setErrors(nextErrors);
    if (nextErrors.email || nextErrors.message) return;
    void submit();
  };

  const reference = (code: ErrorCode) => (
    <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
  );

  let content;
  if (status.kind === 'sent') {
    content = (
      <div className="flex flex-col gap-6">
        <div role="status" className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t('sentTitle')}</p>
          <p className="font-body text-body leading-copy text-default">{t('sentBody', { email: email.trim() })}</p>
        </div>
        <SheetActions>
          <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={() => handleOpenChange(false)}>
            {t('close')}
          </PrimaryButton>
        </SheetActions>
      </div>
    );
  } else if (status.kind === 'failed') {
    const { code } = status;
    const messages = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;
    const retry = getErrorRecovery(code) === 'retry';
    content = (
      <div className="flex flex-col gap-6">
        <div role="alert" className="flex flex-col items-center gap-3 text-center">
          <p className="font-body text-body leading-[normal] font-bold text-error">{messages(`${code}.title`)}</p>
          <p className="font-body text-field leading-copy text-default">{code === 'ERR_NET_OFFLINE' ? t('offline') : messages(`${code}.body`)}</p>
          {reference(code)}
        </div>
        <SheetActions>
          {retry ? (
            <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={() => void submit()}>
              {t('retry')}
            </PrimaryButton>
          ) : (
            <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={() => setStatus({ kind: 'form' })}>
              {t('edit')}
            </PrimaryButton>
          )}
          <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} onClick={() => handleOpenChange(false)}>
            {t('close')}
          </SecondaryButton>
        </SheetActions>
      </div>
    );
  } else {
    content = (
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-6">
        <SheetHeader
          icon={EnvelopeSimple}
          title={t(texts.title)}
          intro={t(texts.intro)}
          closeLabel={t('close')}
          onClose={() => handleOpenChange(false)}
          closeDisabled={sending}
        />
        {context.code ? (
          <div className="flex flex-col items-center gap-2 text-center">
            {reference(context.code)}
            <p className="font-body text-caption leading-copy text-subtle">{t('codeJoined')}</p>
          </div>
        ) : null}
        <Field
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          required
          label={t('emailLabel')}
          placeholder={t('emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={errors.email}
          disabled={sending}
        />
        <TextAreaField
          name="message"
          required
          label={t('messageLabel')}
          placeholder={t(texts.placeholder)}
          maxLength={supportMessageMaxLength(context)}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          error={errors.message}
          disabled={sending}
        />
        <SheetActions>
          <PrimaryButton type="submit" fullWidth className={SHEET_PRIMARY_CLASSES} loading={sending} loadingLabel={t('sending')}>
            {t('send')}
          </PrimaryButton>
          <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} disabled={sending} onClick={() => handleOpenChange(false)}>
            {t('cancel')}
          </SecondaryButton>
        </SheetActions>
      </form>
    );
  }

  return (
    <BottomSheet open={open} onOpenChange={handleOpenChange} label={t(texts.title)} dismissible={!sending} dialog>
      {content}
    </BottomSheet>
  );
}
