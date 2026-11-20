'use client';

import clsx from 'clsx';
import { Moon, SunDim } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useV3Theme } from '@/components/v3/ThemeRoot';
import type { V3Theme } from '@/lib/v3/theme';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Sélecteur dark / light de l'en-tête des Réglages — Figma « Theme Toggle » (36:8570 / 36:11766) :
 * deux segments (lune, soleil), l'actif sur --color-brand. Branché sur ThemeRoot : le choix
 * s'applique à tout le front v3 et reste gardé sur l'appareil (src/lib/v3/theme.ts).
 * Deux boutons `aria-pressed` ; avant le montage (thème inconnu), aucun n'est pressé.
 * Umami : `settings_theme_change` quand le thème change (pas au clic sur le segment actif).
 */
const OPTIONS: ReadonlyArray<{ value: V3Theme; Icon: typeof Moon }> = [
  { value: 'dark', Icon: Moon },
  { value: 'light', Icon: SunDim },
];

export function ThemeToggle({
  className,
  onThemeChange,
}: {
  className?: string;
  /** Ce qui est compté quand le thème change ; absent : `settings_theme_change` (les Réglages). `/discover` : le sien. */
  onThemeChange?: (theme: V3Theme) => void;
}) {
  const t = useTranslations('v3Settings.theme');
  const { theme, setTheme } = useV3Theme();

  return (
    <div role="group" aria-label={t('label')} className={clsx('flex shrink-0 rounded-modal bg-surface-soft', className)}>
      {OPTIONS.map(({ value, Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={t(value)}
            onClick={() => {
              if (value !== theme) {
                if (onThemeChange) onThemeChange(value);
                else trackUmami('settings_theme_change', { theme: value });
              }
              setTheme(value);
            }}
            className={clsx(
              'flex items-center justify-center rounded-card px-3 py-2',
              'transition-colors duration-150 motion-reduce:transition-none',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
              active ? 'bg-brand text-on-brand' : 'text-interactive hover:bg-interactive/8',
            )}
          >
            <Icon aria-hidden="true" focusable="false" size={20} />
          </button>
        );
      })}
    </div>
  );
}
