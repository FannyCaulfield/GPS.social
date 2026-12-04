'use client';

import clsx from 'clsx';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FeedScreen, type FeedReconnectTargets } from '@/app/[locale]/(app)/app/feed/FeedScreen';
import { CommunityPanelFiche, useCommunityCard, useCommunitySubCommunities } from '@/components/v3/community/CommunitySheet';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { PanelBackLink } from '@/components/v3/relations/ProfileSheet';
import type { FicheBack } from '@/lib/v3/ficheBack';
import { HOME_PANEL_COMPACT_MAX_H, homePanelCompact, homePanelOverMap } from '@/lib/v3/desktop';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import type { LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import { SCROLL_ROOT_ATTRIBUTE, scrollRootOf } from '@/lib/v3/scrollRoot';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Le panneau flottant desktop (DK1, puis DK5 : posé par le layout de `/app` autour de `<main>`, sur
 * les pages qui s'affichent par-dessus la carte du layout — l'accueil, Relations, la Recherche) —
 * à l'origine le panneau de l'accueil desktop (DK1, à partir de 1024px ; esquisse D2 v2 « Panneau en
 * verre dépoli » `134:9011`) : par-dessus la carte, à droite, 440px de large, 16px des bords, coins
 * de 24px, verre sombre dépoli (`--color-panel`, flou `--blur-panel`, ombre `--shadow-panel`) ; en
 * light, un verre clair déduit.
 *
 * Il contient le feed d'aujourd'hui, tel quel (`FeedScreen`, `FeedTabs`, cartes de post) dans sa
 * colonne de 412px, ouvert sur « Mes abonnements » — le Global quand il est vide ou sans
 * consentement, comme la route le fait déjà —, ou sur la communauté de `?community=` (un lien vers
 * `/app/feed?community=` mène ici sur desktop). Les posts gardent le dessin du mobile, cartes claires
 * sur le verre foncé, en light comme en dark (06/11).
 *
 * **La zone qui défile du panneau est `<main>`** (DK5 ; avant, le panneau avait la sienne) : il porte
 * `data-v3-scroll-root` (capsule de temps, profondeur, position gardée par F12, « Revenir en haut »,
 * suite des listes le retrouvent par `scrollRootOf`) et le contexte de défilement d'`AppScrollShell`
 * (les pastilles et les en-têtes collés partent au défilement vers le bas, comme sur mobile).
 *
 * **Mobile inchangé** : sous le seuil, le cadre n'est que deux `display: contents` (rien de dessiné,
 * `<main>` à sa place d'avant), et le contenu de l'accueil n'est monté qu'au-dessus (`useIsDesktop`,
 * faux au rendu serveur et à l'hydratation) — sur un téléphone, rien n'est lu, rien n'est compté.
 *
 * **Le chevron** (05/11 ; non dessiné) : une languette en verre collée au bord gauche du
 * panneau, à mi-hauteur ; un clic replie le panneau vers la droite (il glisse hors de l'écran, la
 * languette reste au bord, chevron vers la gauche), un autre le déplie. Replié, le feed reste monté
 * (sa liste et sa position sont gardées) mais inerte ; la carte reprend toute la largeur
 * (`useHomePanel`, lu par `CommunityMap`) sans bouger d'elle-même. Umami : `home_feed_collapse`,
 * `home_feed_expand` (05/11).
 *
 * **La communauté choisie** (DK2, esquisses D2 v2 `134:8316` et D3 v2 `134:9213`) : une bulle cliquée,
 * une pastille du feed, un lien (`?community=`, `&sub=`) — en haut, la fiche teintée
 * (`CommunityPanelFiche`), puis les pastilles du feed, celle de la communauté allumée, puis son feed
 * (celui de sa communauté pour une sous-communauté). La fiche partie au défilement, sa barre réduite
 * (`CommunityPanelBar`) reste collée en haut avec les pastilles. ✕ (fiche ou barre) et Échap retirent
 * la communauté (`community_sheet_close`) ; Mes abonnements ou Global aussi, en un geste
 * (05/11 ; `feed_tab_*_click`). Rien ne bloque la carte.
 *
 * **Le « @ »** (DK2) : la carte pose sa liste dans l'emplacement du panneau (`setSlot`, un portail) ;
 * tant qu'elle y est, le feed est caché et inerte (`covered`), monté (liste et position gardées).
 */
export function HomePanelFrame({
  active,
  profileInPanel,
  onHome = false,
  children,
}: {
  active: boolean;
  profileInPanel: boolean;
  /** L'accueil (son feed, sa fiche) — pas Relations ni la Recherche. */
  onHome?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('v3App.homePanel');
  const isDesktop = useIsDesktop();
  const { collapsed, setCollapsed, setSlot, setProfileSlot, profile, selection, feedOpen, listShown, covered } = useHomePanel();
  const profileOpen = profile !== null;
  const panelId = useId();
  const Chevron = collapsed ? CaretLeft : CaretRight;
  // La structure ne change jamais d'une page à l'autre (`<main>` reste le même élément : son écouteur
  // de défilement tient) ; seules les classes changent. Sous le seuil et hors du panneau, les deux
  // enveloppes sont en `display: contents` : la mise en page est celle d'avant DK5.
  const shown = active && isDesktop;
  // La fiche seule (09/11 ; la carte doit rester visible) :
  // le panneau prend la hauteur de son contenu, plafonnée à la hauteur de l'écran (au-delà, `<main>`
  // défile) — en CSS seulement. Pleine hauteur dès qu'autre chose s'y affiche : le feed, une carte de
  // profil (son emplacement couvre tout le panneau), la liste du « @ », la mosaïque.
  const compact = shown && homePanelCompact({ selection, feedOpen, listShown, profileOpen, covered });
  // Le feed d'une communauté (09/11) : sans fond, ses posts posés sur la carte.
  const overMap = shown && homePanelOverMap({ onHome, selection, feedOpen, listShown, profileOpen, covered });

  // Échap ferme d'abord la carte de profil du panneau (DK3 ; DK5 : aussi sur Relations) — sauf quand
  // une sheet est ouverte par-dessus (elle se ferme d'abord). La fiche (l'accueil) et la modale de
  // Relations attendent qu'il n'y ait plus de carte de profil.
  useEffect(() => {
    if (!shown || !profile) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      profile.close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shown, profile]);

  return (
    <div
      className={clsx(
        'contents',
        active &&
          clsx(
            'desktop:absolute desktop:top-4 desktop:right-4 desktop:z-20 desktop:flex desktop:w-[440px] wide:w-[500px] wide:[--v3-panel-column:472px] desktop:flex-col desktop:transition-transform desktop:duration-200 desktop:ease-out motion-reduce:transition-none',
            compact ? HOME_PANEL_COMPACT_MAX_H : 'desktop:bottom-4',
            collapsed && 'desktop:translate-x-[456px] wide:translate-x-[516px]',
          ),
      )}
    >
      {shown ? (
        <button
          type="button"
          onClick={() => {
            trackUmami(collapsed ? 'home_feed_expand' : 'home_feed_collapse');
            setCollapsed(!collapsed);
          }}
          aria-expanded={!collapsed}
          aria-controls={panelId}
          aria-label={collapsed ? t('expand') : t('collapse')}
          className={clsx(
            'absolute top-1/2 -left-6 flex h-14 w-6 -translate-y-1/2 items-center justify-center rounded-l-field border border-r-0 border-panel bg-panel text-on-bg backdrop-blur-panel',
            'transition-colors duration-150 hover:bg-interactive/8 motion-reduce:transition-none',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
          )}
        >
          <Chevron aria-hidden="true" focusable="false" size={16} weight="bold" />
        </button>
      ) : null}
      <div
        id={panelId}
        {...(shown ? { 'data-v3-panel': '' } : {})}
        inert={shown && collapsed}
        className={clsx(
          'contents',
          active &&
            'desktop:relative desktop:isolate desktop:flex desktop:w-full desktop:flex-col desktop:overflow-hidden desktop:rounded-panel',
          active && !overMap && 'desktop:border desktop:border-panel desktop:shadow-panel',
          active && (compact ? 'desktop:min-h-0 desktop:flex-initial' : 'desktop:h-full'),
        )}
        {...(compact ? { 'data-panel-compact': '' } : {})}
      >
        {/* Le verre dépoli sur un fond à part, pas sur un parent de `<main>` : un `backdrop-filter`
            enfermerait dans le panneau ce que la page pose en `position: fixed` (l'overlay de
            position de `/app`, plein écran). */}
        {shown && !overMap ? <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-panel backdrop-blur-panel" /> : null}
        {children}
        {/* Le « @ » de la carte (DK2) : sa liste en haut, ou sa barre baissée en bas du panneau. */}
        {shown ? (
          <div
            ref={setSlot}
            inert={profileOpen}
            className={clsx('pointer-events-none absolute inset-0 z-30 flex flex-col gap-2 p-2 [&>*]:pointer-events-auto', profileOpen && 'invisible')}
          />
        ) : null}
        {/* La carte de profil (DK3, D6 `139:9147`) : en haut du panneau, son retour au-dessus ; elle défile seule. */}
        {shown && profileInPanel ? (
          <div
            ref={setProfileSlot}
            {...{ [SCROLL_ROOT_ATTRIBUTE]: '' }}
            className={clsx('scrollbar-fine absolute inset-0 z-40 overflow-y-auto px-4 pt-4 pb-4', !profileOpen && 'hidden')}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * Le contenu du panneau sur l'accueil desktop (posé par `MapScreen`, monté au-dessus du seuil
 * seulement) : la fiche de la communauté choisie, puis le feed et sa sheet de consentement. Il défile
 * avec `<main>`, la zone qui défile du panneau (son contexte de défilement : `AppScrollShell`).
 */
export function HomePanelContent({
  linked,
  reconnect,
  fromSearch = false,
}: {
  linked: LinkedFeedNetworks;
  reconnect: FeedReconnectTargets;
  /** L'adresse d'arrivée porte `&from=search` : la fiche ouverte compte `from: search`. */
  fromSearch?: boolean;
}) {
  const isDesktop = useIsDesktop();
  const { selection, select, profile, listShown, ficheBack, goBackFromFiche, feedOpen, showCommunityFeed, resetToken } = useHomePanel();
  const backLabel = useFicheBackLabel(ficheBack);

  // La fiche de la communauté choisie (desktop seulement) et ce qu'en lit la route de la fiche.
  const chosen = isDesktop ? selection : null;
  // La vue Liste en mosaïque (DK10, L3) : la fiche de la communauté est au centre de la mosaïque, le
  // panneau ne garde que son feed ; celle d'une sous-communauté (une pilule de la fiche) reste ici.
  const ficheInList = listShown && chosen !== null && !chosen.sub;
  // Le feed détaché de la fiche (09/11, sur une remarque du design) : une communauté choisie montre
  // sa fiche seule ; « Voir le feed de <nom> → » ouvre son feed, sous une barre (« ← » vers la fiche, ✕).
  // Le feed de la communauté reste monté sous la fiche, caché : il s'ouvre aussitôt, et ✕ rend le feed
  // d'avant sur le post qu'on y lisait (DK2).
  // Le même calcul que `homePanelShowsFiche` (la barre latérale : Accueil allumé, fiche à l'écran ; 13/11).
  const ficheShown = chosen !== null && !ficheInList && !feedOpen;
  const communityFeedShown = chosen !== null && !ficheInList && feedOpen;
  const { card, reload } = useCommunityCard(chosen);
  const subCommunities = useCommunitySubCommunities(chosen && !chosen.sub ? chosen.community : null);
  const closeFiche = useCallback(() => {
    if (!selection) return;
    trackUmami('community_sheet_close', { community: selection.community, ...(selection.sub ? { sub: selection.sub } : {}) });
    select(null);
  }, [selection, select]);

  // Passer de la fiche au feed (et retour) : le haut de ce qui s'affiche.
  const panelRef = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => {
    const root = scrollRootOf(panelRef.current);
    if (root) root.scrollTop = 0;
  }, []);
  const openFeed = useCallback(() => {
    if (!chosen) return;
    trackUmami('community_feed_click', { community: chosen.community, from: 'panel' });
    // Son adresse (`&feed=1`, 04/12) : un rechargement, un lien copié ou le retour d'une autre page le rouvrent.
    showCommunityFeed(true);
    toTop();
  }, [chosen, showCommunityFeed, toTop]);
  const backToFiche = useCallback(() => {
    trackUmami('community_back_to_fiche_click');
    showCommunityFeed(false);
    toTop();
  }, [showCommunityFeed, toTop]);
  const ficheKey = chosen ? `${chosen.community}:${chosen.sub ?? ''}` : null;
  const communities = useCommunities();
  const ficheLabel = chosen ? (chosen.sub ? (communities.subName(chosen.sub) ?? null) : communities.name(chosen.community)) : null;

  // Échap retire la communauté — une carte de profil ouverte se ferme d'abord (`HomePanelFrame`), une
  // sheet ouverte par-dessus aussi.
  useEffect(() => {
    if (!chosen || ficheInList) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (profile) return;
      closeFiche();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [chosen, ficheInList, profile, closeFiche]);

  if (!isDesktop) return null;
  return (
    <div ref={panelRef} className="flex flex-1 flex-col">
      {ficheShown ? (
        <div className="mx-0.5 mt-3 flex flex-col gap-2">
          {/* La flèche (09/11) : la vue d'avant — la fiche de la communauté, la carte de profil
              rouverte, la Recherche ou Relations ; le ✕ de la fiche ferme tout, comme avant. */}
          {backLabel ? <PanelBackLink label={backLabel} onClick={goBackFromFiche} /> : null}
          <CommunityPanelFiche
            key={ficheKey}
            community={chosen.community}
            sub={chosen.sub}
            subCommunities={subCommunities}
            card={card}
            linked={linked}
            reconnect={reconnect}
            fromSearch={fromSearch}
            onOpenFiche={(key) => select({ community: chosen.community, sub: key }, undefined, { kind: 'fiche', selection: chosen })}
            onClose={closeFiche}
            onFollowEnded={reload}
            onSeeFeed={openFeed}
          />
        </div>
      ) : null}
      <div className={clsx('flex flex-1 flex-col', ficheShown && 'hidden')}>
        {/* Le feed d'une communauté (09/11, « A ») : sa pastille dans la rangée du feed (avec ✕) dit où
            l'on est ; au-dessus, le retour vers sa fiche (celle de la sous-communauté, si c'en est une). */}
        {communityFeedShown && ficheLabel ? <PanelBackLink label={ficheLabel} onClick={backToFiche} className="mx-0.5 mt-3" /> : null}
        {/* Une entrée de la barre latérale remonte le feed (13/11) : Mes abonnements, en haut. */}
        <FeedScreen
          key={resetToken}
          linked={linked}
          reconnect={reconnect}
          inPanel
          selectedCommunity={chosen?.community ?? null}
          onSelectCommunity={(community) => select(community === null ? null : { community, sub: null }, 'feed')}
          onCloseCommunity={closeFiche}
        />
      </div>
    </div>
  );
}

/** Le texte de la flèche de la fiche : la fiche d'avant (son nom), le compte, la Recherche ou Relations. */
function useFicheBackLabel(back: FicheBack | null): string | null {
  const t = useTranslations('v3Community');
  const communities = useCommunities();
  if (!back) return null;
  if (back.kind === 'profile') return back.name;
  if (back.kind === 'page') return t(`back.${back.page}`);
  const { community, sub } = back.selection;
  return sub ? (communities.subName(sub) ?? t('subUnnamed')) : (communities.name(community) ?? null);
}
