'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SettingsErrorMessage, canRetry } from '@/components/v3/settings/SettingsErrorModal';
import { Field } from '@/components/v3/ui/Field';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { ErrorCode } from '@/lib/client-errors';
import type { ApiResult } from '@/lib/v3/apiRequest';
import { postDataExportRequest } from '@/lib/v3/dataExportRequest';
import { isPlausibleEmail } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';

/**
 * DataExportRequestSheet — « Demander mes données » des Réglages (F15 C3, 09/10 ; non dessinée :
 * même modèle que SupportSheet et les sheets de confirmation des Réglages).
 *
 * - L'email est obligatoire (dit le 09/10) : le fichier est envoyé par mail. Prérempli
 *   par `defaultEmail` quand le compte en a un, modifiable.
 * - Rien ne part avant « Envoyer ma demande ». Succès : confirmation dans la sheet. Erreur : dans
 *   la sheet, avec son code ; « Réessayer » seulement pour la famille `retry`.
 * - La sheet ne se ferme pas pendant l'envoi.
 *
 * `send` : remplaçable pour la vitrine /dev/components (aucun vrai envoi).
 * Umami : `settings_data_export_sent` à l'envoi réussi, `_error` (code), `_retry`, `_cancel`
 * (« Annuler » ou fermeture avant tout envoi) ; l'ouverture est émise par les Réglages.
 */

type Status = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; code: ErrorCode };

export type DataExportRequestSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultEmail?: string | null;
  send?: (email: string) => Promise<ApiResult<unknown>>;
};

export function DataExportRequestSheet({ open, onOpenChange, defaultEmail, send = postDataExportRequest }: DataExportRequestSheetProps) {
  const t = useTranslations('v3Settings.dataExport');
  const tSupport = useTranslations('v3Support');

  // null = pas encore saisi : on affiche `defaultEmail`, qui peut arriver après le montage.
  const [typedEmail, setEmail] = useState<string | null>(null);
  const email = typedEmail ?? defaultEmail ?? '';
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<Status>({ kind: 'form' });
  const sending = status.kind === 'sending';

  const handleOpenChange = (next: boolean) => {
    if (!next && sending) return;
    if (!next && status.kind === 'form') trackUmami('settings_data_export_cancel');
    if (!next) {
      setEmail(null);
      setEmailError(undefined);
      setStatus({ kind: 'form' });
    }
    onOpenChange(next);
  };

  const submit = async (retry = false) => {
    if (sending) return;
    if (retry) trackUmami('settings_data_export_retry');
    setStatus({ kind: 'sending' });
    const result = await send(email.trim());
    if (result.ok) trackUmami('settings_data_export_sent');
    else trackUmami('settings_data_export_error', { code: result.code });
    setStatus(result.ok ? { kind: 'sent' } : { kind: 'failed', code: result.code });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const error = !email.trim() ? t('emailRequired') : !isPlausibleEmail(email) ? tSupport('emailInvalid') : undefined;
    setEmailError(error);
    if (!error) void submit();
  };

  let content;
  if (status.kind === 'sent') {
    content = (
      <div className="flex flex-col gap-6">
        <div role="status" className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t('sentTitle')}</p>
          <p className="font-body text-body leading-copy text-default">{t('sentBody', { email: email.trim() })}</p>
        </div>
        <PrimaryButton fullWidth onClick={() => handleOpenChange(false)}>
          {tSupport('close')}
        </PrimaryButton>
      </div>
    );
  } else if (status.kind === 'failed') {
    content = (
      <div className="flex flex-col gap-6">
        <SettingsErrorMessage code={status.code} />
        <div className="flex flex-col gap-3">
          {canRetry(status.code) ? (
            <PrimaryButton fullWidth onClick={() => void submit(true)}>
              {tSupport('retry')}
            </PrimaryButton>
          ) : null}
          <SecondaryButton fullWidth onClick={() => handleOpenChange(false)}>
            {tSupport('close')}
          </SecondaryButton>
        </div>
      </div>
    );
  } else {
    content = (
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t('title')}</p>
          <p className="font-body text-body leading-copy text-default">{t('body')}</p>
          <p className="font-body text-caption leading-copy text-subtle">{t('details')}</p>
        </div>
        <Field
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          required
          label={tSupport('emailLabel')}
          placeholder={tSupport('emailPlaceholder')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={emailError}
          disabled={sending}
        />
        <div className="flex flex-col gap-3">
          <PrimaryButton type="submit" fullWidth loading={sending} loadingLabel={tSupport('sending')}>
            {t('send')}
          </PrimaryButton>
          <SecondaryButton fullWidth disabled={sending} onClick={() => handleOpenChange(false)}>
            {tSupport('cancel')}
          </SecondaryButton>
        </div>
      </form>
    );
  }

  return (
    <BottomSheet open={open} onOpenChange={handleOpenChange} label={t('title')} dismissible={!sending}>
      {content}
    </BottomSheet>
  );
}
