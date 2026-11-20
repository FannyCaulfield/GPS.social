'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { IdentityChoices } from '@/components/v3/settings/IdentityChoices';
import { SettingsErrorModal, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { useRouter } from '@/i18n/navigation';
import { saveIdentityChoice } from '@/lib/services/settingsService';
import type { IdentityChoiceChange, IdentitySettings, ProfileCommunityPreview } from '@/lib/v3/memberIdentity';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Réglages › Mon nom et ma photo (29/10 ; migration 102). Chaque choix part tout de suite
 * (`POST /api/users/identity`) ; l'écran attend la réponse (tout grisé, `aria-busy`) puis montre
 * l'identité relue, et vide le cache des pages (`router.refresh()`) pour que les autres écrans
 * suivent. Erreur : `SettingsErrorModal` (code, « Réessayer » si `retry`). `initial` null :
 * identité indisponible (aucun compte lié qui ait un nom, ou base sans 102).
 * Umami (30/10) : le choix enregistré (le réseau du compte choisi, jamais le nom ni la photo),
 * « séparément » on / off, l'échec (`field`, code) et « Réessayer ».
 */

/** Ce que mesure Umami d'un choix enregistré : le réseau du compte choisi, jamais son nom ni sa photo. */
function trackSaved(change: IdentityChoiceChange, settings: IdentitySettings | null) {
  if ('separate' in change) {
    trackUmami(change.separate ? 'settings_identity_separate_on' : 'settings_identity_separate_off');
    return;
  }
  const isName = 'nameAccountId' in change;
  const accountId = isName ? change.nameAccountId : change.photoAccountId;
  const choices = isName ? settings?.nameChoices : settings?.photoChoices;
  const network = choices?.find((choice) => choice.id === accountId)?.network;
  trackUmami(isName ? 'settings_identity_name_change' : 'settings_identity_photo_change', network ? { network } : undefined);
}

function changedField(change: IdentityChoiceChange): 'name' | 'photo' | 'separate' {
  return 'separate' in change ? 'separate' : 'nameAccountId' in change ? 'name' : 'photo';
}
export function IdentityScreen({
  initial,
  community = null,
  supporter = false,
}: {
  initial: IdentitySettings | null;
  community?: ProfileCommunityPreview | null;
  /** Le badge « Soutien » de l'aperçu (133). */
  supporter?: boolean;
}) {
  const t = useTranslations('v3Settings.identityPage');
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | null>(null);

  const save = async (change: IdentityChoiceChange) => {
    setPending(true);
    setSaved(false);
    const result = await saveIdentityChoice(change);
    setPending(false);
    if (!result.ok) {
      trackUmami('settings_identity_error', { field: changedField(change), code: result.code });
      setFailure({
        code: result.code,
        retry: () => {
          trackUmami('settings_identity_retry');
          void save(change);
        },
      });
      return;
    }
    trackSaved(change, result.data);
    setSettings(result.data);
    setSaved(true);
    router.refresh();
  };

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="pb-8">
        {settings ? (
          <IdentityChoices
            settings={settings}
            community={community}
            supporter={supporter}
            pending={pending}
            onChooseName={(accountId) => void save({ nameAccountId: accountId })}
            onChoosePhoto={(accountId) => void save({ photoAccountId: accountId })}
            onSeparateChange={(separate) => void save({ separate })}
          />
        ) : (
          <p className="px-6 font-body text-body leading-copy text-on-bg">{t('unavailable')}</p>
        )}
      </div>
      <p role="status" className="sr-only">
        {pending ? t('saving') : saved ? t('saved') : ''}
      </p>
      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}
