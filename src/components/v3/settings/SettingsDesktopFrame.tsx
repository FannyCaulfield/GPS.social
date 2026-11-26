'use client';

import clsx from 'clsx';
import { SignOut } from '@phosphor-icons/react';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { AppScreenTitle } from '@/components/v3/AppScreenTitle';
import { SettingsActiveSectionContext } from '@/components/v3/settings/SettingsSection';
import { ThemeToggle } from '@/components/v3/settings/ThemeToggle';
import { useSettingsLogout } from '@/components/v3/settings/useSettingsLogout';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { Link, usePathname } from '@/i18n/navigation';
import { scrollRootOf } from '@/lib/v3/scrollRoot';
import { V3_SETTINGS_BOOKMARKS_PATH, V3_SETTINGS_HISTORY_PATH } from '@/lib/v3/routes';
import {
  SETTINGS_NAV_EVENTS,
  SETTINGS_NAV_HISTORY_EVENT,
  isSettingsBookmarksPath,
  isSettingsHistoryPath,
  SETTINGS_NAV_BOOKMARKS_EVENT,
  SETTINGS_SECTIONS,
  SETTINGS_SECTION_PARAM,
  settingsPlace,
  settingsSectionFromParam,
  settingsSectionHref,
  type SettingsSectionKey,
} from '@/lib/v3/settingsDesktop';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Le titre de chaque entrée = celui de sa section sur mobile (mêmes clés, mêmes textes), sauf
 * « Réseaux et archives », qui réunit Mes réseaux et Mes archives (06/11).
 */
const SECTION_TITLE_KEYS: Record<SettingsSectionKey, 'desktopNavNetworks' | 'data.title' | 'account.title' | 'about.title'> = {
  networks: 'desktopNavNetworks',
  data: 'data.title',
  account: 'account.title',
  about: 'about.title',
};

const NAV_ITEM_CLASSES = clsx(
  'relative flex h-11 w-full items-center rounded-field px-4 text-left font-body text-body leading-[normal]',
  'transition-colors duration-150 motion-reduce:transition-none',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
);

/**
 * Le menu de gauche des Réglages desktop (esquisse D10 `146:10258`) : une entrée par section du
 * mobile, 220 × 44, texte à 16px du bord ; l'entrée choisie sur un fond clair, avec une barre rose
 * de 3 × 24 à gauche. Chaque entrée est un lien vers sa section (`?section=`) : sur la page, elle
 * remplace la section affichée (sans entrée d'historique) ; d'une sous-page, elle y ramène.
 * En bas, séparé, « Me déconnecter » (06/11 ; non dessiné) : le geste de la ligne de Mon
 * compte (`useSettingsLogout`), au ton de « Supprimer mon compte » ; sans `onLogout`, pas d'entrée.
 */
export function SettingsDesktopNavList({
  active,
  historyActive = false,
  bookmarksActive = false,
  replace = false,
  onLogout,
  loggingOut = false,
}: {
  active: SettingsSectionKey | null;
  /** « Votre historique » ouvert : son entrée est allumée, pas celle de Mes données. */
  historyActive?: boolean;
  /** « Mes signets » ouvert (26/11) : son entrée est allumée, pas celle de Mes données. */
  bookmarksActive?: boolean;
  replace?: boolean;
  onLogout?: () => void;
  loggingOut?: boolean;
}) {
  const t = useTranslations('v3Settings');
  // Sous « Mes données », d'où s'ouvre la sous-page (13/11).
  const historyItem = (
    <li key="history">
      <Link
        href={V3_SETTINGS_HISTORY_PATH}
        scroll={false}
        aria-current={historyActive ? 'page' : undefined}
        onClick={() => {
          if (!historyActive) trackUmami(SETTINGS_NAV_HISTORY_EVENT);
        }}
        className={clsx(
          NAV_ITEM_CLASSES,
          historyActive ? 'bg-surface-soft font-medium text-on-bg' : 'text-on-bg-muted hover:bg-interactive/8 hover:text-on-bg',
        )}
      >
        {historyActive ? <span aria-hidden="true" className="absolute top-2.5 left-0 h-6 w-[3px] rounded-pill bg-brand" /> : null}
        {t('data.history')}
      </Link>
    </li>
  );
  // Sous « Mon historique », la même forme (26/11).
  const bookmarksItem = (
    <li key="bookmarks">
      <Link
        href={V3_SETTINGS_BOOKMARKS_PATH}
        scroll={false}
        aria-current={bookmarksActive ? 'page' : undefined}
        onClick={() => {
          if (!bookmarksActive) trackUmami(SETTINGS_NAV_BOOKMARKS_EVENT);
        }}
        className={clsx(
          NAV_ITEM_CLASSES,
          bookmarksActive ? 'bg-surface-soft font-medium text-on-bg' : 'text-on-bg-muted hover:bg-interactive/8 hover:text-on-bg',
        )}
      >
        {bookmarksActive ? <span aria-hidden="true" className="absolute top-2.5 left-0 h-6 w-[3px] rounded-pill bg-brand" /> : null}
        {t('data.bookmarks')}
      </Link>
    </li>
  );
  return (
    <ul className="flex flex-col gap-1">
      {SETTINGS_SECTIONS.flatMap((section) => {
        const isActive = !historyActive && !bookmarksActive && section === active;
        const item = (
          <li key={section}>
            <Link
              href={settingsSectionHref(section)}
              replace={replace}
              scroll={false}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => {
                if (!isActive) trackUmami(SETTINGS_NAV_EVENTS[section]);
              }}
              className={clsx(
                NAV_ITEM_CLASSES,
                isActive ? 'bg-surface-soft font-medium text-on-bg' : 'text-on-bg-muted hover:bg-interactive/8 hover:text-on-bg',
              )}
            >
              {isActive ? <span aria-hidden="true" className="absolute top-2.5 left-0 h-6 w-[3px] rounded-pill bg-brand" /> : null}
              {t(SECTION_TITLE_KEYS[section])}
            </Link>
          </li>
        );
        return section === 'data' ? [item, historyItem, bookmarksItem] : [item];
      })}
      {onLogout ? (
        <li className="mt-3 border-t border-nav pt-3">
          <button
            type="button"
            disabled={loggingOut}
            onClick={onLogout}
            className={clsx(NAV_ITEM_CLASSES, 'gap-3 font-medium text-brand hover:bg-interactive/8 disabled:opacity-50')}
          >
            <SignOut aria-hidden="true" focusable="false" size={20} className="shrink-0" />
            {t('account.logout')}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * Le cadre des Réglages desktop (DK8, esquisse D10 `146:10221`), posé par `settings/layout.tsx`
 * autour de la page principale et des sous-pages. **Sous le seuil, il ne rend rien de plus** : ses
 * deux boîtes sont en `display: contents`, le titre et le menu cachés, et toutes les sections
 * restent affichées (elles ne se cachent qu'en `desktop:`) — la page est celle d'aujourd'hui.
 *
 * À partir de 1024px (`desktop:`, en CSS : la mise en page tient avant l'hydratation) : `<main>`
 * s'élargit (`data-desktop-wide`, AppScrollShell), une grille à deux colonnes — le menu (220px, collé
 * en haut, « Me déconnecter » en bas) et le contenu ; au-dessus, le titre (36px, D10) et le thème. **Sur la page principale,
 * seule la section choisie s'affiche** (06/11), en carte : celle de `?section=`, Mes réseaux
 * sans choix ; changer de section remet le contenu en haut. Une sous-page s'ouvre dans la zone de
 * contenu, avec son retour, et l'entrée de sa section reste allumée.
 */
export function SettingsDesktopFrame({ children }: { children: ReactNode }) {
  const t = useTranslations('v3Settings');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const place = settingsPlace(pathname);
  const isMain = place?.kind === 'main';
  const active = isMain ? settingsSectionFromParam(searchParams?.get(SETTINGS_SECTION_PARAM)) : place?.kind === 'sub' ? place.section : null;
  const isDesktop = useIsDesktop();
  const navRef = useRef<HTMLElement>(null);
  const { data: session } = useSession();
  const { loggingOut, logout } = useSettingsLogout(session?.user?.id);

  // Une autre section : le contenu repart du haut (au-dessus du seuil seulement).
  useEffect(() => {
    if (!isDesktop || !isMain) return;
    scrollRootOf(navRef.current)?.scrollTo({ top: 0 });
  }, [isDesktop, isMain, active]);

  return (
    <div
      data-desktop-wide=""
      className="contents desktop:mx-auto desktop:grid desktop:w-full desktop:max-w-[1352px] desktop:grid-cols-[220px_minmax(0,1fr)] desktop:content-start desktop:gap-x-10 desktop:px-16 desktop:pt-10"
    >
      <header className="hidden items-center gap-12 pb-9 desktop:col-span-2 desktop:flex">
        {/* Sur une sous-page, son propre en-tête porte le titre de la page (h1). */}
        <AppScreenTitle as={isMain ? 'h1' : 'p'} size="desktop">
          {t('title')}
        </AppScreenTitle>
        <ThemeToggle />
      </header>
      <nav ref={navRef} aria-label={t('desktopNav')} className="hidden desktop:sticky desktop:top-6 desktop:block desktop:self-start">
        <SettingsDesktopNavList active={active} historyActive={isSettingsHistoryPath(pathname)} bookmarksActive={isSettingsBookmarksPath(pathname)} replace={isMain} onLogout={() => void logout()} loggingOut={loggingOut} />
      </nav>
      <div className="contents desktop:flex desktop:w-full desktop:max-w-[560px] desktop:min-w-0 desktop:flex-col">
        <SettingsActiveSectionContext.Provider value={isMain ? active : null}>{children}</SettingsActiveSectionContext.Provider>
      </div>
    </div>
  );
}
