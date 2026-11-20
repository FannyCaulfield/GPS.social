'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { usePathname, useRouter } from '@/i18n/navigation';
import { markIdentityNoticeSeen } from '@/lib/services/settingsService';
import { identityNoticeOpensOn, type IdentityNotice as IdentityNoticeData } from '@/lib/v3/memberIdentity';
import { V3_SETTINGS_IDENTITY_PATH } from '@/lib/v3/routes';

/**
 * « Un seul nom pour vos comptes » (29/10 ; migration 103) — prévenir une fois un membre
 * dont les comptes se rejoignent sous une identité : les membres déjà inscrits n'ont jamais lu la
 * phrase de la sheet de consentement feed. Non dessiné : dérivé de cette sheet (titre, texte, deux
 * boutons), avec l'aperçu de l'identité. Aucun événement Umami.
 */
export function IdentityNoticeContent({
  notice,
  onChoose,
  onKeep,
}: {
  notice: Pick<IdentityNoticeData, 'name' | 'avatarUrl'>;
  onChoose: () => void;
  onKeep: () => void;
}) {
  const t = useTranslations('v3App.identityNotice');
  const initial = notice.name.replace(/^@/, '').charAt(0).toUpperCase();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="font-display text-heading leading-[normal] text-title">{t('title')}</p>
        <div className="flex items-center gap-4">
          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-pill bg-avatar font-display text-avatar font-bold text-on-brand">
            {notice.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme AccountAvatar.
              <img src={notice.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
            ) : (
              <span aria-hidden="true">{initial}</span>
            )}
          </span>
          <span className="min-w-0 truncate font-body text-body leading-[normal] font-medium text-title">{notice.name}</span>
        </div>
        <p className="font-body text-body leading-copy text-default">{t('body')}</p>
        <p className="font-body text-caption leading-copy text-subtle">{t('details')}</p>
      </div>
      <div className="flex flex-col gap-3">
        <PrimaryButton fullWidth onClick={onChoose}>
          {t('choose')}
        </PrimaryButton>
        <SecondaryButton fullWidth onClick={onKeep}>
          {t('keep')}
        </SecondaryButton>
      </div>
    </div>
  );
}

/**
 * La sheet, posée par le layout de l'app quand `identityNoticeFor` la doit (jamais vue, au moins
 * deux comptes liés, pas « séparément »). Pas avant la sheet d'information du partage des posts
 * (elle vient alors à la visite suivante), ni sur Mon nom et ma photo (au prochain onglet). Toute fermeture la
 * note vue (`POST /api/users/identity { noticeSeen }`) ; un échec de cette écriture n'affiche rien :
 * elle reviendra à la visite suivante.
 */
export function IdentityNotice({ notice }: { notice: IdentityNoticeData }) {
  const t = useTranslations('v3App.identityNotice');
  const pathname = usePathname();
  const router = useRouter();
  const [closed, setClosed] = useState(false);
  // La sheet d'information du partage des posts passe d'abord (layout, toutes les pages, 131).
  const open = !closed && identityNoticeOpensOn(pathname, V3_SETTINGS_IDENTITY_PATH, notice.feedConsentSeen);

  const close = () => {
    if (closed) return;
    setClosed(true);
    void markIdentityNoticeSeen();
  };

  return (
    <BottomSheet open={open} onOpenChange={(next) => (next ? undefined : close())} label={t('title')}>
      <IdentityNoticeContent
        notice={notice}
        onChoose={() => {
          close();
          router.push(V3_SETTINGS_IDENTITY_PATH);
        }}
        onKeep={close}
      />
    </BottomSheet>
  );
}
