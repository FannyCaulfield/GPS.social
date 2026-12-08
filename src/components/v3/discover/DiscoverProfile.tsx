'use client';

import clsx from 'clsx';
import { ArrowRight, X } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import type { ErrorCode } from '@/lib/client-errors';
import type { DiscoverProfile, DiscoverProfileResponse } from '@/lib/types/discover';
import { apiRequest } from '@/lib/v3/apiRequest';
import { DISCOVER_API } from '@/lib/v3/discover';
import { trackUmami } from '@/lib/v3/umami';

/** Ce que la page sait déjà de la personne (un nom de la carte, un compte influent, une organisation trouvée). */
export type DiscoverProfileTarget = {
  key: string;
  name: string;
  avatarUrl: string | null;
  community: number | null;
  from: 'map' | 'sheet' | 'search';
};

type ProfileState = { status: 'loading' } | { status: 'ready'; profile: DiscoverProfile } | { status: 'error'; code: ErrorCode };

/**
 * La carte de profil sans compte (`/discover`, 16/11) : **le nom, la photo, la communauté (et la
 * sous-communauté), les icônes des réseaux où la personne est — sans ses pseudos** (rien qu'un aspirateur
 * puisse relier d'un réseau à l'autre ; `GET /api/discover/profile`, 144) ; puis « Rejoindre pour
 * découvrir → », vers le choix du réseau. Jamais : relations en commun, suivi, dernier post.
 *
 * Ce que la page sait déjà (nom, photo, communauté) s'affiche tout de suite ; la route complète. Une
 * lecture en échec : l'erreur dans la carte, avec son code, « Réessayer » sauf pour un 429 par adresse.
 * Non dessinée : dérivée de la carte de profil de l'app (avatar, nom, étiquette de communauté).
 */
export function DiscoverProfileCard({
  target,
  onClose,
  onJoin,
  onOpenCommunity,
  preview,
  tone = 'sheet',
}: {
  target: DiscoverProfileTarget;
  onClose: () => void;
  onJoin: () => void;
  /**
   * L'étiquette de la communauté (ou le nom de la sous-communauté) touchée : sa fiche, et la carte qui la
   * montre à son échelle, en dézoomant (16/11). Absent (vitrine) : des étiquettes inertes.
   */
  onOpenCommunity?: (community: number, sub: string | null) => void;
  /** Vitrine (`/dev/components`) : la réponse de la route, sans l'appeler. */
  preview?: DiscoverProfile;
  /** `panel` (desktop) : sur le verre du panneau, les couleurs du texte sur le fond, comme l'app ; `sheet` : celles de la sheet. */
  tone?: 'sheet' | 'panel';
}) {
  const t = useTranslations('v3Discover.profile');
  const communities = useCommunities();
  const [state, setState] = useState<ProfileState>(preview ? { status: 'ready', profile: preview } : { status: 'loading' });
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (preview) return;
    let cancelled = false;
    setState({ status: 'loading' });
    void apiRequest<DiscoverProfileResponse>(DISCOVER_API.profile(target.key), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        trackUmami('discover_profile_error', { code: result.code });
        setState({ status: 'error', code: result.code });
        return;
      }
      setState({ status: 'ready', profile: result.data.profile });
    });
    return () => {
      cancelled = true;
    };
  }, [target.key, reads, preview]);

  const profile = state.status === 'ready' ? state.profile : null;
  const name = profile?.name ?? target.name;
  const community = profile?.community ?? target.community;
  const communityName = communities.name(community);
  const subName = profile?.sub ? communities.subName(profile.sub) : null;
  const style = communities.style(community);
  const onPanel = tone === 'panel';
  const strong = onPanel ? 'text-on-bg' : 'text-title';
  const muted = onPanel ? 'text-on-bg-muted' : 'text-subtle';

  return (
    <div className="relative flex flex-col items-center gap-4 pt-2 pb-2 text-center" aria-busy={state.status === 'loading'}>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        className={clsx('absolute top-0 right-0 rounded-pill p-2 focus-visible:outline-2 focus-visible:outline-interactive', onPanel ? 'text-on-bg hover:bg-interactive/8' : 'text-default hover:bg-interactive-faint')}
      >
        <X aria-hidden="true" focusable="false" size={22} />
      </button>
      <ContactAvatar name={name} avatarUrl={profile?.avatarUrl ?? target.avatarUrl} community={community} size="lg" backdrop={onPanel ? 'page' : 'surface'} />
      <h2 className={clsx('max-w-full font-display text-heading leading-[normal] break-words', strong)}>
        {name}
        {/* Le badge d'une personne morale (08/12), dans le flux du titre comme sur la carte de profil de l'app. */}
        {profile?.badge ? (
          <>
            {'\u00a0'}
            <MemberBadge badge={profile.badge} name={name} source="discover" size="md" className="align-middle" />
          </>
        ) : null}
      </h2>
      {communityName ? (
        <p className="flex flex-wrap items-center justify-center gap-2">
          {onOpenCommunity && community !== null ? (
            <button
              type="button"
              onClick={() => onOpenCommunity(community, null)}
              aria-label={t('openCommunity', { name: communityName })}
              className={clsx('rounded-pill px-3 py-1 font-body text-label leading-[normal] font-medium transition-opacity duration-150 hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none', style?.tag)}
            >
              {communityName}
            </button>
          ) : (
            <span className={clsx('rounded-pill px-3 py-1 font-body text-label leading-[normal] font-medium', style?.tag)}>{communityName}</span>
          )}
          {subName && onOpenCommunity && community !== null && profile?.sub ? (
            <button
              type="button"
              onClick={() => onOpenCommunity(community, profile.sub)}
              aria-label={t('openCommunity', { name: subName })}
              className={clsx('rounded-tile font-body text-caption leading-[normal] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive', muted)}
            >
              {subName}
            </button>
          ) : subName ? (
            <span className={clsx('font-body text-caption leading-[normal]', muted)}>{subName}</span>
          ) : null}
        </p>
      ) : null}
      {profile && profile.networks.length > 0 ? (
        <div className="flex flex-col items-center gap-1">
          <span className={clsx('font-body text-micro leading-[normal]', muted)}>{t('networks')}</span>
          <NetworkBadges networks={profile.networks} />
        </div>
      ) : null}
      {state.status === 'error' ? (
        <div className="w-full">
          <MapErrorPanel
            inline
            publicPage
            code={state.code}
            onRetry={() => {
              trackUmami('discover_profile_retry');
              setReads((value) => value + 1);
            }}
          />
        </div>
      ) : null}
      <p className={clsx('font-body text-caption leading-copy', muted)}>{t('teaser')}</p>
      <PrimaryButton
        fullWidth
        onClick={() => {
          trackUmami('discover_profile_join_click');
          onJoin();
        }}
      >
        {t('join')}
        <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
      </PrimaryButton>
    </div>
  );
}
