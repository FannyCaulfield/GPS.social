'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { BottomCard } from '@/components/v3/BottomCard';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SettingsCard } from '@/components/v3/settings/SettingsCard';
import { SettingsErrorModal, canRetry, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { useNewsletter } from '@/hooks/useNewsLetter';
import { isValidEmail } from '@/lib/utils';
import { trackSettingsToggle, trackSettingsToggleRetry, trackUmami } from '@/lib/v3/umami';

/**
 * Newsletters — sous-page à part depuis le 22/09 (la maquette les range dans « Accompagnement »,
 * 36:9607 ; la ligne « Newsletters » de Settings_Main, 36:8666, y était déjà dessinée, masquée).
 * - Newsletter GPS Social (`email_newsletter`, l'ancienne « hqx ») ;
 * - Newsletter On Est Prêts (`oep_newsletter`).
 * Les deux demandent un email : sans email connu, activer ouvre la BottomSheet de saisie (le
 * BottomCard des connexions Bluesky / Mastodon, variante `email`) ; l'abonnement part avec l'email,
 * que la route enregistre sur le compte. Email connu : simple toggle.
 * Toggles optimistes (useNewsletter) : retour en arrière et code si la route refuse.
 */
type NewsletterType = 'email_newsletter' | 'oep_newsletter';

export function NewslettersScreen() {
  const t = useTranslations('v3Settings.newslettersPage');
  const { email, consents, isLoading, setConsent, setConsentWithEmail, loadError, reload } = useNewsletter();
  const [failure, setFailure] = useState<SettingsFailure | null>(null);
  // Les consentements illisibles (27/11) : la modale d'erreur, avec « Réessayer ».
  useEffect(() => {
    if (loadError) setFailure({ code: loadError, retry: canRetry(loadError) ? reload : undefined });
  }, [loadError, reload]);

  const titles: Record<NewsletterType, string> = {
    email_newsletter: t('gpsSocial.title'),
    oep_newsletter: t('oepNewsletter.title'),
  };

  const changeConsent = async (type: NewsletterType, next: boolean) => {
    const result = await setConsent(type, next);
    trackSettingsToggle(type, next, result);
    if (!result.ok) {
      setFailure({
        code: result.code,
        retry: () => {
          trackSettingsToggleRetry(type);
          void changeConsent(type, next);
        },
      });
    }
  };

  /* ── Saisie de l'email (aucun email connu) ───────────────────── */
  const knownEmail = email && isValidEmail(email) ? email : null;
  const [asking, setAsking] = useState<NewsletterType | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [subscribing, setSubscribing] = useState(false);

  const change = (type: NewsletterType, next: boolean) => {
    if (next && !knownEmail) {
      setEmailError(undefined);
      trackUmami('settings_newsletter_email_open', { setting: type });
      setAsking(type);
      return;
    }
    void changeConsent(type, next);
  };

  // « Retour » ou fermeture sans s'abonner.
  const cancelEmail = () => {
    if (!asking || subscribing) return;
    trackUmami('settings_newsletter_email_cancel', { setting: asking });
    setAsking(null);
  };

  const subscribeWithEmail = async () => {
    if (!asking) return;
    const value = emailInput.trim();
    if (!isValidEmail(value)) {
      setEmailError(t('emailCard.invalidEmail'));
      return;
    }
    setSubscribing(true);
    const result = await setConsentWithEmail(asking, true, value);
    setSubscribing(false);
    trackSettingsToggle(asking, true, result);
    if (!result.ok) {
      // Email refusé par la route : l'erreur reste dans le champ ; toute autre erreur, en modale.
      if (result.code === 'ERR_USER_EMAIL_INVALID') {
        setEmailError(t('emailCard.invalidEmail'));
        return;
      }
      setAsking(null);
      setFailure({ code: result.code });
      return;
    }
    setAsking(null);
  };

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="flex flex-col gap-8 px-5 pb-8">
        <SettingsCard
          title={titles.email_newsletter}
          checked={consents.email_newsletter === true}
          onCheckedChange={(next) => change('email_newsletter', next)}
          disabled={isLoading}
        >
          {t('gpsSocial.body')}
        </SettingsCard>

        <SettingsCard
          title={titles.oep_newsletter}
          checked={consents.oep_newsletter === true}
          onCheckedChange={(next) => change('oep_newsletter', next)}
          disabled={isLoading}
        >
          {t('oepNewsletter.body')}
        </SettingsCard>
      </div>

      <BottomSheet
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) cancelEmail();
        }}
        label={asking ? t('emailCard.title', { newsletter: titles[asking] }) : ''}
      >
        {asking ? (
          <BottomCard
            platform="email"
            title={t('emailCard.title', { newsletter: titles[asking] })}
            fieldLabel={t('emailCard.fieldLabel')}
            placeholder={t('emailCard.placeholder')}
            hint={t('emailCard.hint')}
            error={emailError}
            value={emailInput}
            onValueChange={(next) => {
              setEmailInput(next);
              setEmailError(undefined);
            }}
            submitLabel={t('emailCard.submit')}
            submitDisabled={emailInput.trim() === ''}
            loading={subscribing}
            loadingLabel={t('emailCard.subscribing')}
            onSubmit={() => void subscribeWithEmail()}
            backLabel={t('emailCard.back')}
            onBack={cancelEmail}
          />
        ) : null}
      </BottomSheet>

      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}
