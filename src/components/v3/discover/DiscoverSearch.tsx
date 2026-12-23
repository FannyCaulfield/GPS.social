'use client';

import clsx from 'clsx';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import { MemberBadge } from '@/components/v3/MemberBadge';
import type { ErrorCode } from '@/lib/client-errors';
import type { CommunityCatalog } from '@/lib/v3/communities';
import { DISCOVER_API, discoverQuery, rankDiscoverCatalog, type DiscoverCatalogMatch } from '@/lib/v3/discover';
import { apiRequest } from '@/lib/v3/apiRequest';
import { trackUmami } from '@/lib/v3/umami';
import type { DiscoverSearchAccount, DiscoverSearchResponse } from '@/lib/types/discover';

/** Le temps de frappe avant de chercher les organisations (une requête par pause, pas par lettre). */
const SEARCH_DEBOUNCE_MS = 350;
/** Sans tailles (l'aperçu des textes) : à longueur égale, l'ordre du catalogue. */
const NO_SIZE = () => null;

type AccountsState =
  | { status: 'idle' }
  | { status: 'loading'; query: string }
  | { status: 'ready'; query: string; accounts: DiscoverSearchAccount[] }
  | { status: 'error'; query: string; code: ErrorCode };

/** Ce que la page fait d'un résultat touché. */
export type DiscoverSearchPick =
  | { kind: 'community'; community: number }
  | { kind: 'sub'; community: number; sub: string }
  | { kind: 'account'; account: DiscoverSearchAccount };

/**
 * La recherche de `/discover` : les communautés et les sous-communautés, cherchées dans le catalogue
 * déjà chargé par la page (aucun appel), et les comptes (`GET /api/discover/search`, dès 3 caractères,
 * après une pause de frappe) — les personnes morales (16/11) et, depuis le 26/11 (Fanny, migration
 * 166), **les membres visibles sur le graphe**, par leur nom et leurs pseudos. À Umami partent la
 * longueur de la saisie et le nombre de résultats ; le texte lui-même, seulement quand rien n'est trouvé
 * (`discover_search_no_result`, Fanny, 22/12).
 *
 * Deux listes, 4 résultats au plus chacune, **le nom affiché le plus court d'abord** (Fanny, 26/11) :
 * les communautés et les sous-communautés ensemble, à longueur égale la plus grande (`sizeOf`) ; les
 * comptes, triés par la route. Les sous-communautés gardent leur ligne « dans <communauté> ».
 *
 * Mobile : dans une sheet (la loupe de l'en-tête) ; desktop : dans le panneau. Une erreur s'affiche dans
 * la liste, avec son code ; « Réessayer » rejoue la même saisie (pas pour un 429 par adresse).
 */
export function DiscoverSearch({
  catalog,
  sizeOf = NO_SIZE,
  autoFocus = false,
  onPick,
  onClose,
  tone = 'sheet',
}: {
  catalog: CommunityCatalog | null;
  /** La taille d'une communauté ou d'une sous-communauté trouvée (le départage à longueur égale) ; null : inconnue. */
  sizeOf?: (match: DiscoverCatalogMatch) => number | null;
  /**
   * `panel` (desktop) : posée sur le verre du panneau — les couleurs du texte sur le fond (`text-on-bg`,
   * blanc en dark), comme les autres panneaux de l'app ; `sheet` (mobile) : celles de la sheet.
   */
  tone?: 'sheet' | 'panel';
  autoFocus?: boolean;
  onPick: (pick: DiscoverSearchPick) => void;
  /** Le ✕ (mobile : ferme la sheet ; desktop : vide le champ). */
  onClose?: () => void;
}) {
  const t = useTranslations('v3Discover.search');
  const communities = useCommunities();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState('');
  const [accounts, setAccounts] = useState<AccountsState>({ status: 'idle' });
  const [reads, setReads] = useState(0);
  const matches = useMemo(
    () => rankDiscoverCatalog(raw, catalog, (m) => (m.kind === 'sub' ? communities.subName(m.sub) : communities.name(m.community)) ?? null, sizeOf),
    [raw, catalog, communities, sizeOf],
  );
  const query = discoverQuery(raw);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  // Les personnes morales : une requête par pause de frappe, la dernière seulement.
  useEffect(() => {
    if (!query) {
      setAccounts({ status: 'idle' });
      return;
    }
    let cancelled = false;
    setAccounts({ status: 'loading', query });
    const timer = window.setTimeout(() => {
      void apiRequest<DiscoverSearchResponse>(DISCOVER_API.search(query), { cache: 'no-store' }).then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          trackUmami('discover_search_error', { code: result.code });
          setAccounts({ status: 'error', query, code: result.code });
          return;
        }
        setAccounts({ status: 'ready', query, accounts: result.data.accounts ?? [] });
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, reads]);

  // Umami : une recherche finie (catalogue + comptes). Le texte ne part que si rien n'est trouvé (Fanny, 22/12) ;
  // `discoverQuery` le borne déjà à 64 caractères, sans caractère de contrôle, comme le relais /api/op l'exige.
  const counted = accounts.status === 'ready' ? `${accounts.query}:${matches.length}:${accounts.accounts.length}` : null;
  const countedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!counted || accounts.status !== 'ready' || countedRef.current === counted) return;
    countedRef.current = counted;
    const length = [...accounts.query].length;
    const results = matches.length + accounts.accounts.length;
    trackUmami('discover_search_query', { length, results });
    if (results === 0) trackUmami('discover_search_no_result', { length, query: accounts.query });
  }, [counted, accounts, matches.length]);

  const foundAccounts = accounts.status === 'ready' ? accounts.accounts : [];
  const typed = raw.trim().length > 0;
  const nothing = accounts.status === 'ready' && matches.length === 0 && foundAccounts.length === 0;
  const results = matches.length + foundAccounts.length;

  const onPanel = tone === 'panel';
  const strong = onPanel ? 'text-on-bg' : 'text-default';
  const muted = onPanel ? 'text-on-bg-muted' : 'text-subtle';
  const row = clsx(
    'flex w-full min-w-0 items-center gap-3 rounded-tile px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
    onPanel ? 'hover:bg-interactive/8' : 'hover:bg-interactive-faint',
  );
  const heading = clsx('px-3 pt-3 pb-1 font-body text-micro leading-[normal] font-bold tracking-wide uppercase', muted);
  const dot = (community: number) => (
    <span aria-hidden="true" className={clsx('size-2.5 shrink-0 rounded-pill', communities.style(community)?.dot ?? 'bg-interactive')} />
  );

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          {t('label')}
        </label>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-pill border-control border-interactive bg-surface px-4 py-2.5 focus-within:border-brand">
          <MagnifyingGlass aria-hidden="true" focusable="false" size={20} className="shrink-0 text-brand" />
          <input
            ref={inputRef}
            id={inputId}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            value={raw}
            placeholder={t('placeholder')}
            onChange={(event) => setRaw(event.target.value)}
            className="min-w-0 flex-1 bg-transparent font-body text-field leading-[normal] text-default outline-none placeholder:text-subtle [&::-webkit-search-cancel-button]:hidden"
          />
          {typed ? (
            <button type="button" onClick={() => setRaw('')} aria-label={t('clear')} className="shrink-0 rounded-pill p-0.5 text-subtle hover:text-default focus-visible:outline-2 focus-visible:outline-interactive">
              <X aria-hidden="true" focusable="false" size={16} />
            </button>
          ) : null}
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label={t('close')} className="shrink-0 rounded-pill p-2 text-default hover:bg-interactive-faint focus-visible:outline-2 focus-visible:outline-interactive">
            <X aria-hidden="true" focusable="false" size={22} />
          </button>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-col" aria-busy={accounts.status === 'loading'}>
        {matches.length > 0 ? (
          <section>
            <h3 className={heading}>{t('communities')}</h3>
            <ul className="flex flex-col">
              {matches.map((m) =>
                m.kind === 'community' ? (
                  <li key={`c:${m.community}`}>
                    <button type="button" className={row} onClick={() => onPick({ kind: 'community', community: m.community })}>
                      {dot(m.community)}
                      <span className={clsx('min-w-0 truncate font-display text-field leading-[normal]', strong)}>{communities.name(m.community)}</span>
                    </button>
                  </li>
                ) : (
                  <li key={`s:${m.sub}`}>
                    <button type="button" className={row} onClick={() => onPick({ kind: 'sub', community: m.community, sub: m.sub })}>
                      {dot(m.community)}
                      <span className="flex min-w-0 flex-col">
                        <span className={clsx('min-w-0 truncate font-display text-field leading-[normal]', strong)}>{communities.subName(m.sub)}</span>
                        <span className={clsx('min-w-0 truncate font-body text-caption leading-[normal]', muted)}>{t('inCommunity', { name: communities.name(m.community) ?? '' })}</span>
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          </section>
        ) : null}
        {foundAccounts.length > 0 ? (
          <section>
            <h3 className={heading}>{t('accounts')}</h3>
            <ul className="flex flex-col">
              {foundAccounts.map((account) => (
                <li key={account.key} className="relative">
                  {/* Le badge (08/12) est un bouton à part : le bouton de la ligne est étiré sous le contenu. */}
                  <button
                    type="button"
                    aria-label={t('openAccount', { name: account.name })}
                    className={clsx(row, 'absolute inset-0')}
                    onClick={() => onPick({ kind: 'account', account })}
                  />
                  <div className={clsx(row, 'pointer-events-none relative')}>
                    <AccountAvatar account={account} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className={clsx('min-w-0 truncate font-body text-field leading-[normal] font-medium', strong)}>{account.name}</span>
                        {account.badge ? <MemberBadge badge={account.badge} name={account.name} source="discover" className="pointer-events-auto" /> : null}
                      </span>
                      {account.handle ? (
                        <span className={clsx('min-w-0 truncate font-display text-caption leading-[normal]', muted)}>@{account.handle.replace(/^@+/, '')}</span>
                      ) : null}
                    </span>
                    {communities.name(account.community) ? (
                      <span className={clsx('shrink-0 rounded-pill px-2 py-0.5 font-body text-micro leading-[normal]', communities.style(account.community)?.tag)}>
                        {communities.name(account.community)}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {typed && !query && [...raw.trim()].length < 3 ? (
          <p className={clsx('px-3 py-2 font-body text-caption leading-copy', muted)}>{t('accountsSoon')}</p>
        ) : null}
        {accounts.status === 'loading' ? <p className={clsx('px-3 py-2 font-body text-caption leading-copy', muted)}>{t('loading')}</p> : null}
        {nothing ? <p className={clsx('px-3 py-4 font-body text-field leading-copy', strong)}>{t('noResult')}</p> : null}
        {accounts.status === 'error' ? (
          <div className="pt-2">
            <MapErrorPanel
              inline
              publicPage
              code={accounts.code}
              onRetry={() => {
                trackUmami('discover_search_retry');
                setReads((value) => value + 1);
              }}
            />
          </div>
        ) : null}
        <p role="status" className="sr-only">
          {accounts.status === 'ready' ? t('results', { count: results }) : ''}
        </p>
      </div>
    </div>
  );
}

/** La photo d'une personne morale, sinon son initiale sur la couleur de sa communauté. */
function AccountAvatar({ account }: { account: DiscoverSearchAccount }) {
  const communities = useCommunities();
  const [failed, setFailed] = useState(false);
  const initial = (account.name.trim()[0] ?? '?').toUpperCase();
  if (account.avatarUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- photo d'un réseau tiers (CDN Bluesky, instance, X).
      <img src={account.avatarUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-9 shrink-0 rounded-pill object-cover" />
    );
  }
  const style = communities.style(account.community);
  return (
    <span aria-hidden="true" className={clsx('flex size-9 shrink-0 items-center justify-center rounded-pill font-body text-label font-bold', style?.tag ?? 'bg-interactive-soft text-on-bg')}>
      {initial}
    </span>
  );
}
