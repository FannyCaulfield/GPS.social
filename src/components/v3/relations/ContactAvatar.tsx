'use client';

import { Compass } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useState, type CSSProperties } from 'react';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { NO_COMMUNITY_RING } from '@/lib/v3/communities';

/**
 * Avatar d'un contact — Figma « ContactRelation » 51:5778 : anneau de 56px, bordure de 2px à la
 * couleur de la communauté, photo de 48px — fluides sur la hauteur d'écran (44 / 36px sur un petit
 * téléphone, 30/09 : place rendue au nom) ; carte de profil (51:5711) : anneau de 80px, bordure
 * de 3px, photo de 68px. Sans photo : l'initiale sur un fond teinté (voir `initialFill`). Sans
 * communauté : anneau neutre (--color-interactive à 30 %, non dessiné).
 * <img> et non next/image : l'URL vient de n'importe quelle instance. Décoratif : le nom est écrit
 * à côté.
 * Image qui ne charge pas (13/10 : beaucoup de photos de profil X ont disparu de leur adresse) :
 * l'initiale, comme sans photo — jamais l'icône d'image cassée du navigateur. Une image déjà en
 * échec avant que React n'écoute (`complete` sans largeur) est vue au montage.
 *
 * `gpsLabel` : badge « via GPS.social » — boussole blanche sur une pastille --color-brand de 20px en
 * bas à droite, détourée du fond de page (30/09 : proposition A, ce qui prend le moins de
 * place ; dérivé du badge « connecté » d'AccountAvatar). Le libellé est lu par les lecteurs d'écran
 * (le reste de l'avatar est décoratif).
 */
const GPS_BADGE_CUTOUT: CSSProperties = { boxShadow: '0 0 0 2px var(--color-bg)' };
const MD_RING = fluid(44, 56);
const MD_PHOTO = fluid(36, 48);
const FLUID_STYLES: Record<'md' | 'lg', { ring?: CSSProperties; photo?: CSSProperties }> = {
  md: { ring: { width: MD_RING, height: MD_RING }, photo: { width: MD_PHOTO, height: MD_PHOTO } },
  lg: {},
};

const SIZES = {
  md: { ring: 'border-2', photo: '', initial: 'text-body' },
  lg: { ring: 'size-20 border-3', photo: 'size-[68px]', initial: 'text-heading' },
} as const;

export function ContactAvatar({
  name,
  avatarUrl,
  community,
  size = 'md',
  gpsLabel,
  backdrop = 'page',
}: {
  name: string;
  avatarUrl: string | null;
  community: number | null;
  size?: keyof typeof SIZES;
  /** Présent : badge « via GPS.social » sur l'avatar, avec ce libellé pour les lecteurs d'écran. */
  gpsLabel?: string;
  /** `surface` dans une sheet (blanche en dark) : l'initiale prend --color-text-title. */
  backdrop?: 'page' | 'surface';
}) {
  const style = useCommunities().style(community);
  const ring = style?.ring ?? NO_COMMUNITY_RING;
  // Initiale (proposition C retenue le 01/10) : fond teinté à la couleur de la communauté (12 %, celui
  // des pastilles de « Communautés de vos followers »), violet à 30 % sans communauté ; lettre de la
  // couleur du texte du fond qui porte l'avatar. Avant : lettre --color-text-title partout, violet
  // foncé sur fond sombre — illisible en dark (campagne e2e du 30/09).
  const initialFill = clsx(style?.chip ?? 'bg-interactive-soft', backdrop === 'page' ? 'text-on-bg' : 'text-title');
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase();
  const s = SIZES[size];
  // L'adresse en échec, pas un booléen : une ligne réutilisée pour un autre contact réessaie.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photoUrl = avatarUrl && avatarUrl !== failedUrl ? avatarUrl : null;

  const avatar = (
    <span aria-hidden="true" style={FLUID_STYLES[size].ring} className={clsx('flex shrink-0 items-center justify-center rounded-pill', s.ring, ring)}>
      {photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, voir plus haut.
        <img
          ref={(node) => {
            if (node?.complete && node.naturalWidth === 0) setFailedUrl(photoUrl);
          }}
          src={photoUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(photoUrl)}
          style={FLUID_STYLES[size].photo}
          className={clsx('rounded-pill object-cover', s.photo)}
        />
      ) : (
        <span style={FLUID_STYLES[size].photo} className={clsx('flex items-center justify-center rounded-pill font-display', initialFill, s.photo, s.initial)}>
          {initial}
        </span>
      )}
    </span>
  );
  if (!gpsLabel) return avatar;

  return (
    <span className="relative shrink-0">
      {avatar}
      <span style={GPS_BADGE_CUTOUT} className="absolute right-0 bottom-0 flex size-5 items-center justify-center rounded-pill bg-brand text-on-brand">
        <Compass aria-hidden="true" focusable="false" size={14} weight="bold" />
        <span className="sr-only">{gpsLabel}</span>
      </span>
    </span>
  );
}
