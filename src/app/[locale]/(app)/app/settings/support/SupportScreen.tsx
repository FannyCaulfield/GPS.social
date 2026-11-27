'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { SettingsCard } from '@/components/v3/settings/SettingsCard';
import { SettingsErrorModal, canRetry, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsWhyBand } from '@/components/v3/settings/SettingsInfoLink';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { useNewsletter } from '@/hooks/useNewsLetter';
import type { ConsentType } from '@/lib/services/newsletterService';
import { SETTINGS_LINKS } from '@/lib/v3/settingsLinks';
import { trackSettingsToggle, trackSettingsToggleRetry } from '@/lib/v3/umami';

/**
 * Accompagnement personnalisé — les mêmes réglages que l'ancienne page, en cartes :
 * - Messages privés Bluesky / Mastodon (`bluesky_dm`, `mastodon_dm`) : carte grisée sans compte du
 *   réseau lié, comme « Messages Privés Mastodon » dans la maquette ;
 * Les newsletters, dessinées ici dans la maquette, ont leur propre sous-page depuis le 22/09
 *   (NewslettersScreen).
 * Toggles optimistes : l'état revient en arrière si la route refuse, et le code est affiché.
 */
function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="flex flex-col gap-1 font-display text-label leading-[normal] text-on-bg-accent">
      {steps.map((step, index) => (
        <li key={step}>{`${index + 1}. ${step}`}</li>
      ))}
    </ol>
  );
}

export function SupportScreen({ hasBluesky, hasMastodon }: { hasBluesky: boolean; hasMastodon: boolean }) {
  const t = useTranslations('v3Settings.supportPage');
  const { consents, isLoading, setConsent, loadError, reload } = useNewsletter();
  const [failure, setFailure] = useState<SettingsFailure | null>(null);
  // Les consentements illisibles (27/11) : la modale d'erreur, avec « Réessayer ».
  useEffect(() => {
    if (loadError) setFailure({ code: loadError, retry: canRetry(loadError) ? reload : undefined });
  }, [loadError, reload]);

  const changeConsent = useCallback(
    async (type: ConsentType, next: boolean) => {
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
    },
    [setConsent],
  );

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="flex flex-col gap-8 px-5 pb-8">
        <SettingsCard
          title={t('blueskyDm.title')}
          checked={consents.bluesky_dm === true}
          onCheckedChange={(next) => void changeConsent('bluesky_dm', next)}
          disabled={isLoading || !hasBluesky}
          disabledHint={!hasBluesky ? t('blueskyDm.connectRequired') : undefined}
          footer={<Steps steps={[t('blueskyDm.step1'), t('blueskyDm.step2')]} />}
        >
          <p>{t('blueskyDm.intro')}</p>
          <p>{t('blueskyDm.body')}</p>
        </SettingsCard>

        <SettingsCard
          title={t('mastodonDm.title')}
          checked={consents.mastodon_dm === true}
          onCheckedChange={(next) => void changeConsent('mastodon_dm', next)}
          disabled={isLoading || !hasMastodon}
          disabledHint={!hasMastodon ? t('mastodonDm.connectRequired') : undefined}
          footer={<Steps steps={[t('mastodonDm.step1'), t('mastodonDm.step2')]} />}
        >
          {t('mastodonDm.body')}
        </SettingsCard>


      </div>
      <SettingsWhyBand href={SETTINGS_LINKS.whyImportant} label={t('why')} />
      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}
