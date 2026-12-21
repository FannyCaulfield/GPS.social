'use client';

import { useTranslations } from 'next-intl';
import { useMapExpert } from '@/hooks/useMapExpert';
import { writeMapExpert } from '@/lib/v3/mapExpert';
import { trackUmami } from '@/lib/v3/umami';
import { SettingsRow } from './SettingsRow';

/**
 * « Carte en mode expert » (réunion du 17/12 ; Fanny, 18/12) : Réglages › Mes données, juste sous
 * « Tutoriel d'utilisation ». Éteint par défaut ; gardé sur l'appareil (`op.v3.mapExpert`, rien en base,
 * aucune route) ; la carte suit tout de suite (desktop : elle est dans le layout). Lu après le montage
 * (désactivé jusque-là). Umami : `settings_map_expert_on` / `_off` (la valeur posée sur l'appareil).
 */
export function MapExpertSettingsRow() {
  const t = useTranslations('v3Settings.data');
  const on = useMapExpert();

  return (
    <SettingsRow
      kind="switch"
      label={t('mapExpert')}
      description={t('mapExpertDescription')}
      checked={on === true}
      disabled={on === null}
      onCheckedChange={(next) => {
        writeMapExpert(next);
        trackUmami(next ? 'settings_map_expert_on' : 'settings_map_expert_off');
      }}
    />
  );
}
