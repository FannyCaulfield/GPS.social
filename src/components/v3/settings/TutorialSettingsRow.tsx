'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { readTipsState, TIPS_CHANGE_EVENT, withTipsOff, withTipsOn, writeTipsState } from '@/lib/v3/tips';
import { trackUmami } from '@/lib/v3/umami';
import { SettingsRow } from './SettingsRow';

/**
 * « Tutoriel d'utilisation » (10/12 ) :
 * Réglages › Mes données, sous « Visibilité sur le graphe ». Allumé par défaut ; il lit et écrit la mémoire
 * des astuces sur l'appareil (`op.v3.tips`, rien en base, aucune route) : éteint, plus aucune astuce ;
 * rallumé, les astuces vues sont oubliées et reviennent, écran par écran. « Passer les astuces » d'une bulle
 * l'éteint aussi. Lu après le montage (désactivé jusque-là). Umami : `settings_tutorial_on` / `_off` (la
 * valeur posée sur l'appareil).
 */
export function TutorialSettingsRow() {
  const t = useTranslations('v3Settings.data');
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    const read = () => setOn(!readTipsState().off);
    read();
    window.addEventListener(TIPS_CHANGE_EVENT, read);
    return () => window.removeEventListener(TIPS_CHANGE_EVENT, read);
  }, []);

  return (
    <SettingsRow
      kind="switch"
      label={t('tutorial')}
      description={t('tutorialDescription')}
      checked={on === true}
      disabled={on === null}
      onCheckedChange={(next) => {
        writeTipsState(next ? withTipsOn() : withTipsOff(readTipsState()));
        setOn(next);
        trackUmami(next ? 'settings_tutorial_on' : 'settings_tutorial_off');
      }}
    />
  );
}
