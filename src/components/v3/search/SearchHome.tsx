'use client';

import { CaretRight } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { EndFeedError } from '@/components/v3/feed/EndFeed';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { SearchAccountRow } from '@/components/v3/search/SearchAccountRow';
import { SearchCommunityCard } from '@/components/v3/search/SearchCommunityCard';
import { Link } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import type { SearchAccount, SearchCommunity, SearchResponse } from '@/lib/types/search';
import { communityName } from '@/lib/v3/communities';
import { SEARCH_HOME_ROWS, SEARCH_HOME_SUB_PILLS, searchCommunityHref, type SearchHomeStatus } from '@/lib/v3/searchScreen';

/**
 * La page du champ vide de la recherche (Fanny, 07/12) — NON DESSINÉE par David : esquisses de la session,
 * mobile « À voir avec David » 257:32, desktop D12 252:9144 (fichier des maquettes), reprises en composants
 * v3 et pas au pixel.
 *
 * - « Votre communauté » : mobile, une bande qui défile de cartes de communauté (`SearchCommunityCard`,
 *   « Voir la fiche → ») — ma communauté puis ses sous-communautés, la mienne d'abord ; desktop (à la
 *   souris, pas de bande qui défile), ma communauté en ligne, puis ses sous-communautés en pastilles qui
 *   passent à la ligne (celles de Feeds), « + N » au-delà de quatre, qui montre le reste. Une carte, la
 *   ligne ou une pastille ouvre la fiche (le chemin d'une communauté trouvée).
 * - « À découvrir » : 3 lignes de « Pertinent pour vous » (`SearchAccountRow`), « Tout voir › ».
 * - « Les plus suivis » : 3 lignes de « Populaire », seulement à la place d'une section vide.
 * - Mobile : en pied, « Toutes les communautés : explorez la carte → ».
 * Pendant la lecture : 3 lignes fantômes ; une liste illisible : la carte d'erreur de Feeds, son code,
 * « Réessayer ». La communauté n'a pas d'attente ni d'erreur à elle : elle arrive, ou n'est pas là.
 * « On en parle en ce moment » (les sujets T5) : sur `semantics` ; « Mes veilles » : avec la veille.
 */

const SECTION_TITLE_CLASSES = 'font-display text-label leading-flat text-on-bg-muted uppercase';
const PILL_CLASSES = clsx(
  'inline-flex min-h-9 max-w-full shrink-0 items-center gap-1.5 rounded-pill border-[0.5px] border-tab bg-surface-soft px-4 py-2 font-body text-label leading-[16px] font-medium text-on-bg',
  'transition-colors duration-150 hover:bg-interactive/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
);

export type SearchHomeList = { status: SearchHomeStatus; data: SearchResponse | null; code: ErrorCode | null };

export function SearchHome({
  communities,
  discover,
  popular,
  showDiscover,
  showPopular,
  desktop,
  onOpenCommunity,
  onOpenAccount,
  onSeeAll,
  onRetry,
  onHover,
  hoveredKey = null,
  footer = null,
}: {
  /** Les cartes de « Votre communauté », la communauté d'abord ; vide : la section n'est pas là. */
  communities: readonly SearchCommunity[];
  discover: SearchHomeList;
  popular: SearchHomeList;
  showDiscover: boolean;
  showPopular: boolean;
  desktop: boolean;
  onOpenCommunity: (event: MouseEvent<HTMLAnchorElement>, community: SearchCommunity) => void;
  onOpenAccount: (account: SearchAccount, from: 'relevant' | 'popular') => void;
  onSeeAll: () => void;
  onRetry: () => void;
  /** Desktop (DK7) : la ligne survolée allume sa balise. */
  onHover?: (account: SearchAccount) => void;
  hoveredKey?: string | null;
  /** Mobile : le pied (« explorez la carte → »), posé par l'écran. */
  footer?: ReactNode;
}) {
  const t = useTranslations('v3Search.home');
  const id = useId();
  const [community, ...subs] = communities;

  return (
    <div className="flex flex-col gap-2 pt-2">
      {community ? (
        <section aria-labelledby={`${id}-community`} className="flex flex-col gap-2">
          <h2 id={`${id}-community`} className={clsx(SECTION_TITLE_CLASSES, 'px-6 pt-2')}>
            {t('community')}
          </h2>
          {desktop ? (
            <DesktopCommunity community={community} subs={subs} onOpen={onOpenCommunity} />
          ) : (
            <ul className="scrollbar-hidden flex gap-3 overflow-x-auto px-6 py-2">
              {communities.map((entry) => (
                <li key={entry.sub ?? `c${entry.id}`} className="flex shrink-0">
                  <SearchCommunityCard community={entry} cta="sheet" onOpen={(event) => onOpenCommunity(event, entry)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {showDiscover ? (
        <AccountsSection
          title={t('discover')}
          hint={t('discoverHint')}
          action={
            discover.status === 'shown' ? (
              <button
                type="button"
                onClick={onSeeAll}
                aria-label={t('seeAllLabel')}
                className="rounded-tag font-display text-micro leading-flat text-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
              >
                {t('seeAll')}
              </button>
            ) : null
          }
          list={discover}
          onOpen={(account) => onOpenAccount(account, 'relevant')}
          onRetry={onRetry}
          onHover={onHover}
          hoveredKey={hoveredKey}
        />
      ) : null}

      {showPopular ? (
        <AccountsSection
          title={t('popular')}
          hint={t('popularHint')}
          list={popular}
          onOpen={(account) => onOpenAccount(account, 'popular')}
          onRetry={onRetry}
          onHover={onHover}
          hoveredKey={hoveredKey}
        />
      ) : null}

      {footer}
    </div>
  );
}

function AccountsSection({
  title,
  hint,
  action = null,
  list,
  onOpen,
  onRetry,
  onHover,
  hoveredKey,
}: {
  title: string;
  hint: string;
  action?: ReactNode;
  list: SearchHomeList;
  onOpen: (account: SearchAccount) => void;
  onRetry: () => void;
  onHover?: (account: SearchAccount) => void;
  hoveredKey: string | null;
}) {
  const id = useId();
  // Le repli vide aussi (Populaire sans personne) : rien, pas même son titre.
  if (list.status === 'empty') return null;
  return (
    <section aria-labelledby={id} aria-busy={list.status === 'loading'} className="flex flex-col">
      <div className="flex items-baseline justify-between gap-4 px-6 pt-4">
        <h2 id={id} className={SECTION_TITLE_CLASSES}>
          {title}
        </h2>
        {action}
      </div>
      <p className="px-6 pt-1 pb-1 font-body text-caption leading-copy text-on-bg-muted">{hint}</p>
      {list.status === 'error' && list.code ? (
        <EndFeedError code={list.code} onRetry={onRetry} className="mx-6 mt-2" />
      ) : list.status === 'loading' ? (
        <div>
          {Array.from({ length: SEARCH_HOME_ROWS }, (_, index) => (
            <ContactRowSkeleton key={index} index={index} />
          ))}
        </div>
      ) : (
        <ul className="flex flex-col">
          {(list.data?.accounts ?? []).map((account) => (
            <li key={account.id}>
              <SearchAccountRow
                account={account}
                onOpen={() => onOpen(account)}
                onHover={onHover ? () => onHover(account) : undefined}
                highlighted={hoveredKey === account.id}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Desktop : ma communauté en ligne (comme un résultat), ses sous-communautés en pastilles. */
function DesktopCommunity({
  community,
  subs,
  onOpen,
}: {
  community: SearchCommunity;
  subs: readonly SearchCommunity[];
  onOpen: (event: MouseEvent<HTMLAnchorElement>, community: SearchCommunity) => void;
}) {
  const t = useTranslations('v3Search');
  const format = useFormatter();
  const locale = useLocale();
  const catalog = useCommunities();
  const [expanded, setExpanded] = useState(false);
  const dot = catalog.style(community.id)?.dot ?? 'bg-interactive/30';
  const compact = (value: number) => format.number(value, { notation: 'compact', maximumFractionDigits: 1 });
  const label = communityName(community.name, locale);
  const shown = expanded ? subs : subs.slice(0, SEARCH_HOME_SUB_PILLS);
  const hidden = subs.length - shown.length;

  return (
    <div className="flex flex-col gap-3 px-6">
      <Link
        href={searchCommunityHref(community)}
        onClick={(event) => onOpen(event, community)}
        className="flex items-center gap-3 rounded-card bg-surface-raised px-4 py-3 transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
      >
        <span aria-hidden="true" className={clsx('size-3 shrink-0 rounded-pill', dot)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-body text-body leading-[normal] font-semibold text-title">{label}</span>
          <span className="font-body text-caption leading-[normal] text-subtle">
            {community.size !== null
              ? t('home.sizeAndSheet', { count: community.size, size: compact(community.size) })
              : t('home.seeSheet')}
          </span>
        </span>
        <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0 text-subtle" />
      </Link>
      {subs.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="font-body text-caption leading-copy text-on-bg-muted">{t('home.subCommunities')}</p>
          <ul className="flex flex-wrap gap-2">
            {shown.map((sub) => {
              const name = communityName(sub.name, locale);
              return (
              <li key={sub.sub} className="flex max-w-full">
                <Link href={searchCommunityHref(sub)} onClick={(event) => onOpen(event, sub)} className={PILL_CLASSES} aria-label={t('home.openSub', { name })}>
                  <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill ring-1 ring-white/70', dot)} />
                  <span className="truncate">{sub.size !== null ? t('home.subPill', { name, size: compact(sub.size) }) : name}</span>
                </Link>
              </li>
              );
            })}
            {hidden > 0 ? (
              <li className="flex">
                <button type="button" onClick={() => setExpanded(true)} aria-label={t('home.moreSubsLabel', { count: hidden })} className={PILL_CLASSES}>
                  <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill ring-1 ring-white/70', dot)} />
                  {t('home.moreSubs', { count: hidden })}
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
