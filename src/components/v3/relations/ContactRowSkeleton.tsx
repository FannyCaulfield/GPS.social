import clsx from 'clsx';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';

/**
 * Ligne de chargement — NON DESSINÉE (cas 12, esquisse 141:2 : un cercle, deux barres qui
 * raccourcissent). Mêmes dimensions que ContactRow (80px, anneau de
 * 44 à 56px) : la liste ne saute pas à l'arrivée des données. Décorative : l'annonce du chargement est
 * portée par la liste (aria-busy + texte sr-only).
 * Couleur : celle du squelette de la landing (LandingStats) — le texte courant à 20 %, lisible
 * sur le fond light comme dark (--color-surface-soft disparaissait sur le fond light).
 */
/** Même anneau que ContactAvatar (`md`, fluide). */
const AVATAR = fluid(44, 56);
const NAME_WIDTHS = ['w-36', 'w-32', 'w-28', 'w-24'] as const;

export function ContactRowSkeleton({ index = 0, backdrop = 'page' }: { index?: number; backdrop?: 'page' | 'surface' }) {
  // `surface` : dans une sheet ou la carte de profil (la liste des relations en commun, 16/11), où le
  // texte de page ne se voit pas en dark (la sheet y est claire).
  return (
    <div aria-hidden="true" className={clsx('flex min-h-20 items-center gap-4 px-6 py-3', backdrop === 'page' ? 'text-on-bg' : 'text-title')}>
      <span style={{ width: AVATAR, height: AVATAR }} className="shrink-0 animate-pulse rounded-pill bg-current opacity-20 motion-reduce:animate-none" />
      <span className="flex flex-1 flex-col gap-2">
        <span className={clsx('h-4 animate-pulse rounded-tag bg-current opacity-20 motion-reduce:animate-none', NAME_WIDTHS[index % NAME_WIDTHS.length])} />
        <span className="h-3 w-20 animate-pulse rounded-tag bg-current opacity-20 motion-reduce:animate-none" />
      </span>
    </div>
  );
}
