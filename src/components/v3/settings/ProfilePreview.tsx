'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { SupporterTag } from '@/components/v3/donate/SupporterTag';
import { CommunityTag, SubCommunityTag } from '@/components/v3/relations/CommunityTag';
import type { ProfileCommunityPreview } from '@/lib/v3/memberIdentity';

/**
 * Comme les autres membres me voient (non dessiné) : la photo, le nom et — 10/11 — les
 * étiquettes de communauté et de sous-communauté de ma carte de profil (`CommunityTag`,
 * `SubCommunityTag`, les mêmes que `ProfileSheet`) ; pas visible sur le graphe : « Votre communauté
 * n'est pas affichée… » à leur place ; `community` null : rien (pas de nœud X, ou visibilité pas
 * encore lue). Le badge « Soutien » (133, 13/11) quand je suis dans la liste des donateurs, comme sur
 * ma carte de profil. Réglages › Mon nom et ma photo (`IdentityChoices`, photo de 56px, `hiddenHint` : où se
 * change la visibilité) et Mes données, sous « Visibilité sur le graphe » (photo de 40px).
 */
export function ProfilePreview({
  name,
  avatarUrl,
  community,
  size = 'lg',
  hiddenHint = false,
  supporter = false,
}: {
  name: string;
  avatarUrl: string | null;
  community: ProfileCommunityPreview | null;
  size?: 'md' | 'lg';
  /** Ajoute à la ligne « pas affichée » le chemin vers « Visibilité sur le graphe ». */
  hiddenHint?: boolean;
  /** Le badge « Soutien » (133) : je suis dans la liste des membres qui ont donné. */
  supporter?: boolean;
}) {
  const t = useTranslations('v3Settings.identityPage');
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase();
  return (
    <div className={clsx('flex items-center', size === 'lg' ? 'gap-4' : 'gap-3')}>
      <span
        className={clsx(
          'flex shrink-0 items-center justify-center overflow-hidden rounded-pill bg-avatar font-display text-avatar font-bold text-on-brand',
          size === 'lg' ? 'size-14' : 'size-10',
        )}
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme AccountAvatar.
          <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
        ) : (
          <span aria-hidden="true">{initial}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-body text-body leading-[normal] font-medium text-on-bg">{name}</span>
        {community?.state === 'shown' || supporter ? (
          <span className="flex flex-wrap items-center gap-2 py-0.5">
            {community?.state === 'shown' ? (
              <>
                <CommunityTag community={community.community} />
                {/* Sur la carte de profil, l'étiquette est posée sur une sheet blanche (`text-strong`) ; ici,
                    sur le fond de la page, qui suit le thème : le texte de la page. */}
                <SubCommunityTag community={community.community} sub={community.sub} className="text-on-bg!" />
              </>
            ) : null}
            {supporter ? <SupporterTag /> : null}
          </span>
        ) : null}
        {community?.state === 'hidden' ? (
          <span className="font-body text-caption leading-copy font-medium text-on-bg">
            {t('communityHidden')} {hiddenHint ? `${t('communityHiddenWhere')} ` : ''}
            {t('communityHiddenRelations')}
          </span>
        ) : null}
        <span className="font-body text-caption leading-[normal] font-medium text-on-bg-muted">{t('previewCaption')}</span>
      </span>
    </div>
  );
}
