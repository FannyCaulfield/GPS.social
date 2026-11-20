'use client';

import { X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { AppHeader } from '@/components/v3/AppHeader';
import { EndFeedError } from '@/components/v3/feed/EndFeed';
import { AccountCardSheets, useAccountCard, type AccountCardLinked, type AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { LoadMoreSentinel } from '@/components/v3/relations/LoadMoreSentinel';
import { SearchAccountRow } from '@/components/v3/search/SearchAccountRow';
import { SearchCommunityCard } from '@/components/v3/search/SearchCommunityCard';
import { SearchEmptyState } from '@/components/v3/search/SearchEmptyState';
import { SearchField } from '@/components/v3/search/SearchField';
import { usePublishSearchMapLink } from '@/components/v3/search/SearchMapLink';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { SearchTabs } from '@/components/v3/search/SearchTabs';
import { StickyScreenHeader } from '@/components/v3/StickyScreenHeader';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useListDepth } from '@/hooks/useScreenVisit';
import { useScrollChrome } from '@/hooks/useScrollChrome';
import { useSearch } from '@/hooks/useSearch';
import { Link, useRouter } from '@/i18n/navigation';
import type { SearchAccount, SearchCommunity, SearchList, SearchResponse } from '@/lib/types/search';
import { clearAppReturn } from '@/lib/v3/appReturn';
import { V3_APP_COMMUNITY_PATH } from '@/lib/v3/routes';
import { effectiveSearchQuery, isSearchInputTooShort, searchCatalogBehind, searchEmptyKind, selectSearchFilter, showsSearchCommunities, showsSearchListEnd } from '@/lib/v3/searchScreen';
import { searchMapLink } from '@/lib/v3/searchMap';
import { setUmamiScreenData, trackErrorShown, trackUmami } from '@/lib/v3/umami';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * Recherche v3 (/app/search, S5). Décisions et contrat : docs/etat/ETAT_recherche.md (dossier de
 * travail). Figma : dark 93:11330 (saisie) / 93:11354 (champ vide), light 93:14927 / 93:14951.
 *
 * - En-tête : la loupe en variante « active » ; un tap remet le curseur dans le champ.
 * - Champ (focus à l'ouverture) et filtres : collés en haut (StickyScreenHeader), ils partent au
 *   défilement vers le bas avec la NavTab et reviennent vers le haut, comme les pastilles de Feeds
 *   (20/10) — sauf pendant la frappe : champ en focus (clavier ouvert sur téléphone), rien
 *   ne part ; faire défiler les résultats ferme le clavier, et l'effet reprend.
 * - Champ vide → « Tous », sans chips (13/10). Saisie de trois caractères → quatre chips,
 *   « Tous » cochée par défaut (la recherche porte sur tout le monde), puis « Pertinent pour
 *   vous », « Populaire », « Lié », qui la restreignent ; retaper sur un filtre coché ramène à
 *   « Tous ».
 * - COMPTES (n) : 20 au plus avec une saisie. À champ vide, « Tous » se charge au défilement
 *   (S6 : sentinelle de Relations, pages de 20) jusqu'à 100 comptes par jour — l'ordre et le
 *   plafond sont ceux du serveur ; à la fin, une phrase dit de chercher par un nom.
 *   Tap → la carte de profil de Relations (ProfileSheet), clavier fermé avant : sinon la sheet
 *   monte derrière lui sur iPhone.
 * - Quota de recherches atteint (ERR_SEARCH_DAILY_QUOTA) : la carte d'erreur, sans « Réessayer » ;
 *   vider le champ ramène à « Tous », qui reste parcourable.
 * - COMMUNAUTÉS (n) : seulement sur « Tous », avec une saisie qui matche un nom — communautés puis
 *   sous-communautés (17/11, comme `/discover`) ; cartes en défilement horizontal, AU-DESSUS
 *   des comptes (13/10 : sous la liste, personne ne les voyait ; la maquette les met dessous).
 *   Une carte touchée : l'onglet Communauté, la carte sur elle à son échelle, sa fiche (17/11).
 * - « Affinez votre recherche ou explorez la carte → » (/app/communaute) : seulement avec une
 *   saisie (13/10).
 * - La recherche survit à un aller-retour dans l'app (« Voir sur la carte → » puis retour) :
 *   saisie, filtre, listes et position de défilement, dix minutes (useSearch).
 * - La carte et le suivi : `useAccountCard` (partagé avec la fiche de communauté), retour ici
 *   (marqueur `search`) après un détour par l'onboarding.
 * - États non dessinés : chargement (les lignes fantômes de Relations),
 *   liste vide (SearchEmptyState), erreur (la carte d'erreur de Feeds, avec son code).
 *
 * Desktop (DK7, esquisse D9 ; `docs/etat/ETAT_desktop.md`) : l'écran est dans le panneau, sur la carte
 * du layout. Il lui dit ce qu'elle allume (`searchMapLink`) : avec une saisie, la balise de chaque
 * compte trouvé qui a une place et l'anneau des communautés trouvées ; survoler (ou parcourir au
 * clavier) une ligne allume sa balise, même à champ vide. Un clic sur une balise ouvre la carte de
 * profil du compte, dans le panneau comme une ligne (« ← La recherche »), `search_map_marker_open`.
 * On ferme la Recherche par le ✕ à droite du champ ou par Échap (une carte de profil ouverte se ferme
 * d'abord) : la carte seule, comme l'entrée Accueil de la barre (09/11) ; `search_close_click`,
 * `search_close_escape`. La recherche reste gardée dix minutes.
 *
 * Umami : les chips, les comptes et communautés ouverts, « Suivre », la croix, « explorez la carte
 * → », les listes illisibles, la fin de « Tous », la profondeur, la liste affichée (`viewing`) ici ;
 * `search_query`, `search_no_result` et le quota des recherches dans useSearch ; `search_open` sur
 * la loupe (AppHeader). Jamais le texte saisi.
 */
export type SearchReconnectTargets = AccountCardReconnectTargets;

const SECTION_TITLE_CLASSES = 'px-6 pt-4 pb-2 font-display text-label leading-flat text-on-bg-muted uppercase';
const SKELETON_ROWS = 6;

export function SearchScreen({ linked, reconnect }: { linked: AccountCardLinked; reconnect: SearchReconnectTargets }) {
  const t = useTranslations('v3Search');
  const panelId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // Champ en focus = on tape : l'en-tête et la NavTab ne partent pas.
  const [typing, setTyping] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Arrivé ici au retour d'un détour par l'onboarding : le marqueur a servi.
  useEffect(() => clearAppReturn(), []);

  const search = useSearch();
  const { list, view } = search;
  // La barre ne revient en bas qu'à la vraie fin : pas pendant que la suite de « Tous » se charge.
  const chrome = useScrollChrome(!typing, view.status !== 'ready' || !view.data.nextCursor || search.moreCode !== null);

  // Recherche retrouvée (retour de « Voir sur la carte → ») : on revient où on était, sans rouvrir
  // le clavier. Sinon le curseur est dans le champ. La zone qui défile est le <main> du shell.
  const { restored, restoredScrollTop, rememberScroll } = search;
  useEffect(() => {
    const scroller = scrollRootOf(rootRef.current);
    if (restored) {
      if (scroller) scroller.scrollTop = restoredScrollTop;
    } else {
      inputRef.current?.focus();
    }
    // Au montage seulement : `restored` et `restoredScrollTop` ne changent pas pendant la visite.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const scroller = scrollRootOf(rootRef.current);
    if (!scroller) return;
    const onScroll = () => rememberScroll(scroller.scrollTop);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [rememberScroll]);
  // Faire défiler les résultats ferme le clavier (comme dans les applis) : le champ perd le focus,
  // et l'en-tête et la NavTab peuvent partir (20/10 : sinon, le champ ayant le focus dès
  // l'ouverture, rien ne partait jamais). Pas pour un geste dans l'en-tête (la rangée des chips).
  useEffect(() => {
    const scroller = scrollRootOf(rootRef.current);
    if (!scroller) return;
    const onDrag = (event: Event) => {
      if (document.activeElement !== inputRef.current) return;
      if (event.target instanceof Element && event.target.closest('[data-sticky-header]')) return;
      inputRef.current?.blur();
    };
    scroller.addEventListener('touchmove', onDrag, { passive: true });
    scroller.addEventListener('wheel', onDrag, { passive: true });
    return () => {
      scroller.removeEventListener('touchmove', onDrag);
      scroller.removeEventListener('wheel', onDrag);
    };
  }, []);

  const selectList = (tapped: SearchList) => {
    const next = selectSearchFilter(search.filter, tapped);
    if (next === search.filter) return;
    trackUmami(`search_list_${next ?? 'all'}_click`);
    search.setFilter(next);
  };

  /* ── Carte de profil, et suivre ──────────────────────────────────── */

  const card = useAccountCard({
    linked,
    reconnect,
    returnTo: 'search',
    source: 'search',
    onFollowEnded: search.reload,
    onFollowClick: (networks, back) => trackUmami('search_follow_click', { networks, back }),
    // La carte rouverte par la flèche d'une fiche (09/11) : sa ligne allumée, la carte sur lui.
    onReopen: (account) => setHovered({ key: account.id, list: shownKeyRef.current }),
  });

  /* ── Desktop (DK7) : la carte du layout ─────────────────────────────── */
  const isDesktop = useIsDesktop();
  // La dernière ligne survolée (ou parcourue au clavier, ou ouverte) reste allumée jusqu'à une autre
  // ligne ou une autre liste : la souris qui la quitte pour aller sur la flèche au bord ne l'éteint pas.
  // Le compte ouvert est allumé : la carte glisse sur lui, à l'échelle Réseau (09/11).
  const [hovered, setHovered] = useState<{ key: string; list: string } | null>(null);
  const shownKey = `${list}:${search.query}`;

  const openAccount = (account: SearchAccount) => {
    inputRef.current?.blur();
    trackUmami('search_account_open', { list, level: account.level ?? 'none' });
    if (isDesktop) setHovered({ key: account.id, list: shownKey });
    card.open(account);
  };
  const hoveredKey = isDesktop && hovered && hovered.list === shownKey ? hovered.key : null;
  const { publish, onMarkPress } = usePublishSearchMapLink();
  const shown = view.status === 'ready' ? view.data : null;
  useEffect(() => {
    publish(isDesktop ? searchMapLink(shown, hoveredKey) : null);
  }, [publish, isDesktop, shown, hoveredKey]);
  // L'écran quitté : la carte n'allume plus rien.
  useEffect(() => () => publish(null), [publish]);
  // Un clic sur une balise : la carte de profil du compte (dans le panneau), comme sa ligne.
  const openCardRef = useRef(card.open);
  openCardRef.current = card.open;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // Fermer la Recherche : la carte seule (le panneau replié), comme l'entrée Accueil de la barre.
  const router = useRouter();
  const { setCollapsed, profile } = useHomePanel();
  const closeSearch = useCallback(
    (how: 'click' | 'escape') => {
      trackUmami(how === 'click' ? 'search_close_click' : 'search_close_escape');
      setCollapsed(true);
      router.push(V3_APP_COMMUNITY_PATH);
    },
    [router, setCollapsed],
  );
  // Échap : pas tant qu'une carte de profil est ouverte (elle se ferme d'abord, `HomePanelFrame`), ni
  // qu'une sheet l'est par-dessus.
  useEffect(() => {
    if (!isDesktop || profile) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      closeSearch('escape');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isDesktop, profile, closeSearch]);
  const shownKeyRef = useRef(shownKey);
  shownKeyRef.current = shownKey;
  useEffect(() => {
    if (!isDesktop) return;
    onMarkPress((key) => {
      const account = shownRef.current?.accounts.find((entry) => entry.id === key);
      if (!account) return;
      inputRef.current?.blur();
      setHovered({ key: account.id, list: shownKeyRef.current });
      openCardRef.current(account);
    });
    return () => onMarkPress(null);
  }, [isDesktop, onMarkPress]);

  /* ── Une communauté ou une sous-communauté trouvée (17/11) ───── */
  // L'onglet Communauté, la carte placée sur elle à son échelle, sa fiche ouverte. Desktop : la communauté
  // est choisie tout de suite (`select`, comme un clic sur la carte) — la carte du layout et le panneau
  // n'attendent pas la page ; la flèche de la fiche ramène ici. Mobile : le lien (`&from=search`).
  const { select } = useHomePanel();
  const openCommunity = (event: MouseEvent<HTMLAnchorElement>, community: SearchCommunity) => {
    trackUmami('search_community_open', { list });
    if (!isDesktop || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    select({ community: community.id, sub: community.sub }, 'search', { kind: 'page', page: 'search' });
  };
  // Le catalogue de l'onglet en retard sur celui de la réponse (un nom renommé dans /admin, un graphe qui a
  // basculé) : l'app le relit, une fois par réponse — le layout de /app n'est relu qu'au rechargement.
  const catalog = useCommunities();
  const locale = useLocale();
  const behind = shown !== null && searchCatalogBehind(shown, { version: catalog.version, name: (c) => (c.sub ? catalog.subName(c.sub) : catalog.name(c.id)) }, locale);
  const refreshedRef = useRef<SearchResponse | null>(null);
  useEffect(() => {
    if (!behind || !shown || refreshedRef.current === shown) return;
    refreshedRef.current = shown;
    router.refresh();
  }, [behind, shown, router]);

  /* ── Mesure (Umami) ──────────────────────────────────────────────── */

  // La liste affichée, jointe à tout événement de l'écran (cartes de profil comprises).
  useEffect(() => {
    setUmamiScreenData({ viewing: list });
  }, [list]);
  // Une liste illisible, ou sa suite : une fois par erreur affichée.
  const listError = view.status === 'error' ? view.code : null;
  useEffect(() => {
    if (listError) trackUmami('search_load_error', { code: listError });
  }, [listError]);
  const moreError = search.moreCode ?? null;
  useEffect(() => {
    if (!moreError) return;
    trackUmami('search_load_more_error', { code: moreError });
    // Affichée sans ErrorReference (le code en texte sous « Réessayer ») : comptée ici.
    trackErrorShown(moreError);
  }, [moreError]);
  // La fin des comptes proposés aujourd'hui (« Tous » à champ vide) : une fois par visite.
  const listEnd = view.status === 'ready' && showsSearchListEnd(view.data);
  const listEndTracked = useRef(false);
  useEffect(() => {
    if (!listEnd || listEndTracked.current) return;
    listEndTracked.current = true;
    trackUmami('search_list_end_reached');
  }, [listEnd]);
  // Jusqu'où on défile dans les comptes de la liste affichée (la suite de « Tous » comprise).
  const accountsRef = useRef<HTMLUListElement>(null);
  const shownAccounts = view.status === 'ready' ? view.data.accounts.length : 0;
  useListDepth({
    listRef: accountsRef,
    listKey: shownAccounts > 0 ? `${list}:${search.query}` : null,
    items: shownAccounts,
    event: `search_${list}_depth`,
  });

  /* ── Rendu ───────────────────────────────────────────────────────────── */

  const busy = view.status === 'loading';
  const data = view.status === 'ready' ? view.data : view.status === 'loading' ? view.stale : null;
  const emptyKind = view.status === 'ready' ? searchEmptyKind(view.data) : null;
  const accounts = data?.accounts ?? [];
  const communities = data && showsSearchCommunities(data.list) ? data.communities : [];
  // Les filtres suivent la frappe (dès trois caractères), le pied la saisie envoyée.
  const filtersVisible = effectiveSearchQuery(search.input) !== '';

  return (
    <>
      <AppHeader onSearchPress={() => inputRef.current?.focus()} />
      <div ref={rootRef} className="flex flex-1 flex-col">
        <h1 className="sr-only">{t('title')}</h1>

        <StickyScreenHeader retracted={chrome.retracted} onFocus={chrome.reveal} padding="pt-3 pb-3" className="gap-3">
          <div
            onFocus={(event) => event.target === inputRef.current && setTyping(true)}
            onBlur={(event) => event.target === inputRef.current && setTyping(false)}
            className={isDesktop ? 'flex items-start pr-3' : undefined}
          >
            <SearchField
              ref={inputRef}
              value={search.input}
              onChange={search.setInput}
              onClear={() => {
                trackUmami('search_clear_click');
                search.clear();
                inputRef.current?.focus();
              }}
              onSubmit={() => inputRef.current?.blur()}
              hint={isSearchInputTooShort(search.input) ? t('field.minChars') : null}
              className={isDesktop ? 'min-w-0 flex-1 pr-2 pl-6' : 'px-6'}
            />
            {isDesktop ? (
              <button
                type="button"
                onClick={() => closeSearch('click')}
                aria-label={t('close')}
                className="mt-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
              >
                <X aria-hidden="true" focusable="false" size={24} />
              </button>
            ) : null}
          </div>
          {filtersVisible ? <SearchTabs active={search.filter} onSelect={selectList} /> : null}
        </StickyScreenHeader>

        <div aria-busy={busy} className="flex flex-1 flex-col pb-4">
          <p role="status" className="sr-only">
            {busy ? t('loading') : view.status === 'ready' ? t('resultsStatus', { count: view.data.accounts.length }) : ''}
          </p>

          {view.status === 'error' ? (
            <EndFeedError
              code={view.code}
              onRetry={() => {
                trackUmami('search_load_retry');
                search.retry();
              }}
              className="mx-6 mt-4"
            />
          ) : (
            <>
              {communities.length > 0 ? (
                <section aria-labelledby={`${panelId}-communities`}>
                  <h2 id={`${panelId}-communities`} className={SECTION_TITLE_CLASSES}>
                    {t('communities', { count: communities.length })}
                  </h2>
                  <ul className="scrollbar-hidden flex gap-3 overflow-x-auto px-6 py-2">
                    {communities.map((community) => (
                      <li key={`${community.kind}:${community.sub ?? community.id}`} className="flex shrink-0">
                        <SearchCommunityCard community={community} onOpen={(event) => openCommunity(event, community)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {accounts.length > 0 ? (
                <section aria-labelledby={`${panelId}-accounts`}>
                  <h2 id={`${panelId}-accounts`} className={SECTION_TITLE_CLASSES}>
                    {t('accounts', { count: accounts.length })}
                  </h2>
                  <ul ref={accountsRef} className={clsx('flex flex-col transition-opacity duration-150 motion-reduce:transition-none', busy && 'opacity-60')}>
                    {accounts.map((entry, index) => (
                      <li key={entry.id} data-index={index}>
                        <SearchAccountRow
                          account={entry}
                          onOpen={() => openAccount(entry)}
                          onHover={isDesktop ? () => setHovered({ key: entry.id, list: shownKey }) : undefined}
                          highlighted={hoveredKey === entry.id}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : busy ? (
                <div className="pt-4">
                  {Array.from({ length: SKELETON_ROWS }, (_, index) => (
                    <ContactRowSkeleton key={index} index={index} />
                  ))}
                </div>
              ) : emptyKind ? (
                <SearchEmptyState kind={emptyKind} />
              ) : null}

              {view.status === 'ready' && view.data.nextCursor && !search.moreCode ? <LoadMoreSentinel onVisible={search.loadMore} /> : null}
              {search.loadingMore ? <ContactRowSkeleton /> : null}
              {search.moreCode ? (
                <div className="flex flex-col items-center gap-1 px-6 py-4">
                  <p className="flex flex-wrap items-center justify-center gap-2 font-body text-caption text-on-bg-muted">
                    {t('loadMoreError')}
                    <TextLink
                      onClick={() => {
                        trackUmami('search_load_more_retry');
                        search.loadMore();
                      }}
                    >
                      {t('retry')}
                    </TextLink>
                  </p>
                  {/* Le code est toujours affiché (règle v3-erreurs-support). */}
                  <p className="font-body text-caption text-on-bg-muted">{search.moreCode}</p>
                </div>
              ) : null}
              {view.status === 'ready' && showsSearchListEnd(view.data) ? (
                <p className="px-6 pt-6 text-center font-body text-body leading-copy text-on-bg">{t('listEnd')}</p>
              ) : null}

              {search.query !== '' ? (
                <p className="px-6 pt-6 text-center font-body text-body leading-copy text-on-bg">
                  {t.rich('footer', {
                    link: (chunks) => (
                      <Link
                        href={V3_APP_COMMUNITY_PATH}
                        onClick={() => trackUmami('search_explore_map_click')}
                        className="rounded-tag font-bold text-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
                      >
                        {chunks}
                      </Link>
                    ),
                  })}
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>

      <AccountCardSheets sheets={card.sheets} />
    </>
  );
}
