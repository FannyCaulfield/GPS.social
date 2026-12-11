'use client';

import clsx from 'clsx';
import { GearSix, Graph, Megaphone, UsersFour, type Icon } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { APP_TABS, tabForPath, type AppTab } from '@/lib/v3/appTabs';
import { tipAnchor } from '@/lib/v3/tips';

/**
 * NavTab — barre d'onglets en bas de l'app v3. Figma kJkLML7HU3it5iJ2aT2yQP : composant 1:1420,
 * une variante par onglet actif (1:1421 Communautés, 1:1449 Relations, 1:1435 Feeds,
 * 1:1463 Réglages), dessinée en dark ; instance light 1:9444.
 *
 * - 4 onglets de 100px, 60px de haut, espacés de 4px ; liseré haut ; icônes Phosphor 32px
 *   (Graph, UsersFour, Megaphone, GearSix), les mêmes que la maquette.
 * - Actif : fond --color-brand, libellé et icône en --color-text-nav-active (blanc en light,
 *   violet clair en dark). Inactif : --color-text-on-bg.
 * - Conçus ici, non dessinés : hover (voile --color-interactive à 8 %), focus-visible, safe-area
 *   basse. La pastille de notification de la maquette (ellipse masquée) n'est pas reprise.
 * - L'onglet actif se déduit de l'URL (usePathname) ; `active` le force (galerie /dev/components).
 * - `retracted` : rentrée vers le bas au défilement (Feeds, Relations ; AppScrollShell). Glissée
 *   (`translate`), jamais `display: none` ni `visibility` : elle reste atteignable au clavier, et
 *   `onFocus` la fait revenir. Hauteur fixe de 85px + zone sûre, reprise par `--v3-nav-space`
 *   (globals.css) : la changer ici demande de la changer là.
 * - Les onglets Feeds et Relations portent le repère des astuces « Ici, vos feeds » et « Ici, vos relations »
 *   (tutoriel, 11/12).
 */

const ICONS: Record<AppTab, Icon> = { map: Graph, network: UsersFour, feed: Megaphone, settings: GearSix };

export function NavTab({
  active,
  retracted = false,
  onFocus,
  className,
}: {
  active?: AppTab | null;
  retracted?: boolean;
  onFocus?: () => void;
  className?: string;
}) {
  const t = useTranslations('v3App.nav');
  const pathname = usePathname();
  const current = active === undefined ? tabForPath(pathname) : active;

  return (
    <nav
      aria-label={t('label')}
      onFocus={onFocus}
      className={clsx(
        'border-t border-nav bg-nav pb-[env(safe-area-inset-bottom)] transition-transform duration-200 ease-out motion-reduce:transition-none',
        retracted && 'translate-y-full',
        className,
      )}
    >
      <ul className="mx-auto flex w-full max-w-[412px] items-center justify-between gap-1 py-3">
        {APP_TABS.map(({ id, href }) => {
          const TabIcon = ICONS[id];
          const isActive = id === current;
          return (
            <li key={id} className="flex-1">
              <Link
                href={href}
                aria-current={isActive ? 'page' : undefined}
                {...tipAnchor(id === 'feed' ? 'feed_here' : id === 'network' ? 'relations_here' : null)}
                className={clsx(
                  'flex h-15 flex-col items-center justify-center gap-1 rounded-field',
                  'font-body text-micro leading-flat font-medium whitespace-nowrap',
                  'transition-colors duration-150 motion-reduce:transition-none',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
                  isActive ? 'bg-brand text-nav-active' : 'text-on-bg hover:bg-interactive/8',
                )}
              >
                <TabIcon aria-hidden="true" focusable="false" size={32} className="shrink-0" />
                {t(id)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
