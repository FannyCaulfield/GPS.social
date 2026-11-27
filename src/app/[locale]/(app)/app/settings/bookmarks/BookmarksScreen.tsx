'use client';

import { BookmarkSimple } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadMoreSentinel } from '@/components/v3/relations/LoadMoreSentinel';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { SettingsErrorMessage, SettingsErrorModal, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { FeedPlatform } from '@/lib/types/feedActions';
import type { FeedBookmarkEntry, FeedBookmarksResponse } from '@/lib/types/feedBookmarks';
import { apiRequest } from '@/lib/v3/apiRequest';
import { markAppReturn } from '@/lib/v3/appReturn';
import { markBookmarkResend, sendPendingBookmarks, takeBookmarkResend } from '@/lib/v3/bookmarkResend';
import { appendBookmarks, bookmarkStatusKey } from '@/lib/v3/feedBookmarkScreen';
import { readFeedActionFailure, safeHttpUrl, type LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import { V3_APP_FEED_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';
import type { FeedReconnectTargets } from '../../feed/FeedScreen';

/**
 * Réglages › Mes signets (26/11/2026 ; esquisse « À voir avec David », page Feeds, cas 15, retenue le
 * 26/11 : icône BookmarkSimple, la page sous « Mes données »). État :
 * docs/etat/ETAT_signets.md.
 *
 * - Les signets posés depuis gps.social, du plus récent au plus ancien, 20 par page, la suite au
 *   défilement. Chaque post est relu au réseau par la route (rien n'est copié chez nous) : son
 *   auteur et son texte, sinon « Post plus disponible » avec son lien.
 * - Sous chaque carte : le réseau, où en est le signet (aussi sur le réseau / gardé sur GPS.social
 *   seulement / pas encore sur le réseau), la date ; le signet plein, qui le retire (ici, et sur le
 *   réseau s'il y était). Tap sur la carte : le post sur son réseau, nouvel onglet.
 * - En haut, par réseau, les signets qui attendent d'y aller : « Envoyer sur … » quand la session a
 *   le droit, « Reconnecter … » sinon (au retour, ils partent tout seuls : bookmarkResend).
 * - États : chargement, vide (« Aller au feed »), erreur avec son code et « Réessayer ».
 */

type ListState = {
  entries: FeedBookmarkEntry[];
  cursor: string | null;
  status: 'loading' | 'ready' | 'error';
  more: 'idle' | 'loading' | 'error';
  code: ErrorCode | null;
  pending: FeedBookmarksResponse['pending'];
  rights: FeedBookmarksResponse['rights'] | null;
};

const ROUTE = '/api/contents/bookmarks';
const NETWORKS: FeedPlatform[] = ['bluesky', 'mastodon'];

export function BookmarksScreen({ linked, reconnect }: { linked: LinkedFeedNetworks; reconnect: FeedReconnectTargets }) {
  const t = useTranslations('v3Settings.bookmarksPage');
  const locale = useLocale();
  const router = useRouter();
  const [list, setList] = useState<ListState>({ entries: [], cursor: null, status: 'loading', more: 'idle', code: null, pending: { bluesky: 0, mastodon: 0 }, rights: null });
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState<FeedPlatform | null>(null);
  const [failure, setFailure] = useState<SettingsFailure | null>(null);
  const requestRef = useRef(0);

  const loadFirst = useCallback(async () => {
    const request = ++requestRef.current;
    setList((current) => ({ ...current, entries: [], cursor: null, status: 'loading', more: 'idle', code: null }));
    const result = await apiRequest<FeedBookmarksResponse>(ROUTE);
    if (request !== requestRef.current) return;
    setList((current) =>
      result.ok
        ? { ...current, entries: result.data.bookmarks, cursor: result.data.nextCursor, status: 'ready', pending: result.data.pending, rights: result.data.rights }
        : { ...current, status: 'error', code: result.code },
    );
  }, []);

  const loadMore = useCallback(async () => {
    if (list.status !== 'ready' || list.more === 'loading' || !list.cursor) return;
    const request = requestRef.current;
    setList((current) => ({ ...current, more: 'loading' }));
    const result = await apiRequest<FeedBookmarksResponse>(`${ROUTE}?cursor=${encodeURIComponent(list.cursor)}`);
    if (request !== requestRef.current) return;
    setList((current) =>
      result.ok
        ? { ...current, entries: appendBookmarks(current.entries, result.data.bookmarks), cursor: result.data.nextCursor, more: 'idle' }
        : { ...current, more: 'error', code: result.code },
    );
  }, [list.status, list.more, list.cursor]);

  // À l'arrivée : un retour de reconnexion envoie d'abord ce qui attendait, puis la liste se lit.
  useEffect(() => {
    const network = takeBookmarkResend();
    void (async () => {
      if (network && linked[network]) await sendPendingBookmarks(network);
      await loadFirst();
    })();
    // Une fois, à l'arrivée sur la page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remove = async (entry: FeedBookmarkEntry) => {
    if (removing.has(entry.uri)) return;
    setRemoving((current) => new Set(current).add(entry.uri));
    let code: ErrorCode | null = null;
    try {
      const response = await fetch('/api/contents/bookmark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: entry.platform, uri: entry.uri, undo: true }),
      });
      if (!response.ok) code = readFeedActionFailure(await response.json().catch(() => null)).code;
    } catch {
      code = 'ERR_NET_OFFLINE';
    }
    setRemoving((current) => {
      const next = new Set(current);
      next.delete(entry.uri);
      return next;
    });
    if (code) {
      rememberFailedRoute(code, '/api/contents/bookmark');
      trackUmami('settings_bookmark_remove_error', { network: entry.platform, code });
      setFailure({ code, retry: () => void remove(entry) });
      return;
    }
    trackUmami('settings_bookmark_remove_click', { network: entry.platform });
    setList((current) => ({
      ...current,
      entries: current.entries.filter((item) => item.uri !== entry.uri),
      pending:
        entry.platform !== 'youtube' && bookmarkStatusKey(entry) === 'notSent'
          ? { ...current.pending, [entry.platform]: Math.max(0, current.pending[entry.platform] - 1) }
          : current.pending,
    }));
  };

  const send = async (network: FeedPlatform) => {
    if (sending) return;
    trackUmami('settings_bookmarks_send_click', { network });
    setSending(network);
    await sendPendingBookmarks(network);
    setSending(null);
    await loadFirst();
  };

  const reconnectFor = async (network: FeedPlatform) => {
    trackUmami('feed_bookmark_reconnect_click', { network });
    markBookmarkResend(network);
    markAppReturn('settings');
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  const waiting = NETWORKS.filter((network) => list.pending[network] > 0);

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <p className="px-6 pb-4 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('intro')}</p>

      <div aria-busy={list.status === 'loading'} className="flex flex-col gap-3 px-6 pb-8">
        {list.status === 'ready'
          ? waiting.map((network) => (
              <BookmarksPendingBanner
                key={network}
                network={network}
                count={list.pending[network]}
                right={list.rights?.[network] ?? 'unknown'}
                sending={sending === network}
                onSend={() => void send(network)}
                onReconnect={() => void reconnectFor(network)}
              />
            ))
          : null}

        {list.status === 'loading' ? (
          <div className="flex justify-center py-10">
            <Spinner aria-label={t('loading')} />
          </div>
        ) : list.status === 'error' && list.code ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <SettingsErrorMessage code={list.code} />
            <PrimaryButton
              fullWidth
              onClick={() => {
                trackUmami('settings_bookmarks_load_retry');
                void loadFirst();
              }}
            >
              {t('retry')}
            </PrimaryButton>
          </div>
        ) : list.entries.length === 0 ? (
          <BookmarksEmpty />
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {list.entries.map((entry) => (
                <li key={entry.uri}>
                  <BookmarkCard entry={entry} date={date(entry.bookmarkedAt)} removing={removing.has(entry.uri)} onRemove={() => void remove(entry)} />
                </li>
              ))}
            </ul>
            {list.more === 'loading' ? (
              <div className="flex justify-center py-6">
                <Spinner size="sm" aria-label={t('loading')} />
              </div>
            ) : null}
            {list.more === 'error' && list.code ? (
              <div className="flex flex-col items-center gap-4 py-6">
                <SettingsErrorMessage code={list.code} />
                <PrimaryButton
                  fullWidth
                  onClick={() => {
                    trackUmami('settings_bookmarks_load_retry');
                    setList((current) => ({ ...current, more: 'idle' }));
                    void loadMore();
                  }}
                >
                  {t('retry')}
                </PrimaryButton>
              </div>
            ) : null}
            {list.cursor && list.more === 'idle' ? <LoadMoreSentinel onVisible={() => void loadMore()} /> : null}
          </>
        )}
      </div>

      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}

/** En haut de la liste, par réseau : les signets qui n'y sont pas encore, et ce qu'on peut y faire. */
export function BookmarksPendingBanner({
  network,
  count,
  right,
  sending = false,
  onSend,
  onReconnect,
}: {
  network: FeedPlatform;
  count: number;
  right: FeedBookmarksResponse['rights'][FeedPlatform];
  sending?: boolean;
  onSend: () => void;
  onReconnect: () => void;
}) {
  const t = useTranslations('v3Settings.bookmarksPage');
  const tFeed = useTranslations('v3Feed');
  const name = tFeed(`networks.${network}`);
  const canSend = right === 'ok' || right === 'unknown';
  const canReconnect = right === 'scope_missing' || right === 'reauth_required';
  return (
    <section className="flex flex-col gap-3 rounded-field border border-l-4 border-brand bg-surface-raised px-4 py-3">
      <p className="font-body text-caption leading-copy text-default">
        {canSend ? t('pending.send', { count, network: name }) : canReconnect ? t('pending.reconnect', { count, network: name }) : t('pending.notLinked', { count, network: name })}
      </p>
      {canSend ? (
        <PrimaryButton fullWidth loading={sending} loadingLabel={t('pending.sendAction', { network: name })} onClick={onSend}>
          {t('pending.sendAction', { network: name })}
        </PrimaryButton>
      ) : canReconnect ? (
        <PrimaryButton fullWidth onClick={onReconnect}>
          {t('pending.reconnectAction', { network: name })}
        </PrimaryButton>
      ) : null}
    </section>
  );
}

export function BookmarksEmpty() {
  const t = useTranslations('v3Settings.bookmarksPage');
  const router = useRouter();
  return (
    <div role="status" className="flex flex-col items-center gap-3 rounded-card bg-surface-raised px-6 py-8 text-center">
      <BookmarkSimple aria-hidden="true" focusable="false" size={32} className="text-on-bg-muted" />
      <p className="font-body text-body leading-[normal] font-bold text-title">{t('empty.title')}</p>
      <p className="font-body text-caption leading-copy text-default">{t('empty.body')}</p>
      <SecondaryButton fullWidth onClick={() => router.push(V3_APP_FEED_PATH)}>
        {t('empty.action')}
      </SecondaryButton>
    </div>
  );
}

/**
 * Une carte de la liste : le post relu au réseau (sa première image ; une vidéo, sa vignette en tête),
 * ou pourquoi il ne se relit pas — « Post supprimé » / « Vidéo supprimée ou rendue privée » quand le
 * réseau le dit (27/11 : le signet reste, « Retirer » écrit en toutes lettres ; on ne le retire jamais
 * tout seul), « Aperçu indisponible » quand il ne répond pas ; puis où en est le signet.
 */
export function BookmarkCard({ entry, date, removing, onRemove }: { entry: FeedBookmarkEntry; date: string; removing: boolean; onRemove: () => void }) {
  const t = useTranslations('v3Settings.bookmarksPage');
  const tFeed = useTranslations('v3Feed');
  const network = tFeed(`networks.${entry.platform}`);
  const href = safeHttpUrl(entry.url);
  const post = entry.post;
  const isVideo = entry.platform === 'youtube';
  const removed = !post && entry.unavailable === 'removed';
  const name = post?.displayName ?? post?.handle ?? entry.author ?? network;
  const handle = post?.handle && post.handle !== name ? post.handle : null;
  const status = t(`status.${bookmarkStatusKey(entry)}`, { network });
  const [imageFailed, setImageFailed] = useState(false);
  const picture = post?.media ? safeHttpUrl(post.media.url) : null;
  const title = post ? post.text.trim() : '';

  const image =
    picture && !imageFailed ? (
      <span className="pointer-events-none relative block aspect-video w-full overflow-hidden rounded-tile bg-surface-sunken">
        {/* eslint-disable-next-line @next/next/no-img-element -- vignette YouTube, CDN Bluesky ou instance quelconque. */}
        <img src={picture} alt={isVideo ? '' : (post?.media?.alt ?? '')} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} className="absolute inset-0 size-full object-cover" />
      </span>
    ) : null;

  return (
    <article className="relative flex flex-col gap-2 rounded-card bg-surface-raised p-4">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackUmami('settings_bookmark_open_click', { network: entry.platform })}
          aria-label={post ? (isVideo ? t('openVideo', { title: title || t('videoUntitled'), name }) : t('open', { name, network })) : t('openUnavailable', { network })}
          className="absolute inset-0 rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        />
      ) : null}
      {post && isVideo ? (
        <>
          {image}
          <div className="pointer-events-none flex min-w-0 flex-col gap-0.5">
            <p className="font-body text-label leading-[1.3] font-bold break-words text-title">{title || t('videoUntitled')}</p>
            {post.displayName ? <span className="truncate font-body text-micro leading-[normal] font-medium text-subtle">{post.displayName}</span> : null}
          </div>
        </>
      ) : post ? (
        <>
          <div className="pointer-events-none flex min-w-0 items-center gap-3">
            <ContactAvatar name={name} avatarUrl={safeHttpUrl(post.avatarUrl)} community={null} backdrop="surface" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-display text-body leading-[normal] text-title">{name}</span>
              {handle ? <span className="truncate font-body text-micro leading-[normal] font-medium text-subtle">{handle}</span> : null}
            </div>
          </div>
          {post.text ? <p className="pointer-events-none font-body text-label leading-[1.3] break-words whitespace-pre-line text-strong">{post.text}</p> : null}
          {image}
        </>
      ) : removed ? (
        <div className="pointer-events-none flex flex-col gap-1">
          <p className="font-body text-body leading-[normal] font-bold text-title">{isVideo ? t('removed.titleVideo') : t('removed.title')}</p>
          <p className="font-body text-caption leading-copy text-subtle">
            {isVideo
              ? entry.author
                ? t('removed.bodyVideoAuthor', { author: entry.author })
                : t('removed.bodyVideo')
              : entry.author
                ? t('removed.bodyAuthor', { author: entry.author, network })
                : t('removed.body', { network })}
          </p>
        </div>
      ) : (
        <div className="pointer-events-none flex flex-col gap-1">
          <p className="font-body text-body leading-[normal] font-bold text-title">{t('unavailable.title')}</p>
          <p className="font-body text-caption leading-copy text-subtle">
            {entry.author ? t('unavailable.bodyAuthor', { author: entry.author, network }) : t('unavailable.body', { network })}
          </p>
        </div>
      )}
      <footer className="flex items-center gap-3 pt-1">
        <p className="pointer-events-none min-w-0 flex-1 font-body text-micro leading-copy font-medium text-subtle">
          {status} · {date}
        </p>
        <button
          type="button"
          aria-label={t('remove', { name })}
          aria-busy={removing || undefined}
          disabled={removing}
          onClick={onRemove}
          className={clsx(
            'relative z-10 -my-3 inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-pill text-brand',
            removed && 'px-2 font-body text-label leading-flat font-bold',
            'transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive disabled:opacity-50 motion-reduce:transition-none',
          )}
        >
          <BookmarkSimple aria-hidden="true" focusable="false" size={20} weight="fill" />
          {/* Un post qui n'existe plus : le geste est dit en toutes lettres (27/11). */}
          {removed ? <span>{t('removed.remove')}</span> : null}
        </button>
      </footer>
    </article>
  );
}
