'use client';

import clsx from 'clsx';
import { Check } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { ProfilePreview } from '@/components/v3/settings/ProfilePreview';
import { SettingsNetworkIcon } from '@/components/v3/settings/SettingsNetworkIcon';
import { SettingsRow } from '@/components/v3/settings/SettingsRow';
import { SettingsSection } from '@/components/v3/settings/SettingsSection';
import { separateHasEffect, type IdentityChoiceAccount, type IdentitySettings, type ProfileCommunityPreview } from '@/lib/v3/memberIdentity';

/**
 * Réglages › Mon nom et ma photo (29/10 ; non dessiné, dérivé des lignes des Réglages) :
 * - l'aperçu : le nom et la photo sous lesquels la personne apparaît partout ; et (10/11) les
 *   étiquettes de communauté et de sous-communauté de sa carte de profil (`CommunityTag`,
 *   `SubCommunityTag`, les mêmes que `ProfileSheet`), liées à la visibilité sur le graphe : pas
 *   visible, « Votre communauté n'est pas affichée » à leur place ; sans communauté (pas de nœud X
 *   dans le graphe), rien ;
 * - « Nom affiché » : un choix parmi les noms (sinon identifiants) de ses comptes liés — on ne
 *   peut jamais inventer un nom ;
 * - « Photo » : un choix parmi les photos de ses comptes Bluesky et Mastodon liés ;
 * - « Afficher chaque post sous le nom de son compte » : ses posts gardent le nom et la photo du compte
 *   qui les a publiés ; la carte de profil montre toujours tous ses comptes (29/10). Montré seulement
 *   quand il change quelque chose (`separateHasEffect`, 17/12) ; sinon une phrase dit quand il
 *   comptera, et une valeur déjà enregistrée reste en base telle quelle.
 * Choix = boutons radio natifs (clavier, lecteurs d'écran), une ligne des Réglages chacun, coche à
 * droite. `pending` : un choix part, tout est grisé (`aria-busy`). Événements Umami : IdentityScreen.
 */
export function IdentityChoices({
  settings,
  community = null,
  supporter = false,
  pending = false,
  onChooseName,
  onChoosePhoto,
  onSeparateChange,
}: {
  settings: IdentitySettings;
  /** Ce que la carte de profil montre de sa communauté (page serveur) ; null : rien à montrer. */
  community?: ProfileCommunityPreview | null;
  /** Le badge « Soutien » de l'aperçu (133). */
  supporter?: boolean;
  pending?: boolean;
  onChooseName: (accountId: string) => void;
  onChoosePhoto: (accountId: string) => void;
  onSeparateChange: (separate: boolean) => void;
}) {
  const t = useTranslations('v3Settings.identityPage');
  const nameGroup = useId();
  const photoGroup = useId();
  const networkName = (choice: IdentityChoiceAccount) => t(`networkNames.${choice.network}`);

  return (
    <div className="flex flex-col gap-8" aria-busy={pending || undefined}>
      <div className="flex flex-col gap-4 px-6">
        <ProfilePreview name={settings.name} avatarUrl={settings.avatarUrl} community={community} supporter={supporter} hiddenHint />
        <p className="font-body text-body leading-copy text-on-bg">{t('intro')}</p>
      </div>

      <SettingsSection title={t('nameTitle')}>
        <fieldset disabled={pending} className="flex flex-col">
          <legend className="sr-only">{t('nameTitle')}</legend>
          {settings.nameChoices.map((choice) => (
            <ChoiceRow
              key={choice.id}
              group={nameGroup}
              checked={choice.id === settings.nameAccountId}
              disabled={pending}
              onChange={() => onChooseName(choice.id)}
              icon={<SettingsNetworkIcon id={choice.network} />}
              label={choice.label}
              description={choice.isHandle || !choice.identifier ? networkName(choice) : `${networkName(choice)} · ${choice.identifier}`}
            />
          ))}
        </fieldset>
        <p className="px-6 pt-3 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('nameHint')}</p>
      </SettingsSection>

      <SettingsSection title={t('photoTitle')}>
        {settings.photoChoices.length > 0 ? (
          <fieldset disabled={pending} className="flex flex-col">
            <legend className="sr-only">{t('photoTitle')}</legend>
            {settings.photoChoices.map((choice) => (
              <ChoiceRow
                key={choice.id}
                group={photoGroup}
                checked={choice.id === settings.photoAccountId}
                disabled={pending}
                onChange={() => onChoosePhoto(choice.id)}
                icon={
                  // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme AccountAvatar.
                  <img src={choice.avatarUrl ?? ''} alt="" referrerPolicy="no-referrer" className="size-10 rounded-pill object-cover" />
                }
                label={networkName(choice)}
                description={choice.identifier ?? undefined}
              />
            ))}
          </fieldset>
        ) : (
          <p className="px-6 py-2 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('photoNone')}</p>
        )}
      </SettingsSection>

      <SettingsSection title={t('accountsTitle')}>
        {separateHasEffect(settings) ? (
          <>
            <SettingsRow
              kind="switch"
              label={t('separate')}
              checked={settings.separate}
              disabled={pending}
              onCheckedChange={onSeparateChange}
            />
            <p className="px-6 pt-3 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('separateDescription')}</p>
          </>
        ) : (
          <p className="px-6 py-2 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('separateNoEffect')}</p>
        )}
        <p className="px-6 pt-3 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('linkedNote')}</p>
      </SettingsSection>
    </div>
  );
}

/** Une ligne de choix : bouton radio natif (masqué, focus visible sur la ligne), coche si choisie. */
function ChoiceRow({
  group,
  checked,
  disabled,
  onChange,
  icon,
  label,
  description,
}: {
  group: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
  icon: ReactNode;
  label: string;
  description?: string;
}) {
  return (
    <label
      className={clsx(
        'block cursor-pointer px-6 transition-colors duration-150 motion-reduce:transition-none',
        'hover:bg-interactive/8 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-interactive',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      <span className="flex items-center gap-4 border-b border-nav py-4">
        <input type="radio" name={group} checked={checked} onChange={onChange} className="sr-only" />
        <span aria-hidden="true" className="flex shrink-0 items-center justify-center text-on-bg">
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-display text-body leading-[normal] text-on-bg">{label}</span>
          {description ? (
            <span className="truncate font-body text-caption leading-[normal] font-medium text-on-bg-muted">{description}</span>
          ) : null}
        </span>
        {checked ? <Check aria-hidden="true" focusable="false" size={20} className="shrink-0 text-interactive" /> : null}
      </span>
    </label>
  );
}
