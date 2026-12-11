'use client';

import { useLocale } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { FeedActionSheet } from '@/components/v3/feed/FeedActionSheet';
import { FeedBookmarkSheet } from '@/components/v3/feed/FeedBookmarkSheet';
import { FeedPostCard, shownMedia } from '@/components/v3/feed/FeedPostCard';
import { FeedPostReplies } from '@/components/v3/feed/FeedPostReplies';
import { FeedQuoteCard } from '@/components/v3/feed/FeedQuoteCard';
import { FeedReportSheet, reportTargetOf, type FeedReportTarget } from '@/components/v3/feed/FeedReportSheet';
import { FeedVideoCard } from '@/components/v3/feed/FeedVideoCard';
import { useVideoShare } from '@/components/v3/feed/VideoShareProvider';
import { FeedVideoPlaybackProvider } from '@/components/v3/feed/FeedVideoPlayer';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { useFeedActions } from '@/hooks/useFeedActions';
import { useFeedBookmarks } from '@/hooks/useFeedBookmarks';
import { useRouter } from '@/i18n/navigation';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { FeedPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { markAppReturn, type AppReturnTarget } from '@/lib/v3/appReturn';
import { markBookmarkResend } from '@/lib/v3/bookmarkResend';
import type { FeedReply } from '@/lib/v3/feedReplies';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { trackUmami, type ProfileSource } from '@/lib/v3/umami';

/** D'où revient une connexion partie d'une carte de profil : l'écran qui l'a ouverte. */
const RETURN_TARGET: Record<ProfileSource, AppReturnTarget> = {
  relations: 'relations',
  feed: 'feed',
  search: 'search',
  community: 'community',
  map: 'community',
};

/**
 * Le dernier post d'une carte de profil, avec les gestes du feed (27/11, décidé par Fanny : « la
 * carte du feed » à la place du bloc compact « Dernier post » de David — ♡ ↻ réels, 💬 qui déplie
 * les réponses dessous et y répond, signet, « Signaler »). NON DESSINÉ, « À voir avec David ».
 *
 * Tout ce qu'il faut est ici, pour toute carte de profil de l'app (Relations, Feeds, Recherche,
 * fiche d'une communauté, carte) : la copie du post (états ±1 optimistes), les sheets de ♡ ↻, du
 * signet et du signalement, la reconnexion. Les réseaux liés viennent du layout de `/app`
 * (`ViewerAccountsProvider`). Mêmes événements Umami que le feed (`feed_like_click`…, la page dit
 * d'où) ; le tap sur la carte garde `profile_last_post_open`. `onPostChange` : l'écran qui a la
 * même carte ailleurs (le feed) la tient à jour. Signalé : la carte disparaît de la fiche.
 */
export function ProfilePostCard({
  post: initial,
  now,
  source,
  onPostChange,
  initialRepliesOpen = false,
  openOnNetwork = false,
}: {
  /**
   * Le tap ouvre le post sur son réseau (la fiche du post elle-même) ; sinon sa fiche, `/app/post/…`
   * (30/11). Une vidéo YouTube ouvre toujours YouTube.
   */
  openOnNetwork?: boolean;
  post: FeedPost;
  now: number;
  /** La fiche d'un post (27/11) : les réponses dépliées d'emblée. */
  initialRepliesOpen?: boolean;
  /** L'écran qui a ouvert la carte de profil ; sans lui (vitrines) : ni mesure, ni retour. */
  source?: ProfileSource;
  onPostChange?: (post: FeedPost) => void;
}) {
  const locale = useLocale();
  const router = useRouter();
  const { linked, reconnect } = useViewerAccounts();
  const [post, setPost] = useState(initial);
  const [repliesOpen, setRepliesOpen] = useState(initialRepliesOpen);
  const [hiddenReplies, setHiddenReplies] = useState<ReadonlySet<string>>(() => new Set());
  const [reportTarget, setReportTarget] = useState<FeedReportTarget | null>(null);
  const [reported, setReported] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  // Le même post relu ou tenu à jour par l'écran : la copie le suit ; un autre post : tout se referme.
  useEffect(() => {
    setPost(initial);
  }, [initial]);
  useEffect(() => {
    setRepliesOpen(initialRepliesOpen);
    setReported(false);
    // Un autre post seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.uri]);

  // La copie la plus récente, pour appliquer une mise à jour et prévenir l'écran une seule fois.
  const latest = useRef(post);
  latest.current = post;
  const updatePost = (uri: string, update: (current: FeedPost) => FeedPost) => {
    if (latest.current.uri !== uri) return;
    const next = update(latest.current);
    latest.current = next;
    setPost(next);
    onPostChange?.(next);
  };
  const actions = useFeedActions({ linked, updatePost });
  const bookmarks = useFeedBookmarks({ linked, updatePost });
  // « Partager » une vidéo (10/12) : la sheet Publier de l'app ; sans `source`, la fiche d'un post.
  const share = useVideoShare();

  const back = () => {
    if (source) markAppReturn(RETURN_TARGET[source]);
  };
  const connectNetwork = (network: FeedPlatform, event: 'feed_action_connect_click' | null = 'feed_action_connect_click') => {
    if (event) trackUmami(event, { network });
    back();
    router.push(V3_NETWORK_PATH);
  };
  const reconnectNetwork = async (network: FeedPlatform, event: 'feed_action_reconnect_click' | 'feed_reply_reconnect_click' | null = 'feed_action_reconnect_click') => {
    if (event) trackUmami(event, { network });
    back();
    setReconnecting(true);
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const openReport = () => {
    trackUmami('feed_report_open', { network: post.platform });
    setReportTarget(reportTargetOf(post));
  };
  const openReplyReport = (reply: FeedReply) => {
    trackUmami('feed_report_open', { network: reply.platform });
    const name = reply.displayName?.trim() || (reply.handle ? `@${reply.handle.replace(/^@/, '')}` : '');
    setReportTarget({ platform: reply.platform, uri: reply.uri, variant: 'reply', preview: { name, avatarUrl: reply.avatarUrl, text: reply.text } });
  };
  const toggleReplies = (via: 'button' | 'teaser' = 'button') => {
    if (!repliesOpen) trackUmami(via === 'teaser' ? 'feed_replies_teaser_click' : 'feed_replies_open', { network: post.platform });
    setRepliesOpen((open) => !open);
  };
  const onOpenPost = source ? () => trackUmami('profile_last_post_open', { network: post.platform, source }) : undefined;

  return (
    <>
      {/* Les vidéos se lisent ici, comme dans Feeds (30/11) ; une seule à la fois dans toute l'app. */}
      <FeedVideoPlaybackProvider>
        {reported ? null : post.platform === 'youtube' ? (
          <FeedVideoCard
            post={post}
            now={now}
            onReport={openReport}
            onBookmark={() => void bookmarks.toggle(post)}
            bookmarkPending={bookmarks.isPending(post.uri)}
            onShare={share && post.platform === 'youtube' ? () => share.openShare(post, source ? 'profile' : 'post') : undefined}
            onOpenPost={onOpenPost}
            playVideos
          />
        ) : (
          <FeedPostCard
            post={post}
            now={now}
            onAction={(action) => void actions.act(post, action)}
            pending={{ like: actions.isPending(post.uri, 'like'), repost: actions.isPending(post.uri, 'repost') }}
            onReport={openReport}
            onReplies={() => toggleReplies()}
            onTeaser={() => toggleReplies('teaser')}
            repliesOpen={repliesOpen}
            replies={
              repliesOpen ? (
                <FeedPostReplies
                  post={post}
                  linked={linked}
                  reconnecting={reconnecting}
                  onConnect={(network) => connectNetwork(network, null)}
                  onReconnect={(network) => void reconnectNetwork(network, 'feed_reply_reconnect_click')}
                  onReport={openReplyReport}
                  onCollapse={() => toggleReplies()}
                  hidden={hiddenReplies}
                  now={now}
                  onCountChange={(update) => updatePost(post.uri, (current) => ({ ...current, replies: update(current.replies) }))}
                />
              ) : null
            }
            onBookmark={() => void bookmarks.toggle(post)}
            bookmarkPending={bookmarks.isPending(post.uri)}
            quote={post.quote ? <FeedQuoteCard quote={post.quote} compactMedia={shownMedia(post.media).length > 0} openInApp /> : null}
            onOpenPost={onOpenPost}
            openInApp={!openOnNetwork}
            playVideos
          />
        )}
      </FeedVideoPlaybackProvider>

      <FeedActionSheet
        state={actions.sheet}
        busy={reconnecting}
        onOpenChange={(open) => {
          if (open || reconnecting) return;
          if (actions.sheet) trackUmami('feed_action_cancel', { network: actions.sheet.network });
          actions.closeSheet();
        }}
        onConnect={() => actions.sheet && connectNetwork(actions.sheet.network)}
        onReconnect={() => actions.sheet && void reconnectNetwork(actions.sheet.network)}
        onRetry={() => {
          if (actions.sheet) trackUmami('feed_action_retry', { network: actions.sheet.network });
          actions.retry();
        }}
      />
      <FeedBookmarkSheet
        state={bookmarks.sheet}
        busy={reconnecting}
        onOpenChange={(open) => {
          if (open || reconnecting) return;
          bookmarks.closeSheet();
        }}
        onReconnect={() => {
          const sheet = bookmarks.sheet;
          if (!sheet || sheet.network === 'youtube') return;
          trackUmami('feed_bookmark_reconnect_click', { network: sheet.network });
          markBookmarkResend(sheet.network);
          void reconnectNetwork(sheet.network, null);
        }}
        onRetry={() => {
          if (bookmarks.sheet) trackUmami('feed_bookmark_retry', { network: bookmarks.sheet.network });
          bookmarks.retry();
        }}
      />
      <FeedReportSheet
        post={reportTarget}
        onOpenChange={(open) => {
          if (!open) setReportTarget(null);
        }}
        onReported={(target) => {
          if (target.variant === 'reply') setHiddenReplies((current) => new Set(current).add(target.uri));
          else setReported(true);
        }}
      />
    </>
  );
}
