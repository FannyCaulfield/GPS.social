'use client';

import { ArrowRight, Compass } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { NetworkFilterButton, NetworkFilterSheet } from '@/components/v3/NetworkFilter';
import { FeedPostCard, FeedPostSkeleton } from '@/components/v3/feed/FeedPostCard';
import { useFeedMapLink } from '@/components/v3/feed/useFeedMapLink';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SHEET_PRIMARY_CLASSES, SheetActions, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { ErrorCode } from '@/lib/client-errors';
import type { DiscoverFeedResponse } from '@/lib/types/discover';
import type { FeedAuthorPositions, FeedNetworkPost } from '@/lib/types/feed';
import { apiRequest } from '@/lib/v3/apiRequest';
import { DISCOVER_API } from '@/lib/v3/discover';
import { DISCOVER_FILTER_NETWORKS, networkShown, networksParam, toggleNetwork, type DiscoverFilterNetwork, type NetworkSelection } from '@/lib/v3/networkFilter';
import { tipAnchor } from '@/lib/v3/tips';
import { trackUmami, type UmamiEvent } from '@/lib/v3/umami';

/**
 * Le feed de `/discover`, sans compte (Fanny, 22/12 ; `docs/etat/ETAT_discover.md`, esquisses M1 et D2) : les
 * posts des organisations du Global (`GET /api/discover/feed` : le filtre est fait par le serveur), avec la carte de
 * post de l'app. En lecture seule : un tap ouvre le post sur son réseau ; ♡, ↻, 💬 et le signet ouvrent « Rejoignez
 * GPS.social » ; l'auteur n'ouvre rien ; ni « Signaler », ni lecteur vidéo. Au bout de la liste, une carte
 * « Rejoignez GPS.social ».
 *
 * Mobile : à la place de la carte (la bascule « Carte / Feed ») ; desktop : dans le panneau, sous la recherche,
 * et la carte suit la lecture : l'organisation du post au milieu du panneau s'allume, la carte glisse vers elle
 * (`useFeedMapLink`, le mécanisme de l'accueil connecté ; `followedByMap`).
 */

export type DiscoverFeedState =
  | { status: 'loading' }
  | { status: 'ready'; posts: FeedNetworkPost[]; at: number; positions?: FeedAuthorPositions | null }
  | { status: 'error'; code: ErrorCode };

/**
 * La lecture du feed, tenue par la page (elle survit à une fiche ouverte et au retour à la carte) : une fois, dès
 * que `enabled` ; « Réessayer » et une autre plateforme relisent.
 */
export function useDiscoverFeed(enabled: boolean, networks: NetworkSelection<DiscoverFilterNetwork> = null): { state: DiscoverFeedState; retry: () => void } {
  const [state, setState] = useState<DiscoverFeedState>({ status: 'loading' });
  const [wanted, setWanted] = useState(false);
  const [reads, setReads] = useState(0);
  const only = networksParam(networks);
  useEffect(() => {
    if (enabled) setWanted(true);
  }, [enabled]);

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    setState({ status: 'loading' });
    void apiRequest<DiscoverFeedResponse>(DISCOVER_API.feed(only), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        trackUmami('discover_feed_load_error', { code: result.code });
        setState({ status: 'error', code: result.code });
        return;
      }
      const posts = result.data.posts ?? [];
      if (posts.length === 0) trackUmami(only ? 'discover_feed_filter_networks_empty' : 'discover_feed_empty');
      setState({ status: 'ready', posts, at: Date.now(), positions: result.data.positions });
    });
    return () => {
      cancelled = true;
    };
  }, [wanted, reads, only]);

  const retry = useCallback(() => {
    trackUmami('discover_feed_load_retry');
    setReads((value) => value + 1);
  }, []);
  return { state, retry };
}

/**
 * Filtrer par plateforme (Fanny, 22/12) : le rond et la sheet du feed de l'app, Bluesky et Mastodon. Le choix vaut pour
 * la visite, rien n'est gardé sur l'appareil d'un visiteur (choix de la session).
 */
export function useDiscoverNetworks() {
  const [networks, setNetworks] = useState<NetworkSelection<DiscoverFilterNetwork>>(null);
  const toggle = useCallback(
    (network: DiscoverFilterNetwork) => {
      const next = toggleNetwork(networks, network, DISCOVER_FILTER_NETWORKS);
      if (networksParam(next) === networksParam(networks)) return;
      trackUmami(`discover_feed_filter_network_${network}_${networkShown(next, network) ? 'on' : 'off'}`);
      setNetworks(next);
    },
    [networks],
  );
  const reset = useCallback(() => {
    trackUmami('discover_feed_filter_networks_reset');
    setNetworks(null);
  }, []);
  return { networks, toggle, reset };
}

export function DiscoverNetworkFilter({ networks, onToggle, className }: { networks: NetworkSelection<DiscoverFilterNetwork>; onToggle: (network: DiscoverFilterNetwork) => void; className?: string }) {
  const t = useTranslations('v3Discover.feed');
  const [open, setOpen] = useState(false);
  return (
    <>
      <NetworkFilterButton
        selection={networks}
        tooltipSide="right"
        onOpen={() => {
          trackUmami('discover_feed_filter_networks_open');
          setOpen(true);
        }}
        className={className}
      />
      <NetworkFilterSheet open={open} onOpenChange={setOpen} networks={DISCOVER_FILTER_NETWORKS} selection={networks} onToggle={onToggle} intro={t('filterIntro')} />
    </>
  );
}

/** Ce qu'un visiteur a voulu faire : le nom de l'événement dit le bouton. */
type JoinIntent = Extract<UmamiEvent, 'discover_feed_like_click' | 'discover_feed_repost_click' | 'discover_feed_reply_click' | 'discover_feed_bookmark_click'>;

const NO_POSTS: readonly FeedNetworkPost[] = [];

export function DiscoverFeed({
  state,
  onRetry,
  onJoin,
  followedByMap = false,
  onShowAll,
  className,
}: {
  state: DiscoverFeedState;
  onRetry: () => void;
  onJoin: () => void;
  /** Desktop, le feed visible à côté de la carte (ni fiche ni carte de profil par-dessus) : elle suit la lecture. */
  followedByMap?: boolean;
  /** Filtré par plateforme : « Voir tous les posts », quand il n'y a rien à montrer. */
  onShowAll?: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Discover.feed');
  const [joinOpen, setJoinOpen] = useState(false);
  const now = useMinuteClock();
  const endRef = useRef<HTMLDivElement>(null);
  const count = state.status === 'ready' ? state.posts.length : 0;
  useEndReached(endRef, count > 0);
  const listRef = useRef<HTMLUListElement>(null);
  const ready = state.status === 'ready' ? state : null;
  useFeedMapLink({ enabled: followedByMap && count > 0, listRef, posts: ready?.posts ?? NO_POSTS, positions: ready?.positions, fromScroll: true });

  const askToJoin = useCallback((intent: JoinIntent) => {
    trackUmami(intent);
    setJoinOpen(true);
  }, []);
  const openPost = useCallback(() => trackUmami('discover_feed_post_open'), []);

  return (
    <div aria-busy={state.status === 'loading'} className={clsx('flex flex-col gap-3', className)}>
      <p role="status" className="sr-only">
        {state.status === 'loading' ? t('loading') : state.status === 'ready' ? t('ready', { count }) : ''}
      </p>
      {state.status === 'loading' ? (
        <>
          <FeedPostSkeleton />
          <FeedPostSkeleton withMedia />
          <FeedPostSkeleton />
        </>
      ) : null}
      {state.status === 'error' ? <MapErrorPanel inline publicPage code={state.code} onRetry={onRetry} /> : null}
      {state.status === 'ready' && count === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
          <p className="font-body text-body leading-[normal] font-bold text-on-bg">{t(onShowAll ? 'emptyFilteredTitle' : 'emptyTitle')}</p>
          {onShowAll ? (
            <TextLink onClick={onShowAll}>{t('showAll')}</TextLink>
          ) : (
            <p className="font-body text-caption leading-copy text-on-bg-muted">{t('emptyBody')}</p>
          )}
        </div>
      ) : null}
      {state.status === 'ready' && count > 0 ? (
        <>
          <ul ref={listRef} data-discover-feed aria-label={t('title')} className="m-0 flex list-none flex-col gap-3 p-0">
            {state.posts.map((post, index) => (
              <li key={post.uri} data-index={index}>
                <FeedPostCard
                  post={post}
                  now={Math.max(now, state.at)}
                  badgeSource="discover"
                  onAction={(action) => askToJoin(action === 'like' ? 'discover_feed_like_click' : 'discover_feed_repost_click')}
                  onReplies={() => askToJoin('discover_feed_reply_click')}
                  onBookmark={() => askToJoin('discover_feed_bookmark_click')}
                  onOpenPost={openPost}
                />
              </li>
            ))}
          </ul>
          <div ref={endRef} className="flex flex-col gap-4 rounded-card bg-surface-raised p-6 text-center">
            <p className="font-display text-heading leading-[normal] text-title">{t('joinTitle')}</p>
            <p className="font-body text-body leading-copy text-default">{t('endBody')}</p>
            <PrimaryButton
              fullWidth
              onClick={() => {
                trackUmami('discover_feed_end_join_click');
                onJoin();
              }}
            >
              {t('joinCta')}
              <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
            </PrimaryButton>
          </div>
        </>
      ) : null}
      <DiscoverJoinSheet open={joinOpen} onOpenChange={setJoinOpen} onJoin={onJoin} />
    </div>
  );
}

/**
 * « Rejoignez GPS.social » : ce qu'ouvre un geste sur un post, sans compte. La famille Publier / Signaler /
 * Contacter (`docs/etat/ETAT_sheets.md`) : par le bas sur mobile, au centre sur desktop ; « Choisir mon réseau → »
 * mène au même endroit que « Calculer ma position → ».
 */
export function DiscoverJoinSheet({ open, onOpenChange, onJoin }: { open: boolean; onOpenChange: (open: boolean) => void; onJoin: () => void }) {
  const t = useTranslations('v3Discover.feed');
  const handleOpenChange = (next: boolean) => {
    if (!next) trackUmami('discover_feed_join_close');
    onOpenChange(next);
  };
  return (
    <BottomSheet open={open} onOpenChange={handleOpenChange} label={t('joinTitle')} dialog>
      <div className="flex flex-col gap-6">
        <SheetHeader icon={Compass} title={t('joinTitle')} intro={t('joinBody')} closeLabel={t('joinClose')} onClose={() => handleOpenChange(false)} />
        <SheetActions>
          <PrimaryButton
            fullWidth
            className={SHEET_PRIMARY_CLASSES}
            onClick={() => {
              trackUmami('discover_feed_join_click');
              onOpenChange(false);
              onJoin();
            }}
          >
            {t('joinCta')}
            <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
          </PrimaryButton>
        </SheetActions>
      </div>
    </BottomSheet>
  );
}

/** Mobile (M1) : la bascule « Carte / Feed », en haut à gauche, aux couleurs du switch clair / sombre, son voisin. */
export function DiscoverViewSwitch({ view, onChange, className }: { view: 'map' | 'feed'; onChange: (view: 'map' | 'feed') => void; className?: string }) {
  const t = useTranslations('v3Discover.feed');
  return (
    <div role="group" aria-label={t('switchLabel')} className={clsx('flex rounded-pill bg-surface-soft p-0.5', className)}>
      {(['map', 'feed'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          {...tipAnchor(value === 'feed' ? 'discover_feed' : null)}
          onClick={() => {
            if (view !== value) onChange(value);
          }}
          className={clsx(
            'min-h-10 rounded-pill px-3 font-display text-label leading-[normal] transition-colors duration-150 motion-reduce:transition-none',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
            view === value ? 'bg-brand text-on-brand' : 'text-on-bg hover:bg-interactive/8',
          )}
        >
          {t(value === 'map' ? 'showMap' : 'showFeed')}
        </button>
      ))}
    </div>
  );
}

/** L'heure de l'écran : les âges des posts avancent d'une minute à l'autre. */
function useMinuteClock(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);
  return now;
}

/** `discover_feed_end_reached` : la carte de fin apparue à l'écran, une fois par visite. */
function useEndReached(ref: React.RefObject<HTMLElement | null>, ready: boolean) {
  const reached = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!ready || !node || reached.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || reached.current) return;
      reached.current = true;
      trackUmami('discover_feed_end_reached');
      observer.disconnect();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, ready]);
}
