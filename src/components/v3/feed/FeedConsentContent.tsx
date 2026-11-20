'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { SettingsErrorMessage, canRetry } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Switch } from '@/components/v3/ui/Switch';
import type { ErrorCode } from '@/lib/client-errors';

/**
 * Contenus des deux sheets du consentement `feed` (F1, 02/10 ; sheet de demande refaite en F13,
 * 08/10 : un toggle et « Continuer »). Rien n'est dessiné : même modèle que les sheets de
 * confirmation des Réglages (déliaison, arrêt de la reconnexion automatique) ; le toggle est le
 * `Switch` des Réglages.
 */

/** Retrait, depuis les Réglages : rien ne part avant « Retirer mes posts ». */
export function FeedConsentOffContent({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const t = useTranslations('v3Settings.feedOff');
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="font-display text-heading leading-[normal] text-title">{t('title')}</p>
        <p className="font-body text-body leading-copy text-default">{t('body')}</p>
      </div>
      <div className="flex flex-col gap-3">
        <PrimaryButton fullWidth onClick={onConfirm}>
          {t('confirm')}
        </PrimaryButton>
        <SecondaryButton fullWidth onClick={onCancel}>
          {t('cancel')}
        </SecondaryButton>
      </div>
    </div>
  );
}

export type FeedConsentAskState = {
  /** Envoi en cours (« Continuer » cliqué). */
  pending: boolean;
  /** Code de la route si l'enregistrement a échoué ; « Réessayer » rejoue la même valeur. */
  code: ErrorCode | null;
};

/**
 * Demande, sur /app/feed, à qui n'a jamais vu la sheet (F13, standard RGPD du 08/10, règle 4).
 * Deux publics : `existing` (ancien membre : rien n'est partagé, on propose d'activer, toggle off)
 * et `new` (nouveau membre, à `true` par défaut : on informe, le toggle est déjà on, on peut le
 * désactiver). Dans les deux cas, « Continuer » enregistre la valeur du toggle, bougé ou non, avec
 * l'origine `sheet` : c'est la trace « sheet vue ». Fermer sans « Continuer » n'enregistre rien.
 */
export function FeedConsentAskContent({
  audience,
  checked,
  onCheckedChange,
  state,
  onContinue,
  onRetry,
  onClose,
}: {
  audience: 'new' | 'existing';
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  state: FeedConsentAskState;
  onContinue: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('v3App.feedConsent');
  const toggleId = useId();
  const busy = state.pending;

  if (state.code) {
    return (
      <div className="flex flex-col gap-6">
        <SettingsErrorMessage code={state.code} />
        <div className="flex flex-col gap-3">
          {canRetry(state.code) ? (
            <PrimaryButton fullWidth loading={busy} loadingLabel={t('saving')} onClick={onRetry}>
              {t('retry')}
            </PrimaryButton>
          ) : null}
          <SecondaryButton fullWidth disabled={busy} onClick={onClose}>
            {t('close')}
          </SecondaryButton>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="font-display text-heading leading-[normal] text-title">{audience === 'new' ? t('titleNew') : t('title')}</p>
        <p className="font-body text-body leading-copy text-default">{audience === 'new' ? t('bodyNew') : t('body')}</p>
        <p className="font-body text-caption leading-copy text-subtle">{t('details')}</p>
        {/* L'identité unifiée (29/10) : dite là où la personne consent, avec le chemin vers « séparément ». */}
        <p className="font-body text-caption leading-copy text-subtle">{t('identity')}</p>
        <p className="font-body text-caption leading-copy text-subtle">{t('excluded')}</p>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span id={toggleId} className="font-body text-body leading-copy text-title">
          {t('toggle')}
        </span>
        <Switch checked={checked} onCheckedChange={onCheckedChange} disabled={busy} aria-labelledby={toggleId} />
      </div>
      <p className="font-body text-caption leading-copy text-subtle">{t('note')}</p>
      <PrimaryButton fullWidth loading={busy} loadingLabel={t('saving')} onClick={onContinue}>
        {t('continue')}
      </PrimaryButton>
    </div>
  );
}
