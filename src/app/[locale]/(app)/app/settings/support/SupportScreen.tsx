'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { SettingsCard } from '@/components/v3/settings/SettingsCard';
import { SettingsErrorModal, canRetry, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsWhyBand } from '@/components/v3/settings/SettingsInfoLink';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { useNewsletter } from '@/hooks/useNewsLetter';
import type { ConsentType } from '@/lib/services/newsletterService';
import type { BotAccount } from '@/lib/v3/botAccounts';
import { SETTINGS_LINKS } from '@/lib/v3/settingsLinks';
import { trackSettingsToggle, trackSettingsToggleRetry } from '@/lib/v3/umami';

/**
 * Accompagnement personnalisé — les mêmes réglages que l'ancienne page, en cartes :
 * - Messages privés Bluesky / Mastodon (`bluesky_dm`, `mastodon_dm`) : carte grisée sans compte du
 *   réseau lié, comme « Messages Privés Mastodon » dans la maquette ;
 * Les newsletters, dessinées ici dans la maquette, ont leur propre sous-page depuis le 22/09
 *   (NewslettersScreen).
 * Toggles optimistes : l'état revient en arrière si la route refuse, et le code est affiché.
 * L'étape « Suivre le compte » nomme le compte du bot et y mène (04/12), quand le serveur le connaît.
 */
function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-1 font-display text-label leading-[normal] text-on-bg-accent">
      {steps.map((step, index) => (
        <li key={index}>
          {`${index + 1}. `}
          {step}
        </li>
      ))}
    </ol>
  );
}

export function SupportScreen({
  hasBluesky,
  hasMastodon,
  blueskyBot = null,
  mastodonBot = null,
}: {
  hasBluesky: boolean;
  hasMastodon: boolean;
  blueskyBot?: BotAccount | null;
  mastodonBot?: BotAccount | null;
}) {
  const t = useTranslations('v3Settings.supportPage');
  const followStep = (network: 'blueskyDm' | 'mastodonDm', bot: BotAccount | null): ReactNode =>
    bot
      ? t.rich(`${network}.step2Account`, {
          account: bot.label,
          link: (chunks) => (
            <a
              href={bot.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
            >
              {chunks}
            </a>
          ),
        })
      : t(`${network}.step2`);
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
          footer={<Steps steps={[t('blueskyDm.step1'), followStep('blueskyDm', blueskyBot)]} />}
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
          footer={<Steps steps={[t('mastodonDm.step1'), followStep('mastodonDm', mastodonBot)]} />}
        >
          {t('mastodonDm.body')}
        </SettingsCard>


      </div>
      <SettingsWhyBand href={SETTINGS_LINKS.whyImportant} label={t('why')} />
      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}
