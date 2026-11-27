'use client';

import { ShieldCheck } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { SettingsCard } from '@/components/v3/settings/SettingsCard';
import { SettingsErrorModal, canRetry, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsExternalLink, SettingsWhyBand } from '@/components/v3/settings/SettingsInfoLink';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { useNewsletter } from '@/hooks/useNewsLetter';
import { SETTINGS_LINKS } from '@/lib/v3/settingsLinks';
import { trackSettingsToggle, trackSettingsToggleRetry, trackUmami } from '@/lib/v3/umami';

/**
 * Consentement CNRS — `research_participation`, la même clé que l'ancienne page
 * (POST /api/newsletter/request via useNewsletter.setConsent : optimiste, retour en arrière et code
 * d'erreur si la route refuse). « Laboratoire CNRS info » et « Pourquoi c'est important ? » : URL à
 * venir (settingsLinks.ts). Umami : leurs clics (même sans URL) et l'issue du toggle.
 */
export function ConsentScreen() {
  const t = useTranslations('v3Settings.consentPage');
  const { consents, isLoading, setConsent, loadError, reload } = useNewsletter();
  const [failure, setFailure] = useState<SettingsFailure | null>(null);
  // Les consentements illisibles (27/11) : la modale d'erreur, avec « Réessayer ».
  useEffect(() => {
    if (loadError) setFailure({ code: loadError, retry: canRetry(loadError) ? reload : undefined });
  }, [loadError, reload]);

  const change = async (next: boolean) => {
    const result = await setConsent('research_participation', next);
    trackSettingsToggle('research_participation', next, result);
    if (!result.ok) {
      setFailure({
        code: result.code,
        retry: () => {
          trackSettingsToggleRetry('research_participation');
          void change(next);
        },
      });
    }
  };

  const guarantees = [t('guarantees.anonymised'), t('guarantees.noMessages'), t('guarantees.structureOnly')];

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="flex flex-col gap-4 px-5 pb-8">
        <SettingsCard
          title={t('cardTitle')}
          checked={consents.research_participation === true}
          onCheckedChange={(next) => void change(next)}
          disabled={isLoading}
          footer={
            <div className="flex flex-col gap-5">
              <ul className="flex flex-col gap-3">
                {guarantees.map((guarantee) => (
                  <li key={guarantee} className="flex items-center gap-3 font-body text-label leading-[normal] font-medium text-on-bg-accent">
                    <ShieldCheck aria-hidden="true" focusable="false" size={18} className="shrink-0 text-brand" />
                    {guarantee}
                  </li>
                ))}
              </ul>
              <div className="flex justify-center">
                <SettingsExternalLink
                  href={SETTINGS_LINKS.cnrsLab}
                  onClick={() => trackUmami('settings_consent_cnrs_lab_click')}
                  className="rounded-tile bg-interactive px-4 py-2 font-display text-body leading-[normal] uppercase text-on-brand"
                >
                  {t('cnrsLab')}
                </SettingsExternalLink>
              </div>
            </div>
          }
        >
          {t('cardBody')}
        </SettingsCard>
      </div>
      <SettingsWhyBand
        href={SETTINGS_LINKS.whyImportant}
        label={t('why')}
        onClick={() => trackUmami('settings_consent_why_click')}
      />
      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}
