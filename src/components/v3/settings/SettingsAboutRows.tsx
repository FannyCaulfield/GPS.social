'use client';

import { Heart, Lightbulb } from '@phosphor-icons/react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AboutHosting } from '@/components/v3/about/AboutHosting';
import { InviteSettingsRow } from '@/components/v3/invite/InviteEntries';
import { ABOUT_ICONS } from '@/components/v3/about/AboutRailCard';
import { SupportSheet, type SupportSheetProps } from '@/components/v3/SupportSheet';
import { ABOUT_EVENTS, ABOUT_LINKS, ABOUT_TARGETS } from '@/lib/v3/about';
import { DONATE_EVENTS } from '@/lib/v3/donate';
import { V3_APP_DONATE_PATH, V3_APP_HOWTO_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
import { SettingsRow } from './SettingsRow';

/**
 * Le contenu de la section « À propos » des Réglages (10/11 ; esquisse M1 `174:9023`) — en
 * bas de la page sur mobile, une entrée du menu de gauche sur desktop. Les cinq liens de
 * `ABOUT_LINKS` en lignes de Réglages (confidentialité et code source dans un nouvel onglet, flèche
 * oblique ; mentions légales et historique des versions en sous-page ; « Contacter l'équipe » ouvre la SupportSheet), puis,
 * centrés et en petit, le logo du CNRS, le texte d'hébergement, l'année et la version. Le même
 * contenu que la carte de la barre desktop (`AboutRailCard`).
 *
 * En tête de la section (esquisse M1 : « Soutenir GPS.social », chantier Don, 10/11) : la ligne vers
 * la page du don (`V3_APP_DONATE_PATH`), cœur Phosphor `Heart` ; Umami `settings_donate_click`. Au-dessus
 * (10/12, esquisse F1) : « Inviter mon réseau », qui ouvre la
 * sheet de l'invitation (`InviteSettingsRow`). Dessous : « Comment ça
 * marche », la page `V3_APP_HOWTO_PATH` ; Umami `settings_howto_open`.
 *
 * Umami : `settings_about_<lien>_click` ; le contact compte aussi `support_open`.
 * `sendSupport` : remplaçable pour la vitrine /dev/components (aucun vrai envoi).
 */
export function SettingsAboutRows({ sendSupport }: { sendSupport?: SupportSheetProps['send'] } = {}) {
  const t = useTranslations('v3About');
  const tDonate = useTranslations('v3Donate');
  const tHowto = useTranslations('v3Howto');
  const { data: session } = useSession();
  const [supportOpen, setSupportOpen] = useState(false);

  return (
    <>
      <InviteSettingsRow />
      <SettingsRow
        kind="link"
        href={V3_APP_HOWTO_PATH}
        icon={<Lightbulb size={24} />}
        label={tHowto('settingsRow')}
        description={tHowto('settingsRowDescription')}
        onClick={() => trackUmami('settings_howto_open')}
      />
      <SettingsRow
        kind="link"
        href={V3_APP_DONATE_PATH}
        icon={<Heart size={24} />}
        label={tDonate('settingsRow')}
        onClick={() => trackUmami(DONATE_EVENTS.settings)}
      />
      {ABOUT_LINKS.map((link) => {
        const target = ABOUT_TARGETS[link];
        const LinkIcon = ABOUT_ICONS[link];
        const icon = <LinkIcon size={24} />;
        const label = t(`links.${link}`);
        const track = () => trackUmami(ABOUT_EVENTS.settings[link]);
        if (target.kind === 'contact') {
          return (
            <SettingsRow
              key={link}
              kind="button"
              icon={icon}
              label={label}
              chevron
              onClick={() => {
                track();
                trackUmami('support_open');
                setSupportOpen(true);
              }}
            />
          );
        }
        if (target.kind === 'page') return <SettingsRow key={link} kind="link" href={target.href} icon={icon} label={label} onClick={track} />;
        return <SettingsRow key={link} kind="newTab" href={target.href} newTabLabel={t('newTab')} icon={icon} label={label} onClick={track} />;
      })}
      <AboutHosting variant="block" className="px-6 pt-6" />
      <SupportSheet open={supportOpen} onOpenChange={setSupportOpen} origin="contact" defaultEmail={session?.user?.email} send={sendSupport} />
    </>
  );
}
