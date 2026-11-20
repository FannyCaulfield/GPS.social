'use client';

import clsx from 'clsx';
import Image from 'next/image';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { V3_APP_PATH, V3_APP_SEARCH_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard.
import logoDark from '@/../public/v3/logo/gps-social-header-dark.svg';
import logoLight from '@/../public/v3/logo/gps-social-header-light.svg';

/**
 * En-tête de l'app v3 — Figma « Header+status bar » (composant 1:4104, copie lisible 51:7611 ;
 * instances 51:12295 / 51:9413 sur Relations) : logo à gauche, bouton loupe à droite, 55px de
 * haut, marge de 24px. La maquette le pose sur Communautés, Relations et Feeds ; les Réglages
 * ont leur propre en-tête (titre + sélecteur de thème).
 *
 * Logo : composant « Logo » 51:4573 exporté depuis 51:7622 (dark), fond de canvas retiré ; la
 * variante light est dérivée (blanc → --color-interactive #5257f9, comme Logo/White-logo). Plus
 * petit que celui de la landing et sans halo.
 * Loupe — Figma « BtnRecherche » 93:8184 : 54×54, rayon 8, icône MagnifyingGlass 32px rose.
 * - « Par défaut » (93:8185) : bordure violette ; un lien vers /app/search, qui émet `search_open`.
 * - « active » (93:8188), sur l'écran de recherche (`onSearchPress`) : bordure rose, fond
 *   --color-search-active. Un tap remet le curseur dans le champ (13/10) : ni navigation,
 *   ni événement.
 * Hover et focus-visible conçus ici, non dessinés.
 * « (MÀJ du 03/11/2025) » (`updatedAt`) : la date du calcul du graphe (graph.versions, migration
 * 071), sur les écrans de la carte seulement, comme la maquette (« C — Vue clusters » 93:9757 ;
 * 14/10). La maquette ne l'écrit qu'en dark (invisible en light) : affichée dans les deux
 * thèmes, à la couleur atténuée du texte.
 * « Version bêta » (`beta`, 10/11) : sur les écrans de la carte seulement, au-dessus de la date
 * (`MapBetaTag`).
 * Desktop (à partir de 1024px, DK1) : caché (`desktop:hidden`) — la barre latérale porte le logo et
 * la Recherche ; la date et « Version bêta » passent sur la carte (`MapUpdatedAt`, `MapBetaTag`).
 */
const SEARCH_CLASSES = clsx(
  'flex size-[54px] items-center justify-center rounded-tile border-control text-brand',
  'transition-colors duration-150 motion-reduce:transition-none',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
);

export function AppHeader({
  className,
  onSearchPress,
  updatedAt,
  beta = false,
  homeHref = V3_APP_PATH,
  onSearchOpen,
}: {
  className?: string;
  /** Écrans de la carte : « Version bêta » à droite du logo, au-dessus de la date (10/11). */
  beta?: boolean;
  /** Date ISO du calcul du graphe : « (MÀJ du …) » à droite du logo. Absente : rien. */
  updatedAt?: string | null;
  /** Écran de recherche : la loupe est en variante « active » et appelle ceci au lieu de naviguer. */
  onSearchPress?: () => void;
  /** Où mène le logo : l'app ; la Landing sur `/discover` (sans compte). */
  homeHref?: string;
  /**
   * `/discover` (16/11) : la loupe « Par défaut » ouvre la recherche de la page (communautés,
   * sous-communautés, personnes morales) au lieu de mener à /app/search.
   */
  onSearchOpen?: () => void;
}) {
  const t = useTranslations('v3App.header');

  return (
    <header className={clsx('flex h-[55px] shrink-0 items-center justify-between px-6 desktop:hidden', className)}>
      <div className="flex min-w-0 items-end gap-3">
        <Link
          href={homeHref}
          aria-label={t('home')}
          className="shrink-0 rounded-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          <Image src={logoLight.src} alt="" width={120} height={50} loading="eager" className="block [[data-theme=dark]_&]:hidden" />
          <Image src={logoDark.src} alt="" width={120} height={50} loading="eager" className="hidden [[data-theme=dark]_&]:block" />
        </Link>
        {/* Empilées pour ne rien prendre en largeur (à 320px, la date touche déjà la loupe). */}
        <div className="flex min-w-0 flex-col items-start gap-1 pb-1.5">
          {beta ? <MapBetaTag /> : null}
          <MapUpdatedAt updatedAt={updatedAt} />
        </div>
      </div>
      {onSearchPress ? (
        <button type="button" onClick={onSearchPress} aria-label={t('searchFocus')} className={clsx(SEARCH_CLASSES, 'border-brand bg-search-active')}>
          <MagnifyingGlass aria-hidden="true" focusable="false" size={32} />
        </button>
      ) : onSearchOpen ? (
        <button type="button" onClick={onSearchOpen} aria-label={t('search')} className={clsx(SEARCH_CLASSES, 'border-interactive hover:bg-interactive/8')}>
          <MagnifyingGlass aria-hidden="true" focusable="false" size={32} />
        </button>
      ) : (
        <Link
          href={V3_APP_SEARCH_PATH}
          aria-label={t('search')}
          onClick={() => trackUmami('search_open')}
          className={clsx(SEARCH_CLASSES, 'border-interactive hover:bg-interactive/8')}
        >
          <MagnifyingGlass aria-hidden="true" focusable="false" size={32} />
        </Link>
      )}
    </header>
  );
}

/**
 * L'en-tête posé sur la carte (mobile ; caché à partir de 1024px comme l'en-tête) : un fond sous lui
 * pour que le logo, « Version bêta », la date et la loupe se lisent quand une bulle passe dessous
 * (12/11). Le fond de la page
 * (`--color-bg`, clair et sombre) à 60 %, et un léger flou (8px, choix de la session : le texte se lit
 * même sur le nom d'une bulle, la carte se devine encore). Le fond prend toute la largeur du canevas,
 * l'en-tête reste dans la colonne de 412px ; la bande ne prend pas les gestes (la carte les reçoit),
 * le logo et la loupe les reprennent.
 */
export function AppHeaderOverMap({
  updatedAt,
  className,
  homeHref,
  onSearchOpen,
}: {
  updatedAt?: string | null;
  className?: string;
  homeHref?: string;
  onSearchOpen?: () => void;
}) {
  return (
    <div className={clsx('pointer-events-none absolute inset-x-0 top-0 z-10 bg-page/60 backdrop-blur-sm desktop:hidden', className)}>
      <AppHeader beta updatedAt={updatedAt} homeHref={homeHref} onSearchOpen={onSearchOpen} className="mx-auto max-w-[412px] [&>*]:pointer-events-auto" />
    </div>
  );
}

/**
 * « (MÀJ du 03/11/2025) » : la date du calcul du graphe, à droite du logo sur mobile ; sur desktop
 * (DK1), l'en-tête disparaît et la date passe en haut à gauche de la carte (`MapScreen`, esquisse
 * D2 v2 : 20px des bords). Absente ou illisible : rien.
 */
export function MapUpdatedAt({ updatedAt, className }: { updatedAt?: string | null; className?: string }) {
  const t = useTranslations('v3App.header');
  const format = useFormatter();
  const updated = updatedAt ? new Date(updatedAt) : null;
  if (!updated || Number.isNaN(updated.getTime())) return null;
  return (
    <p className={clsx('font-display text-micro leading-[normal] whitespace-nowrap text-on-bg-subtle', className)}>
      {t('updatedAt', {
        date: format.dateTime(updated, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }),
      })}
    </p>
  );
}

/**
 * « Version bêta » (10/11, réunion) : une étiquette discrète en haut à gauche de la carte, non
 * cliquable — sur mobile dans l'en-tête posé sur la carte (au-dessus de la date), sur desktop sur la
 * ligne de la date. La pilule des noms d'échelle de la carte (`MapControls`, échelle non choisie) :
 * aucun style neuf, clair et sombre.
 */
export function MapBetaTag({ className }: { className?: string }) {
  const t = useTranslations('v3App.header');
  return (
    <span
      className={clsx(
        'inline-block rounded-pill border border-map-control bg-map-label px-2 py-[3px] font-display text-micro leading-[normal] whitespace-nowrap text-on-map-label',
        className,
      )}
    >
      {t('beta')}
    </span>
  );
}
