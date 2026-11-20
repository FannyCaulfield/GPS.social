import clsx from 'clsx';
import type { ReactNode } from 'react';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';

/**
 * Titre d'un onglet de l'app v3 (« Mes relations », « Réglages ») — Fragment Mono, --color-brand.
 * La maquette le dessine en 28px (--text-headline) ; jugé trop gros le 29/09 (il prend trop de
 * place à l'écran) : 20px sur un petit téléphone, 24px à la taille de la maquette et au-delà
 * (`fluid`, sur la hauteur d'écran, bornes en tokens).
 * `as="p"` : le titre « Réglages » du cadre desktop au-dessus d'une sous-page, qui a son propre h1 (DK8).
 * `size="desktop"` : la taille d'un titre de page desktop (--text-desktop-title, 36px, D10 ; DK8).
 */
const TITLE_SIZE = fluid(20, 24, { min: 'var(--text-cta)', max: 'var(--text-app-title)' });

export function AppScreenTitle({
  children,
  className,
  as: Tag = 'h1',
  size = 'fluid',
}: {
  children: ReactNode;
  className?: string;
  as?: 'h1' | 'p';
  size?: 'fluid' | 'desktop';
}) {
  return (
    <Tag
      style={size === 'fluid' ? { fontSize: TITLE_SIZE } : undefined}
      className={clsx('font-display leading-[normal] text-brand', size === 'desktop' && 'text-desktop-title', className)}
    >
      {children}
    </Tag>
  );
}
