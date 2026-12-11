'use client';

import clsx from 'clsx';
import Image from 'next/image';
import { GearSix, Graph, Heart, MagnifyingGlass, Megaphone, UsersFour, type Icon } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { DesktopRailAbout } from '@/components/v3/about/DesktopRailAbout';
import { InviteRailEntry } from '@/components/v3/invite/InviteEntries';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { SurveyRailEntry } from '@/components/v3/survey/SurveyEntries';
import { Link, usePathname } from '@/i18n/navigation';
import { DESKTOP_TABS, desktopRailEntry, isDonatePath, type DesktopTab } from '@/lib/v3/appTabs';
import { homePanelShowsFiche } from '@/lib/v3/desktop';
import { tipAnchor } from '@/lib/v3/tips';
import { DONATE_EVENTS } from '@/lib/v3/donate';
import { V3_APP_COMMUNITY_PATH, V3_APP_DONATE_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard.
import logoDark from '@/../public/v3/logo/gps-social-header-dark.svg';
import logoLight from '@/../public/v3/logo/gps-social-header-light.svg';

/**
 * La barre latérale de l'app desktop (DK1, à partir de 1024px) — esquisse D2 v2 « Rail de
 * navigation » `134:8980` (fichier des maquettes, section `124:7408`), non dessinée.
 *
 * - 88px de large, verre sombre (`--color-rail`, flou `--blur-rail`), liseré droit ; en light, un
 *   verre clair déduit.
 * - Le logo de l'en-tête (composant Logo `93:6934`, 72px), qui mène à l'accueil.
 * - Cinq entrées de 84 × 62 (72 dans l'esquisse ; 84 depuis « Communautés », 83px en 12px, 13/11),
 *   espacées de 12px, rayon 12 : icône Phosphor 28px (Graph, Megaphone —
 *   celle de Feeds sur la NavTab —, UsersFour, MagnifyingGlass, GearSix), libellé en `text-micro`
 *   (12px ; l'esquisse dit 11px, sans token).
 * - **Accueil et Feed** (09/11) : la même page, l'accueil ; Accueil replie le panneau (la carte
 *   seule), Feed le déplie (le feed, ou celui de la communauté choisie) ; Feed n'est allumé que quand
 *   le panneau montre un feed — la fiche d'une communauté laisse Accueil allumé (13/11)
 *   (`desktopRailEntry`). Le logo fait comme Accueil.
 *   Active : fond `--color-brand`, texte `--color-text-on-brand` (blanc, comme l'esquisse).
 *   Inactive : `--color-text-nav-active` en dark (#dcd4ff, l'esquisse), le texte du fond en light.
 * - Cachée sous le seuil (`desktop:flex`) : la NavTab y reste. Hover et focus conçus ici.
 * - Umami : `rail_home_click`, `rail_feed_click` (09/11) ; les autres entrées et le logo : le
 *   pageview, comme la NavTab.
 * - **En bas, « À propos »** (10/11 ; esquisse F1 `173:8909`) : une entrée de la même forme, qui
 *   ouvre sa carte contre la barre (`DesktopRailAbout`).
 * - **Au-dessus, « Soutenir »** (le don, 10/11 ; esquisse F1 `173:9615`, icône Phosphor `Heart`) :
 *   une entrée de la même forme vers la page « Soutenir GPS.social » (dans le panneau), allumée sur elle ;
 *   un filet la sépare des cinq du haut (F1). Umami : `rail_donate_click`.
 * - **« Mon avis »** (l'avis des beta testeurs, 13/11 ; sur la beta seulement, non dessinée, icône
 *   Phosphor `ChatCircleText`) : au-dessus de « Soutenir », vers `/app/avis` (`SurveyRailEntry`).
 */
const ICONS: Record<DesktopTab, Icon> = { home: Graph, feed: Megaphone, network: UsersFour, search: MagnifyingGlass, settings: GearSix };
/** « Feed » sur la barre ; la NavTab garde « Feeds ». */
/** « Communautés » pour l'entrée de la carte, comme la NavTab (13/11). */
const LABEL_KEYS: Record<DesktopTab, string> = { home: 'map', feed: 'railFeed', network: 'network', search: 'search', settings: 'settings' };

/** Une entrée de la barre (84 × 62) : allumée (fond de la marque) ou au repos. « À propos » la reprend. */
function railEntryClasses(isActive: boolean) {
  return clsx(
    'flex h-[62px] w-[84px] flex-col items-center justify-start gap-1 rounded-field pt-2',
    'font-body text-micro leading-[normal] whitespace-nowrap',
    'transition-colors duration-150 motion-reduce:transition-none',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
    isActive ? 'bg-brand text-on-brand' : 'text-on-bg hover:bg-interactive/8 [[data-theme=dark]_&]:text-nav-active',
  );
}

export function DesktopRail({ active, className }: { active?: DesktopTab | null; className?: string }) {
  const t = useTranslations('v3App.nav');
  const tHeader = useTranslations('v3App.header');
  const pathname = usePathname();
  const { collapsed, setCollapsed, selection, feedOpen, listShown, resetView } = useHomePanel();
  // La fiche d'une communauté à l'écran : Accueil reste allumé (13/11, « Feed = un feed affiché »).
  const ficheShown = homePanelShowsFiche({ selection, feedOpen, listShown });
  const current = active === undefined ? desktopRailEntry(pathname, collapsed, ficheShown) : active;
  const donateActive = active === undefined && isDonatePath(pathname);
  // Accueil (et le logo) : la carte seule ; Feed : le panneau déplié. Les autres pages le déplient d'elles-mêmes.
  // Umami (09/11) : `rail_home_click`, `rail_feed_click` — les deux entrées qui ne changent pas
  // de page (le panneau s'ouvre ou se replie) ; le logo et les autres entrées : le pageview.
  // Toute entrée (et le logo) remet la vue à zéro (13/11, « A ») : carte à la vue d'ensemble, plus de
  // communauté choisie, de fiche, de carte de profil, de « @ », de modale ; le lien change l'adresse.
  // « Soutenir » et « Mon avis » (17/11 : ils ne s'ouvraient que depuis Communauté) : comme les autres
  // entrées — la vue d'avant part (communauté, fiche, carte de profil, « @ ») et le panneau se déplie
  // sur leur page, d'où que l'on vienne.
  const onPanelEntry = () => {
    resetView();
    setCollapsed(false);
  };
  const onEntry = (id: DesktopTab, from: 'logo' | 'entry' = 'entry') => {
    resetView();
    if (id === 'home') {
      if (from === 'entry') trackUmami('rail_home_click');
      setCollapsed(true);
    } else if (id === 'feed') {
      trackUmami('rail_feed_click');
      setCollapsed(false);
    }
  };

  return (
    <nav
      aria-label={t('label')}
      className={clsx(
        // Huit entrées depuis « Inviter » (10/12), neuf avec « Mon avis » sur la beta : ≈ 765 / 840 px de haut ; une fenêtre plus basse fait défiler
        // la barre plutôt que de couper « À propos » (la carte « À propos » est en portail, rien n'est rogné).
        'hidden h-full w-[88px] shrink-0 flex-col items-center overflow-y-auto scrollbar-fine border-r border-rail bg-rail backdrop-blur-rail desktop:flex',
        className,
      )}
    >
      <Link
        href={V3_APP_COMMUNITY_PATH}
        aria-label={tHeader('home')}
        onClick={() => onEntry('home', 'logo')}
        className="mt-5 block w-[72px] rounded-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
      >
        <Image src={logoLight.src} alt="" width={72} height={30} loading="eager" className="block h-auto w-full [[data-theme=dark]_&]:hidden" />
        <Image src={logoDark.src} alt="" width={72} height={30} loading="eager" className="hidden h-auto w-full [[data-theme=dark]_&]:block" />
      </Link>
      <ul className="mt-[60px] flex flex-col gap-3">
        {DESKTOP_TABS.map(({ id, href }) => {
          const TabIcon = ICONS[id];
          const isActive = id === current;
          return (
            <li key={id}>
              <Link
                href={href}
                onClick={() => onEntry(id)}
                aria-current={isActive ? 'page' : undefined}
                {...tipAnchor(id === 'network' ? 'relations_here' : null)}
                className={railEntryClasses(isActive)}
              >
                <TabIcon aria-hidden="true" focusable="false" size={28} className="shrink-0" />
                {t(LABEL_KEYS[id])}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto flex flex-col items-center gap-3 pt-3 pb-5">
        <div aria-hidden="true" className="w-12 border-t border-rail" />
        {/* L'avis des beta testeurs (13/11), sur la beta seulement : à côté de « Soutenir ». */}
        <SurveyRailEntry entryClassName={railEntryClasses} onOpen={onPanelEntry} />
        {/* Inviter son réseau (10/12, esquisse F2) : la sheet de l'invitation, au-dessus de « Soutenir ». */}
        <InviteRailEntry entryClassName={railEntryClasses} />
        <Link
          href={V3_APP_DONATE_PATH}
          onClick={() => {
            trackUmami(DONATE_EVENTS.rail);
            onPanelEntry();
          }}
          aria-current={donateActive ? 'page' : undefined}
          className={railEntryClasses(donateActive)}
        >
          <Heart aria-hidden="true" focusable="false" size={28} className="shrink-0" />
          {t('donate')}
        </Link>
        <DesktopRailAbout entryClassName={railEntryClasses} />
      </div>
    </nav>
  );
}
