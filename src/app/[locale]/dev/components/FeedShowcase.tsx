'use client';

import clsx from 'clsx';
import { useEffect, useState, type ReactNode } from 'react';
import { EndFeedError, EndFeedNoPost, EndFeedNoVerified, EndFeedUpToDate } from '@/components/v3/feed/EndFeed';
import { FeedActionSheet, FeedActionSheetContent, type FeedActionSheetState } from '@/components/v3/feed/FeedActionSheet';
import { FeedBookmarkSheetContent } from '@/components/v3/feed/FeedBookmarkSheet';
import type { FeedBookmarkSheetState } from '@/hooks/useFeedBookmarks';
import { applyBookmark, isBookmarked } from '@/lib/v3/feedBookmarkScreen';
import { FeedComposeButton } from '@/components/v3/feed/FeedComposeButton';
import { FeedComposeSheet, FeedComposeSheetContent, type FeedComposeSheetContentProps } from '@/components/v3/feed/FeedComposeSheet';
import { FeedPostRepliesView } from '@/components/v3/feed/FeedPostReplies';
import type { FeedPostRepliesState, RepliesLoad, ReplySendStatus, ReplyTarget } from '@/hooks/useFeedReplies';
import { sortReplies, type FeedReply, type FeedRepliesResponse, type RepliesSort } from '@/lib/v3/feedReplies';
import type { ComposeImageItem } from '@/hooks/useFeedCompose';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { composeBlocker } from '@/lib/v3/feedCompose';
import { FeedSubHeader, FeedTimeCapsule } from '@/components/v3/feed/FeedHeader';
import { FeedPostCard, FeedPostSkeleton } from '@/components/v3/feed/FeedPostCard';
import { FeedQuoteCard } from '@/components/v3/feed/FeedQuoteCard';
import { FeedReportSheet, FeedReportSheetContent, reportTargetOf, type FeedReportPreview, type FeedReportSheetStatus, type FeedReportTarget } from '@/components/v3/feed/FeedReportSheet';
import { FeedTabs } from '@/components/v3/feed/FeedTabs';
import { FeedVideoCard } from '@/components/v3/feed/FeedVideoCard';
import { useVideoShareSlots, type VideoSharePreviewData } from '@/components/v3/feed/VideoShareParts';
import { videoShareTexts } from '@/lib/v3/feedVideoShare';
import { FeedVideoPlaybackProvider } from '@/components/v3/feed/FeedVideoPlayer';
import { FallbackToast, FeedNoticeBox, NewPostsToast, StaleToast } from '@/components/v3/feed/FeedToast';
import { StickyScreenHeader } from '@/components/v3/StickyScreenHeader';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import type { ProfileItem } from '@/lib/types/feedAuthor';
import { provisionalProfile } from '@/lib/v3/feedAuthor';
import type { FeedNetworkPost, FeedPost, FeedQuote, FeedVideoPost } from '@/lib/types/feed';
import type { FeedAction } from '@/lib/types/feedActions';
import type { FeedReportReason } from '@/lib/v3/feedReport';
import { GLOBAL_PILL, PERSONAL_PILL, applyFeedAction, feedPills, isActionActive, nextFeed, type FeedPill } from '@/lib/v3/feedScreen';

/*
 * Feeds v3 (/app/feed, F7) : tous les états des composants de src/components/v3/feed, dessinés et
 * inventés, et les variantes de textes à choisir. Données fictives.
 */

const noop = () => undefined;
export const NOW = Date.parse('2026-10-06T12:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

// Image de démonstration embarquée (aucun appel réseau depuis la page de dev).
export const PICTURE = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="490"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5257f9"/><stop offset="1" stop-color="#d6346f"/></linearGradient></defs><rect width="680" height="490" fill="url(#g)"/></svg>',
)}`;
// safeHttpUrl refuse `data:` : la carte de démonstration reçoit une adresse https qui ne charge rien
// hors ligne ; l'image embarquée ne sert qu'aux tuiles posées à la main plus bas.
const REMOTE_PICTURE = 'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:demo/demo@jpeg';

export function post(over: Partial<FeedNetworkPost> = {}): FeedNetworkPost {
  return {
    platform: 'bluesky',
    uri: 'at://did:plc:demo/app.bsky.feed.post/1',
    url: 'https://bsky.app/profile/sport.fr/post/1',
    handle: 'sport.fr',
    displayName: 'Sport FR',
    avatarUrl: null,
    text: 'Le cluster Sport s’étend vers de nouvelles interactions transfrontalières.',
    createdAt: ago(6 * HOUR),
    likes: 24_000,
    reposts: 1234,
    replies: 9,
    media: [],
    actions: { liked: false, reposted: false },
    twin: null,
    ...over,
  };
}

/** Une vidéo YouTube d'une personne morale (Y3), comme la route la sert. */
export function video(over: Partial<FeedVideoPost> = {}): FeedVideoPost {
  return {
    platform: 'youtube',
    uri: 'https://www.youtube.com/watch?v=demo0000001',
    url: 'https://www.youtube.com/watch?v=demo0000001',
    handle: 'FRANCE24',
    displayName: 'FRANCE 24',
    avatarUrl: null,
    text: 'Le journal de l’Afrique : les élections au Cameroun, en direct de Yaoundé',
    createdAt: ago(3 * HOUR),
    likes: 0,
    reposts: 0,
    replies: 0,
    media: [],
    actions: { liked: false, reposted: false },
    twin: null,
    author: null,
    authorKey: 'x:1234567',
    views: 12_400,
    channelHandle: 'FRANCE24',
    ...over,
  };
}

// Une vignette qui ne charge jamais (domaine `.invalid`) : la tuile se retire, comme une vignette
// supprimée ou bloquée. Aucune requête ne part vers YouTube depuis la page de dev.
export const BROKEN_THUMBNAIL = { url: 'https://thumbnail.invalid/vi/demo/hqdefault.jpg', alt: null, type: 'video/youtube' };

/**
 * La carte vidéo avec une vignette qui charge : une image de l'app (MediaTile n'accepte que
 * http(s), d'où l'adresse complète, connue une fois la page montée).
 */
function VideoWithThumbnail({ over, onReport, onOpenAuthor }: { over?: Partial<FeedVideoPost>; onReport?: () => void; onOpenAuthor?: () => void }) {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  const media = origin ? [{ url: `${origin}/v3/landing/galaxy-dark.png`, alt: null, type: 'video/youtube' }] : [];
  return <FeedVideoCard post={video({ media, ...over })} now={NOW} onReport={onReport} onOpenAuthor={onOpenAuthor} />;
}

/**
 * Le lecteur du feed (17/11 ; non dessiné). Les adresses à lire sont fictives : un tap sur
 * la vidéo Bluesky montre l'échec (l'image revient, le tap ouvre alors le post) ; la vidéo YouTube
 * charge le vrai lecteur intégré au tap (seul appel réseau de la démo, après le tap).
 */
function VideoPlayerDemo() {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  if (!origin) return null;
  const still = `${origin}/v3/landing/galaxy-dark.png`;
  const bluesky = post({
    uri: 'demo:video:bsky',
    text: 'Une vidéo Bluesky : le tap sur l’image la lance ici (adresse fictive : elle échoue, l’image revient).',
    media: [{ url: still, alt: 'Une galaxie', type: 'video/*', play: 'https://video.invalid/watch/demo/playlist.m3u8' }],
  });
  const mastodon = post({
    uri: 'demo:video:masto',
    platform: 'mastodon',
    handle: 'demo@mamot.fr',
    text: 'Une vidéo Mastodon sans adresse à lire : le rond reste un repère, le tap ouvre le post.',
    media: [{ url: still, alt: null, type: 'video/*' }],
  });
  const youtube = video({ uri: 'demo:video:yt', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', media: [{ url: still, alt: null, type: 'video/youtube' }] });
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Screen className="flex w-[412px] flex-col gap-3 p-5">
        <FeedVideoPlaybackProvider>
          <FeedPostCard post={bluesky} now={NOW} onAction={noop} playVideos />
          <FeedPostCard post={mastodon} now={NOW} onAction={noop} playVideos />
          <FeedVideoCard post={youtube} now={NOW} playVideos />
        </FeedVideoPlaybackProvider>
      </Screen>
      <Screen className="flex w-[412px] flex-col gap-3 p-5">
        <FeedPostCard post={bluesky} now={NOW} onAction={noop} />
        <FeedVideoCard post={youtube} now={NOW} />
      </Screen>
    </div>
  );
}

const TWIN = { platform: 'mastodon' as const, uri: 'https://mamot.fr/@sport/1', url: 'https://mamot.fr/@sport/1', actions: { liked: false, reposted: false } };

const PILLS = feedPills({ mine: 3, communities: [{ id: 3, mine: true }, { id: 0, mine: false }, { id: 1, mine: false }, { id: 6, mine: false }, { id: 42, mine: false }] });
const PILLS_NO_COMMUNITY = feedPills({ mine: null, communities: [{ id: 0, mine: false }, { id: 1, mine: false }, { id: 2, mine: false }] });

/* ── Publier un post (bouton +, 04/11) : non dessiné ─────────────────────────────────────────── */

export const COMPOSE_LIMITS = {
  bluesky: { maxCharacters: 300, maxImages: 4 },
  mastodon: { maxCharacters: 500, urlLength: 23, maxImages: 4 },
  sharesPosts: true,
};
export const COMPOSE_BASE: Omit<FeedComposeSheetContentProps, 'status'> = {
  available: ['bluesky', 'mastodon'],
  limits: COMPOSE_LIMITS,
  text: 'Nouvelle carte des communautés sur GPS.social : https://gps.social/app/communaute',
  networks: ['bluesky', 'mastodon'],
  published: {},
  images: [],
  imageError: null,
  blocker: null,
  onTextChange: noop,
  onToggleNetwork: noop,
  onAddFiles: noop,
  onRemoveImage: noop,
  onAltChange: noop,
  onPublish: noop,
  onCancel: noop,
  onRetry: noop,
  onReconnect: noop,
  onOpenPost: noop,
  onResultClose: noop,
};
const COMPOSE_IMAGE: ComposeImageItem = { id: 'img-1', previewUrl: PICTURE, status: 'ready', blob: null, width: 680, height: 490, alt: '' };
const PUBLISHED_BLUESKY = { bluesky: { network: 'bluesky' as const, uri: 'at://did:plc:demo/app.bsky.feed.post/3l', url: 'https://bsky.app/profile/did:plc:demo/post/3l' } };
export const PUBLISHED_BOTH = { ...PUBLISHED_BLUESKY, mastodon: { network: 'mastodon' as const, uri: 'https://piaille.fr/users/demo/statuses/1', url: 'https://piaille.fr/@demo/1' } };

const COMPOSE_STATES: { label: string; error?: boolean; props: Partial<FeedComposeSheetContentProps> & Pick<FeedComposeSheetContentProps, 'status'> }[] = [
  { label: 'trop long pour Bluesky, une image sans description', props: { status: { kind: 'editing' }, text: 'x'.repeat(320), images: [COMPOSE_IMAGE], blocker: 'tooLong' } },
  { label: 'Bluesky déjà publié, image illisible', props: { status: { kind: 'editing' }, published: PUBLISHED_BLUESKY, imageError: 'unreadable' } },
  { label: 'publication en cours', props: { status: { kind: 'sending' }, images: [{ ...COMPOSE_IMAGE, alt: 'Dégradé violet et rose' }, { ...COMPOSE_IMAGE, id: 'img-2', status: 'preparing' }] } },
  { label: 'publié, la personne partage ses posts', props: { status: { kind: 'done' }, published: PUBLISHED_BOTH } },
  { label: 'publié, la personne ne partage pas ses posts', props: { status: { kind: 'done' }, published: PUBLISHED_BLUESKY, limits: { ...COMPOSE_LIMITS, sharesPosts: false } } },
  { label: 'publié sur Bluesky, Mastodon en panne', error: true, props: { status: { kind: 'failed', failure: { network: 'mastodon', code: 'ERR_FEED_NETWORK_UNAVAILABLE', kind: 'retry' }, failed: ['mastodon'] }, published: PUBLISHED_BLUESKY } },
  { label: 'Mastodon à reconnecter', error: true, props: { status: { kind: 'failed', failure: { network: 'mastodon', code: 'ERR_AUTH_REAUTH_REQUIRED', kind: 'reconnect' }, failed: ['mastodon'] } } },
  { label: 'trop long pour l’instance', error: true, props: { status: { kind: 'failed', failure: { network: 'mastodon', code: 'ERR_FEED_POST_TOO_LONG', kind: 'close' }, failed: ['mastodon'] } } },
  { label: 'compte Fediverse', error: true, props: { status: { kind: 'failed', failure: { network: 'mastodon', code: 'ERR_FEED_SCOPE_MISSING', kind: 'unavailable' }, failed: ['mastodon'] } } },
  { label: 'quota du réseau', error: true, props: { status: { kind: 'failed', failure: { network: 'bluesky', code: 'ERR_FEED_NETWORK_RATE_LIMITED', kind: 'later' }, failed: ['bluesky'] } } },
];

/** La sheet de rédaction telle qu'à l'écran : blanche, posée en bas d'un fil voilé (--color-overlay-strong). */
function ComposeFrame({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div className="relative flex h-[680px] w-full max-w-[412px] flex-col justify-end overflow-hidden rounded-card bg-page">
      <div aria-hidden="true" className="absolute inset-0 flex flex-col gap-3 p-4">
        <FeedPostSkeleton withMedia />
        <FeedPostSkeleton />
      </div>
      <div aria-hidden="true" className="absolute inset-0 bg-overlay-strong" />
      <div className={clsx('v3-sheet relative flex max-h-[92%] flex-col overflow-hidden rounded-t-sheet bg-surface shadow-modal', error && 'border-t border-l-4 border-error')}>{children}</div>
    </div>
  );
}

/** La sheet de rédaction, essayable : on tape, on coche, on ajoute des images ; rien ne part. */
function LiveCompose() {
  const [text, setText] = useState('');
  const [networks, setNetworks] = useState<FeedPlatform[]>(['bluesky', 'mastodon']);
  const [images, setImages] = useState<ComposeImageItem[]>([]);
  const [sent, setSent] = useState(false);
  const blocker = composeBlocker({ text, networks, images }, COMPOSE_LIMITS);
  const [real, setReal] = useState(false);
  const reset = () => {
    setText('');
    setImages([]);
    setSent(false);
    setReal(false);
  };
  const content: FeedComposeSheetContentProps = {
    ...COMPOSE_BASE,
    status: sent ? { kind: 'done' } : { kind: 'editing' },
    published: sent ? Object.fromEntries(networks.map((network) => [network, PUBLISHED_BOTH[network]])) : {},
    text,
    networks,
    images,
    blocker,
    onTextChange: setText,
    onToggleNetwork: (network) => setNetworks((current) => (current.includes(network) ? current.filter((entry) => entry !== network) : [...current, network])),
    onAddFiles: (files) =>
      setImages((current) => [
        ...current,
        ...Array.from(files).slice(0, 4 - current.length).map((file, index) => ({ ...COMPOSE_IMAGE, id: `${Date.now()}-${index}`, previewUrl: URL.createObjectURL(file) })),
      ]),
    onRemoveImage: (id) => setImages((current) => current.filter((image) => image.id !== id)),
    onAltChange: (id, alt) => setImages((current) => current.map((image) => (image.id === id ? { ...image, alt } : image))),
    onPublish: () => setSent(true),
    onCancel: reset,
    onResultClose: reset,
  };
  return (
    <div className="flex flex-col gap-3">
      {/* La vraie sheet (BottomSheet dialog) : par le bas sous 1024 px, centrée au-dessus (10/11). */}
      <SecondaryButton backdrop="page" onClick={() => setReal(true)}>
        Ouvrir dans la vraie sheet
      </SecondaryButton>
      <ComposeFrame>
        <FeedComposeSheetContent {...content} />
      </ComposeFrame>
      <FeedComposeSheet open={real} onDismiss={() => setReal(false)} {...content} />
    </div>
  );
}


/* ── Partager une vidéo YouTube (10/12) : non dessiné ──────────────────────────────────────────── */

export const SHARE_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
export const SHARE_TITLE = 'Climat : ce que disent les derniers relevés de l’Arctique';

/** La sheet « Partager la vidéo » dans un état donné (les mêmes `slots` que `VideoShareProvider`). */
function ShareComposeState({ state }: { state: 'editing' | 'tooLong' | 'noNetwork' | 'done' }) {
  const [text, setText] = useState(state === 'tooLong' ? `${SHARE_TITLE} ${'x'.repeat(420)}` : SHARE_TITLE);
  const noNetwork = state === 'noNetwork';
  const networks: FeedPlatform[] = noNetwork ? [] : ['bluesky', 'mastodon'];
  const limits = state === 'tooLong' ? { ...COMPOSE_LIMITS, mastodon: { maxCharacters: 450, urlLength: 23, maxImages: 4 } } : COMPOSE_LIMITS;
  const texts = videoShareTexts(text, SHARE_URL);
  const preview: VideoSharePreviewData = { title: SHARE_TITLE, name: 'France 24', handle: '@FRANCE24', thumbnail: PICTURE };
  const slots = useVideoShareSlots({ noNetwork, pending: networks, preview, onConnect: noop });
  return (
    <ComposeFrame>
      <FeedComposeSheetContent
        {...COMPOSE_BASE}
        available={networks}
        limits={limits}
        networks={networks}
        text={text}
        texts={texts}
        onTextChange={setText}
        blocker={noNetwork ? 'noNetwork' : composeBlocker({ text, networks, images: [], texts }, limits)}
        status={state === 'done' ? { kind: 'done' } : { kind: 'editing' }}
        published={state === 'done' ? PUBLISHED_BOTH : {}}
        slots={slots}
      />
    </ComposeFrame>
  );
}

/* ── Réponses d'un post (26/11 ; esquisse « À voir avec David », cas 16) ─────────────────────── */

export const REPLY_POST = post({
  replies: 6,
  twin: { platform: 'mastodon', uri: 'https://piaille.fr/@sport/1', url: 'https://piaille.fr/@sport/1', actions: { liked: false, reposted: false } },
});

export function demoReply(over: Partial<FeedReply> & Pick<FeedReply, 'uri'>): FeedReply {
  return {
    platform: 'bluesky',
    parentUri: null,
    depth: 1,
    url: 'https://bsky.app/profile/alice/post/1',
    createdAt: ago(2 * HOUR),
    available: true,
    handle: 'alice.bsky.social',
    displayName: 'Alice',
    avatarUrl: null,
    text: 'Ça confirme ce qu’on voyait dans les données de septembre.',
    mine: false,
    member: false,
    followed: false,
    likes: 0,
    liked: false,
    media: [],
    ...over,
  };
}

export const DEMO_REPLIES: FeedReply[] = [
  demoReply({ uri: 'a', member: true, likes: 12, liked: true, media: [{ url: PICTURE, alt: 'un graphique', type: 'image/jpeg' }] }),
  demoReply({ uri: 'b', likes: 3, platform: 'mastodon', parentUri: 'a', depth: 2, handle: 'bruno@piaille.fr', displayName: 'Bruno', createdAt: ago(HOUR), text: 'Source ? Je n’ai pas trouvé le rapport.' }),
  demoReply({ uri: 'c', parentUri: 'a', depth: 2, createdAt: ago(50 * MIN), text: 'Lien dans le post d’origine : https://exemple.org/rapport' }),
  demoReply({ uri: 'd', available: false, handle: null, displayName: null, text: '', createdAt: ago(40 * MIN) }),
  demoReply({ uri: 'e', member: true, followed: true, likes: 2, platform: 'mastodon', handle: 'chloe@mastodon.social', displayName: 'Chloé', createdAt: ago(20 * MIN), text: 'Très intéressant, merci 🙏' }),
];

export const DEMO_THREADS: FeedRepliesResponse = {
  threads: [
    { platform: 'bluesky', uri: REPLY_POST.uri, replies: 4, checkedAt: ago(3 * MIN), pending: false },
    { platform: 'mastodon', uri: 'https://piaille.fr/@sport/1', replies: 2, checkedAt: ago(3 * MIN), pending: false },
  ],
  replies: DEMO_REPLIES,
};

/** Un état du bloc des réponses, sans hook ni appel (la vitrine). */
export function repliesState(over: Partial<FeedPostRepliesState> = {}): FeedPostRepliesState {
  const load: RepliesLoad = { kind: 'ready', data: DEMO_THREADS };
  return {
    post: REPLY_POST,
    load,
    retryLoad: noop,
    replies: DEMO_REPLIES,
    expanded: false,
    expand: noop,
    target: { kind: 'post' },
    replyTo: noop,
    text: '',
    setText: noop,
    networks: ['bluesky', 'mastodon'],
    toggleNetwork: noop,
    limits: COMPOSE_LIMITS,
    canSend: false,
    tooLong: false,
    status: { kind: 'editing' },
    submit: noop,
    retry: noop,
    dismissFailure: noop,
    sentOn: [],
    sort: 'recent',
    setSort: noop,
    like: async () => undefined,
    likePending: new Set(),
    likeFailure: null,
    dismissLikeFailure: noop,
    images: [],
    imageError: null,
    addFiles: noop,
    removeImage: noop,
    setAlt: noop,
    deleted: new Set(),
    deletedHere: 0,
    deleteAsk: null,
    deletePending: new Set(),
    deleteFailure: null,
    askDelete: noop,
    cancelDelete: noop,
    confirmDelete: async () => undefined,
    dismissDeleteFailure: noop,
    ...over,
  };
}

export const LINKED_BOTH: Record<FeedPlatform, boolean> = { bluesky: true, mastodon: true };

/** Un post dont le 💬 déplie les réponses dessous, essayable : répondre (rien ne part), voir plus, masquer. */
function LiveReplies() {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<ReplyTarget>({ kind: 'post' });
  const [text, setText] = useState('');
  const [mine, setMine] = useState<FeedReply[]>([]);
  const [networks, setNetworks] = useState<FeedPlatform[]>(['bluesky', 'mastodon']);
  const [sort, setSort] = useState<RepliesSort>('recent');
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const all = [...DEMO_REPLIES, ...mine].map((reply) =>
    liked[reply.uri] === undefined || liked[reply.uri] === reply.liked
      ? reply
      : { ...reply, liked: liked[reply.uri], likes: Math.max(0, (reply.likes ?? 0) + (liked[reply.uri] ? 1 : -1)) },
  );
  const state = repliesState({
    replies: sortReplies(all, sort),
    sort,
    setSort,
    like: async (reply: FeedReply) => setLiked((current) => ({ ...current, [reply.uri]: !(current[reply.uri] ?? reply.liked) })),
    expanded,
    expand: () => setExpanded(true),
    target,
    text,
    setText,
    networks: target.kind === 'reply' ? [target.reply.platform] : networks,
    toggleNetwork: (network: FeedPlatform) => setNetworks((current) => (current.includes(network) ? current.filter((entry) => entry !== network) : [...current, network])),
    canSend: text.trim().length > 0,
    replyTo: (reply: FeedReply | null) => setTarget(reply ? { kind: 'reply', reply } : { kind: 'post' }),
    submit: () => {
      const parent = target.kind === 'reply' ? target.reply : null;
      setMine((current) => [
        ...current,
        demoReply({ uri: `mine-${current.length}`, mine: true, text, createdAt: new Date(NOW).toISOString(), parentUri: parent ? (parent.depth === 2 ? parent.parentUri : parent.uri) : null, depth: parent ? 2 : 1 }),
      ]);
      setExpanded(true);
      setText('');
      setTarget({ kind: 'post' });
    },
  });
  return (
    <Screen className="p-3">
      <FeedPostCard
        post={REPLY_POST}
        now={NOW}
        onAction={noop}
        onReport={noop}
        onReplies={() => setOpen((current) => !current)}
        repliesOpen={open}
        replies={<FeedPostRepliesView state={state} linked={LINKED_BOTH} onConnect={noop} onReconnect={noop} onReport={noop} onCollapse={() => setOpen(false)} now={NOW} />}
      />
    </Screen>
  );
}

export const SEND_FAILED: ReplySendStatus = {
  kind: 'failed',
  failure: { network: 'mastodon', code: 'ERR_FEED_NETWORK_UNAVAILABLE', kind: 'retry' },
  failed: ['mastodon'],
};

const REPLIES_STATES: { label: string; state: FeedPostRepliesState; linked?: Record<FeedPlatform, boolean> }[] = [
  { label: 'tout déplié, répondre à une réponse (son seul réseau)', state: repliesState({ expanded: true, target: { kind: 'reply', reply: DEMO_REPLIES[0] }, networks: ['bluesky'], text: 'Oui, et la tendance continue en octobre.', canSend: true }) },
  { label: '♡ sur une réponse qui n’est pas parti', state: repliesState({ likeFailure: { uri: 'a', network: 'bluesky', code: 'ERR_AUTH_REAUTH_REQUIRED', kind: 'reconnect', undo: false } }) },
  { label: 'une image jointe, sa description à écrire', state: repliesState({ text: 'Voici celui d’octobre', images: [{ id: 'i1', previewUrl: PICTURE, status: 'ready', blob: null, width: 680, height: 490, alt: '' }] }) },
  { label: 'envoyée sur Bluesky, Mastodon en échec', state: repliesState({ status: SEND_FAILED, sentOn: ['bluesky'], text: 'Merci pour le lien' }) },
  { label: 'chargement', state: repliesState({ load: { kind: 'loading' }, replies: [] }) },
  { label: 'pas encore relues (le réseau en compte 3)', state: repliesState({ load: { kind: 'ready', data: { threads: [{ platform: 'bluesky', uri: REPLY_POST.uri, replies: 3, checkedAt: null, pending: true }], replies: [] } }, replies: [] }) },
  { label: 'relues, mais le reste ne se lit pas ici (le réseau en compte 1)', state: repliesState({ post: { ...REPLY_POST, replies: 1, twin: null }, load: { kind: 'ready', data: { threads: [{ platform: 'bluesky', uri: REPLY_POST.uri, replies: 1, checkedAt: ago(10 * MIN), pending: false }], replies: [] } }, replies: [] }) },
  { label: 'aucune réponse', state: repliesState({ post: { ...REPLY_POST, replies: 0, twin: null }, load: { kind: 'ready', data: { threads: [], replies: [] } }, replies: [], networks: ['bluesky'] }) },
  { label: 'aucune réponse, réseau pas lié', state: repliesState({ post: { ...REPLY_POST, replies: 0, twin: null }, load: { kind: 'ready', data: { threads: [], replies: [] } }, replies: [], networks: [] }), linked: { bluesky: false, mastodon: false } },
  { label: 'service muet', state: repliesState({ load: { kind: 'error', code: 'ERR_FEED_SERVICE_UNAVAILABLE' }, replies: [] }) },
];

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/** Colonne de la largeur de la maquette, sur le fond de page. */
function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page', className)}>{children}</div>;
}

/** `dialog` : la famille Publier / Signaler / Contacter, à ses couleurs (`.v3-sheet`, 10/11). */
const REPORT_PREVIEW: FeedReportPreview = { name: 'LDH', avatarUrl: null, text: 'Un post sans image ni réponse.' };

function Sheet({ children, error = false, dialog = false }: { children: ReactNode; error?: boolean; dialog?: boolean }) {
  return <div className={clsx('w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet', dialog && 'v3-sheet', error && 'border-t border-l-4 border-error')}>{children}</div>;
}

function LiveTabs({ pills, withVerified = false, verifiedOn = false }: { pills: typeof PILLS; withVerified?: boolean; verifiedOn?: boolean }) {
  const [active, setActive] = useState<FeedPill>(PERSONAL_PILL);
  // L'interrupteur « Vérifiés » (08/12) : il répond au tap, sans appel.
  const [verified, setVerified] = useState(verifiedOn);
  return (
    <FeedTabs
      pills={pills}
      active={active}
      onChange={setActive}
      panelId="demo-feed-panel"
      verified={withVerified ? { on: verified, onToggle: () => setVerified((on) => !on) } : undefined}
    />
  );
}

/** Un post dont les boutons répondent : ♡ et ↻ optimistes, sans appel. */
function LivePost({ initial }: { initial: FeedNetworkPost }) {
  const [value, setValue] = useState(initial);
  const toggle = (action: FeedAction) => setValue((current) => applyFeedAction(current, action, 'post', !isActionActive(current, action)));
  return <FeedPostCard post={value} now={NOW} onAction={toggle} />;
}

/** Un post et une vidéo dont le signet répond, sans appel (26/11). */
function LiveBookmark({ initial }: { initial: FeedPost }) {
  const [value, setValue] = useState(initial);
  const toggle = () => setValue((current) => applyBookmark(current, 'post', !isBookmarked(current)));
  return value.platform === 'youtube' ? (
    <FeedVideoCard post={value} now={NOW} onBookmark={toggle} onReport={noop} />
  ) : (
    <FeedPostCard post={value} now={NOW} onAction={noop} onBookmark={toggle} onReport={noop} />
  );
}

export const BOOKMARK_SHEETS: { label: string; state: FeedBookmarkSheetState }[] = [
  { label: 'reconnect — connexion Bluesky d’avant les signets (pas une erreur)', state: { kind: 'reconnect', network: 'bluesky', code: 'ERR_FEED_SCOPE_MISSING' } },
  { label: 'reconnect — session Mastodon à reconnecter', state: { kind: 'reconnect', network: 'mastodon', code: 'ERR_AUTH_REAUTH_REQUIRED' } },
  { label: 'failed — le réseau n’a pas répondu', state: { kind: 'failed', network: 'mastodon', code: 'ERR_FEED_NETWORK_UNAVAILABLE' } },
  { label: 'error — retrait impossible, réseau muet (« Réessayer »)', state: { kind: 'error', network: 'bluesky', code: 'ERR_FEED_NETWORK_UNAVAILABLE' } },
  { label: 'error — ERR_SRV_INTERNAL (« Fermer », support)', state: { kind: 'error', network: 'youtube', code: 'ERR_SRV_INTERNAL' } },
];

const ACTION_SHEETS: { label: string; note?: string; state: FeedActionSheetState }[] = [
  { label: 'connect — réseau du post non lié, ♡ (aucun appel, pas de code)', state: { action: 'like', network: 'bluesky', kind: 'connect', code: null } },
  { label: 'connect — ↻ sur un post Mastodon', state: { action: 'repost', network: 'mastodon', kind: 'connect', code: null } },
  {
    label: 'reconnect — ERR_FEED_SCOPE_MISSING, canReconnect: true',
    note: 'Compte Mastodon lié avant write:favourites : premier ♡. Un clic relance la connexion.',
    state: { action: 'like', network: 'mastodon', kind: 'reconnect', code: 'ERR_FEED_SCOPE_MISSING' },
  },
  { label: 'reconnect — ERR_AUTH_REAUTH_REQUIRED', state: { action: 'repost', network: 'bluesky', kind: 'reconnect', code: 'ERR_AUTH_REAUTH_REQUIRED' } },
  {
    label: 'unavailable — ERR_FEED_SCOPE_MISSING, canReconnect: false (compte Fediverse)',
    state: { action: 'like', network: 'mastodon', kind: 'unavailable', code: 'ERR_FEED_SCOPE_MISSING' },
  },
  { label: 'retry — ERR_FEED_NETWORK_UNAVAILABLE', state: { action: 'like', network: 'bluesky', kind: 'retry', code: 'ERR_FEED_NETWORK_UNAVAILABLE' } },
  { label: 'retry — hors ligne', state: { action: 'like', network: 'bluesky', kind: 'retry', code: 'ERR_NET_OFFLINE' } },
  { label: 'later — ERR_FEED_NETWORK_RATE_LIMITED (jamais une reconnexion)', state: { action: 'like', network: 'bluesky', kind: 'later', code: 'ERR_FEED_NETWORK_RATE_LIMITED' } },
  { label: 'close — ERR_FEED_POST_NOT_FOUND', state: { action: 'like', network: 'bluesky', kind: 'close', code: 'ERR_FEED_POST_NOT_FOUND' } },
  { label: 'close — ERR_FEED_POST_UNREACHABLE', state: { action: 'repost', network: 'mastodon', kind: 'close', code: 'ERR_FEED_POST_UNREACHABLE' } },
  { label: 'close — ERR_FEED_INSTANCE_DOWN', state: { action: 'repost', network: 'mastodon', kind: 'close', code: 'ERR_FEED_INSTANCE_DOWN' } },
  { label: 'close — ERR_SRV_INTERNAL (« Contacter le support »)', state: { action: 'like', network: 'bluesky', kind: 'close', code: 'ERR_SRV_INTERNAL' } },
];

function LiveActionSheet() {
  const [state, setState] = useState<FeedActionSheetState | null>(null);
  return (
    <div className="flex flex-wrap gap-4">
      <SecondaryButton backdrop="page" onClick={() => setState(ACTION_SHEETS[0].state)}>
        Ouvrir « Connecter Bluesky »
      </SecondaryButton>
      <SecondaryButton backdrop="page" onClick={() => setState(ACTION_SHEETS[5].state)}>
        Ouvrir une erreur à réessayer
      </SecondaryButton>
      <FeedActionSheet state={state} onOpenChange={(open) => !open && setState(null)} onConnect={noop} onReconnect={noop} onRetry={() => setState(null)} />
    </div>
  );
}

/* ── Signaler un post (F15 C2a) ─────────────────────────────────────────── */

const REPORT_SHEETS: { label: string; note?: string; error?: boolean; status: FeedReportSheetStatus; reason: FeedReportReason | null; comment: string }[] = [
  { label: 'formulaire vide (« Envoyer » inactif tant qu’aucun motif n’est choisi)', status: { kind: 'form' }, reason: null, comment: '' },
  { label: 'motif choisi et commentaire', status: { kind: 'form' }, reason: 'harassment', comment: 'Ce compte s’en prend à la même personne depuis trois jours.' },
  { label: '« Autre » sans précision (commentaire obligatoire, « Envoyer » inactif)', status: { kind: 'form' }, reason: 'other', comment: '' },
  { label: 'envoi en cours', status: { kind: 'sending' }, reason: 'spam', comment: '' },
  { label: 'envoyé', note: 'Le post a déjà disparu de la liste derrière la sheet.', status: { kind: 'sent' }, reason: 'spam', comment: '' },
  { label: 'erreur à réessayer — hors ligne', error: true, status: { kind: 'failed', code: 'ERR_NET_OFFLINE' }, reason: 'spam', comment: '' },
  { label: 'erreur — ERR_SRV_RATE_LIMITED', error: true, status: { kind: 'failed', code: 'ERR_SRV_RATE_LIMITED' }, reason: 'spam', comment: '' },
  { label: 'erreur — ERR_SRV_INTERNAL (jamais de « Réessayer », « Contacter le support »)', error: true, status: { kind: 'failed', code: 'ERR_SRV_INTERNAL' }, reason: 'spam', comment: '' },
];

/** « Signaler » sur de vrais posts : le bouton ouvre la vraie sheet, l'envoi est simulé. */
function LiveReport() {
  const [target, setTarget] = useState<FeedReportTarget | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [fail, setFail] = useState(false);
  const send = async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    return fail ? ({ ok: false, code: 'ERR_NET_OFFLINE' } as const) : ({ ok: true, data: {} } as const);
  };
  const demo = [
    post({ uri: 'demo:report:1', twin: TWIN }),
    post({ uri: 'demo:report:2', platform: 'mastodon', handle: 'ldh@piaille.fr', displayName: 'LDH', text: 'Un post sans image ni réponse.', media: [], replies: 0, likes: 0, reposts: 0 }),
  ].filter((entry) => !hidden.has(entry.uri));
  const videoReport = video({ uri: 'https://www.youtube.com/watch?v=demo0000002', url: 'https://www.youtube.com/watch?v=demo0000002', media: [BROKEN_THUMBNAIL] });
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-4">
        <SecondaryButton backdrop="page" onClick={() => setFail((value) => !value)}>
          {fail ? 'Envoi simulé : en échec' : 'Envoi simulé : réussi'}
        </SecondaryButton>
        <SecondaryButton backdrop="page" onClick={() => setHidden(new Set())}>
          Remettre les posts signalés
        </SecondaryButton>
      </div>
      <Screen className="flex flex-col gap-3 p-4">
        {demo.length === 0 && hidden.has(videoReport.uri) ? <p className="font-body text-caption leading-copy text-on-bg">Les deux posts et la vidéo sont signalés : ils ont quitté la liste.</p> : null}
        {demo.map((entry) => (
          <FeedPostCard key={entry.uri} post={entry} now={NOW} onAction={noop} onOpenAuthor={noop} onReport={() => setTarget(reportTargetOf(entry))} />
        ))}
        {hidden.has(videoReport.uri) ? null : (
          <FeedVideoCard post={videoReport} now={NOW} onReport={() => setTarget(reportTargetOf(videoReport))} />
        )}
      </Screen>
      <FeedReportSheet
        post={target}
        onOpenChange={(open) => !open && setTarget(null)}
        onReported={(reported) => setHidden((current) => new Set([...current, reported.uri]))}
        send={send}
      />
    </div>
  );
}

/** Profil d'un auteur tel que POST /api/contents/author le rend (F8). */
function authorProfile(over: Partial<ProfileItem> = {}): ProfileItem {
  return {
    id: 'i:demo',
    name: 'Sport FR',
    avatarUrl: null,
    community: 3,
    relation: null,
    accounts: [
      { network: 'bluesky', accountId: 'did:plc:demo', handle: 'sport.fr', instance: null, followedViaGps: false },
      { network: 'mastodon', accountId: '1', handle: 'sport@mamot.fr', instance: 'mamot.fr', followedViaGps: false },
    ],
    follow: null,
    becameFollowableAt: null,
    commonRelations: null,
    ...over,
  };
}

const AUTHOR_CARDS: { label: string; note?: string; item: ProfileItem; button?: { label: string; disabled?: boolean; loading?: boolean }; showRelation?: boolean; lastPost?: FeedPost }[] = [
  {
    label: 'chargement — ce que le post dit, le bouton en chargement à sa place',
    note: 'Affichée aussitôt au tap ; le profil arrive ensuite et le bouton prend son libellé.',
    item: provisionalProfile(post()),
    button: { label: 'Chargement du profil…', loading: true },
    lastPost: post(),
  },
  {
    label: 'personne morale ouverte depuis sa vidéo YouTube — son compte X, la description de sa chaîne, sa chaîne (lien), sans bouton',
    note: '27/10 : la carte de la recherche ; la chaîne vient de network.public_account_youtube. Sans identité, rien à suivre. 04/11 — NON DESSINÉ : la description de la chaîne (113), aperçu de 3 lignes / 200 caractères, « Lire la suite » / « Réduire », liens cliquables. Texte de démonstration.',
    item: {
      id: 'x:1994321', name: 'FRANCE 24', avatarUrl: null, community: 1, relation: null,
      accounts: [
        { network: 'twitter', accountId: '1994321', handle: 'FRANCE24', instance: null, followedViaGps: false },
        {
          network: 'youtube', accountId: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', handle: 'FRANCE 24', instance: null, followedViaGps: false,
          description: 'Chaîne d’information internationale en continu, en français.\nL’actualité du monde en direct, des reportages, des débats et des magazines, 24 heures sur 24 et 7 jours sur 7.\n\nRegardez-nous en direct : https://www.france24.com/fr/direct\nAbonnez-vous à notre lettre d’information : https://www.france24.com/fr/newsletters',
        },
      ],
      follow: null, becameFollowableAt: null, commonRelations: null,
    },
  },
  {
    label: 'personne morale — description courte : en entier, sans « Lire la suite »',
    note: '04/11 — NON DESSINÉ. Une chaîne sans description : rien (carte du dessus avant le 04/11).',
    item: {
      id: 'x:2', name: 'Ambassade de France au Kenya', avatarUrl: null, community: 3, relation: null,
      accounts: [
        { network: 'twitter', accountId: '2', handle: 'FranceinKenya', instance: null, followedViaGps: false },
        { network: 'youtube', accountId: 'UC9yxd98QDGS0zYhaH6fgJhA', handle: 'France In Kenya', instance: null, followedViaGps: false, description: 'Chaîne officielle de l’ambassade de France au Kenya.' },
      ],
      follow: null, becameFollowableAt: null, commonRelations: null,
    },
  },
  {
    label: 'auteur introuvable ou qui ne partage plus ses posts — ce que le post dit, sans bouton',
    item: provisionalProfile(post()),
    lastPost: post(),
  },
  {
    label: '« Suivre » — aucune relation, dernier post avec image',
    item: authorProfile(),
    button: { label: 'Suivre' },
    lastPost: post({ media: [{ url: PICTURE, alt: null, type: 'image/jpeg' }], createdAt: ago(10 * MIN) }),
  },
  {
    label: '« Suivre en retour » — il me suit',
    note: 'La maquette écrit « Suivre en retour » en lien à côté des icônes ; ici c’est le bouton (« Voir son réseau » n’existe pas).',
    item: authorProfile({ relation: 'follows_you' }),
    button: { label: 'Suivre en retour' },
    showRelation: true,
    lastPost: post(),
  },
  {
    label: '« Connecter Mastodon pour suivre » — aucun de ses réseaux n’est lié chez moi',
    item: authorProfile({ accounts: [{ network: 'mastodon', accountId: '1', handle: 'sport@mamot.fr', instance: 'mamot.fr', followedViaGps: false }] }),
    button: { label: 'Connecter Mastodon pour suivre' },
    lastPost: post({ platform: 'mastodon' }),
  },
  {
    label: '« Reconnecter Bluesky pour suivre » — mon compte est à reconnecter',
    item: authorProfile(),
    button: { label: 'Reconnecter Bluesky pour suivre' },
    lastPost: post(),
  },
  {
    label: '« Suivi en cours… » — dans le job de follow',
    item: authorProfile(),
    button: { label: 'Suivi en cours…', disabled: true },
    lastPost: post(),
  },
  {
    label: 'déjà suivi — pas de bouton, l’étiquette de relation',
    item: authorProfile({ relation: 'following', accounts: [{ network: 'bluesky', accountId: 'did:plc:demo', handle: 'sport.fr', instance: null, followedViaGps: true }] }),
    lastPost: post(),
  },
  {
    label: 'auteur hors graphe — carte réduite : pas de communauté',
    item: authorProfile({ community: null, name: 'Camille Martin' }),
    button: { label: 'Suivre' },
    lastPost: post({ text: '', likes: 0, reposts: 0 }),
  },
  {
    label: 'sans dernier post (Relations : contact qui ne partage pas ses posts)',
    item: authorProfile({ relation: 'mutual' }),
  },
];

// Citations (chantier reposts) : le post cité, disponible (deux membres consentants) ou non.
const QUOTE_OK: FeedQuote = {
  status: 'available',
  platform: 'bluesky',
  uri: 'at://did:plc:origine/app.bsky.feed.post/9',
  url: 'https://bsky.app/profile/climat.bsky.social/post/9',
  handle: 'climat.bsky.social',
  displayName: 'Camille Climat',
  text: 'Les relevés de septembre sont tombés : la mer Méditerranée a gardé plus de 26 °C pendant trois semaines, du jamais vu depuis le début des mesures. Le détail station par station dans le fil.',
  createdAt: ago(20 * HOUR),
  media: [{ url: REMOTE_PICTURE, alt: 'Carte des températures', type: 'image/jpeg' }],
};
const QUOTE_MASTODON: FeedQuote = {
  status: 'available',
  platform: 'mastodon',
  uri: 'https://piaille.fr/users/camille/statuses/1',
  url: 'https://piaille.fr/@camille/1',
  handle: 'camille@piaille.fr',
  displayName: null,
  text: 'Court.',
  createdAt: ago(3 * HOUR),
  media: [],
};
const QUOTE_GONE: FeedQuote = { status: 'unavailable', platform: 'bluesky', uri: 'at://did:plc:tiers/app.bsky.feed.post/3', url: 'https://bsky.app/profile/did:plc:tiers/post/3', reason: 'login_required' };
/** Les quatre cas du post cité, dans une colonne de la largeur donnée. */
function QuoteColumn({ width }: { width: string }) {
  return (
    <div className={clsx('max-w-full', width)}>
      <Screen className="flex flex-col gap-3 p-5">
        <FeedPostCard
          post={post({ uri: `q-${width}-1`, text: 'À lire absolument, et à partager autour de vous.', replies: 0 })}
          now={NOW}
          onAction={noop}
          onOpenAuthor={noop}
          onReport={noop}
          quote={<FeedQuoteCard quote={QUOTE_OK} />}
        />
        <FeedPostCard
          post={post({ uri: `q-${width}-2`, platform: 'mastodon', handle: 'paul@mamot.fr', displayName: 'Paul', text: 'Je ne suis pas d’accord, et voici pourquoi : la méthode compte autant que le résultat.', likes: 3, reposts: 0, replies: 1 })}
          now={NOW}
          onAction={noop}
          quote={<FeedQuoteCard quote={QUOTE_MASTODON} />}
        />
        <FeedPostCard
          post={post({ uri: `q-${width}-3`, text: 'Ce fil résume bien le débat de la semaine.', likes: 87, reposts: 12, replies: 4 })}
          now={NOW}
          onAction={noop}
          onReport={noop}
          quote={<FeedQuoteCard quote={QUOTE_GONE} />}
        />
        <FeedPostCard
          post={post({ uri: `q-${width}-4`, text: 'Ma photo du jour, et le post qui m’a donné envie de sortir.', media: [{ url: REMOTE_PICTURE, alt: 'Une plage', type: 'image/jpeg' }] })}
          now={NOW}
          onAction={noop}
          quote={<FeedQuoteCard quote={QUOTE_OK} compactMedia />}
        />
      </Screen>
    </div>
  );
}

const bold = (text: string) => <b className="font-bold">{text}</b>;

export function FeedParts() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo
        label="Signet (26/11) — sur un post et une vidéo, essayable"
        note="Non dessiné (esquisse « À voir avec David », Feeds, cas 15). BookmarkSimple de Phosphor (choisi le 26/11), à droite de 💬, plein en rose quand le post ou son jumeau est en signet ; aucun nombre. Une vidéo : chez GPS.social seulement."
      >
        <Screen className="flex flex-col gap-3 p-3">
          <LiveBookmark initial={post()} />
          <LiveBookmark initial={{ ...post(), bookmarked: true }} />
          <LiveBookmark initial={video()} />
        </Screen>
      </Demo>
      {BOOKMARK_SHEETS.map(({ label, state }) => (
        <Demo key={label} label={`FeedBookmarkSheet — ${label}`}>
          <Sheet error={state.kind === 'error'}>
            <FeedBookmarkSheetContent state={state} onReconnect={noop} onRetry={noop} onClose={noop} />
          </Sheet>
        </Demo>
      ))}

      <Demo label="FeedSubHeader — « N nouveaux posts en 48 h » (meta.windowPosts)" note="Figma SubHeader-relations, variante Feed (75:7343). « en 24H » de la maquette est une coquille. windowPosts null : rien.">
        <Screen className="flex flex-col gap-2 py-2">
          <FeedSubHeader windowPosts={1803} />
          <FeedSubHeader windowPosts={1} />
          <FeedSubHeader windowPosts={null} />
          <FeedSubHeader windowPosts={42} verified />
        </Screen>
      </Demo>

      <Demo
        label="L’interrupteur « Vérifiés » (08/12) — éteint, allumé"
        note="L’icône seule, à gauche de « Mes abonnements » (10/12), hors de la rangée qui défile ; il filtre la pastille en cours aux comptes Certifiés ou Vérifiés (feed calculé par le service). Phosphor SealCheck, en contour éteint, plein allumé ; le lecteur d’écran lit « Comptes vérifiés ou certifiés uniquement » (aria-pressed) ; desktop : une bulle au survol, comme 🌐 Global. Il répond au tap. Non dessiné."
      >
        <Screen className="flex flex-col gap-2 py-2">
          <LiveTabs pills={PILLS} withVerified />
          <LiveTabs pills={PILLS} withVerified verifiedOn />
        </Screen>
      </Demo>

      <Demo
        label="FeedTimeCapsule — la capsule de temps, ses libellés"
        note="Figma BtnTimeActive (75:7443, aujourd'hui 93:8077). « Mes feeds » n'est plus affiché (16/10) : la capsule flotte sous les pastilles et ne se montre que pendant le défilement et 3 s après (20/10 : « Maintenant » dès le premier geste). Pas un bouton. Libellés au-delà de « Maintenant » inventés."
      >
        <Screen className="flex flex-wrap gap-3 p-5">
          <FeedTimeCapsule marker={{ kind: 'now' }} visible />
          <FeedTimeCapsule marker={{ kind: 'hours', count: 1 }} visible />
          <FeedTimeCapsule marker={{ kind: 'hours', count: 13 }} visible />
          <FeedTimeCapsule marker={{ kind: 'yesterday' }} visible />
          <FeedTimeCapsule marker={{ kind: 'days', count: 2 }} visible />
        </Screen>
      </Demo>

      <Demo
        label="Desktop (09/11, « A ») — la communauté choisie en pastille, avec ✕"
        note="Le feed du panneau de l'accueil : Mes abonnements, Global et la communauté choisie sur la carte (un point à sa couleur, ✕ qui la retire — le feed d'avant revient, sur le post lu). Pas une pastille par communauté. Non dessiné."
      >
        <Screen>
          <FeedTabs
            pills={[...PILLS.filter((item) => item.pill.kind !== 'community'), { pill: { kind: 'community', id: 1 }, key: 'community:1', mine: false }]}
            active={{ kind: 'community', id: 1 }}
            onChange={noop}
            panelId="demo-feed-panel-desktop"
            onRemoveCommunity={noop}
          />
        </Screen>
      </Demo>

      <Demo
        label="En-tête collé de Feeds — la capsule par-dessus la liste"
        note="StickyScreenHeader : les pastilles seules restent collées ; la capsule flotte dessous, sans rien déplacer. Au défilement vers le bas, les pastilles partent avec la NavTab et la capsule se retrouve en haut de l'écran (20/10)."
      >
        <Screen className="relative">
          <StickyScreenHeader overlay={<FeedTimeCapsule marker={{ kind: 'hours', count: 3 }} visible />}>
            <LiveTabs pills={PILLS} />
          </StickyScreenHeader>
          <div className="px-5 pb-5">
            <FeedPostCard post={post({ uri: 'demo:overlay:1' })} now={NOW} onAction={noop} />
          </div>
        </Screen>
      </Demo>

      <Demo
        label="En-tête collé de Feeds — le bandeau « N nouveaux posts » par-dessus la liste"
        note="Figma ToastFeed NewPosts (75:7432). Centré sous les pastilles, à la largeur de son texte ; il ne pousse plus la liste (08/10). Quand il est là, la capsule ne s'affiche pas : il est une action, elle n'est qu'un repère."
      >
        <Screen className="relative">
          <StickyScreenHeader
            overlay={
              <div role="status" className="flex w-full justify-center">
                <NewPostsToast count={12} onRefresh={noop} className="pointer-events-auto" />
              </div>
            }
          >
            <LiveTabs pills={PILLS} />
          </StickyScreenHeader>
          <div className="px-5 pb-5">
            <FeedPostCard post={post({ uri: 'demo:overlay:2' })} now={NOW} onAction={noop} />
          </div>
        </Screen>
      </Demo>

      <Demo
        label="FeedTabs — AVEC une communauté : elle est en 3e position, avec une punaise (cliquable)"
        note="Figma Tabs-Feeds (75:7490). La dernière pastille est une communauté sans libellé (id hors table) : libellé neutre, voir les variantes plus bas."
      >
        <Screen className="py-3">
          <LiveTabs pills={PILLS} />
        </Screen>
      </Demo>
      <Demo
        label="FeedTabs — la bulle de 🌐 Global (20/11, desktop seulement)"
        note="Au survol ou au focus clavier de 🌐, sous la pastille (ancre CSS) : celle des boutons de la carte et de la prise de Relations. Sans cadre ici : le cadre des autres démos la coupe. Sous 1024 px, rien."
      >
        <div className="w-full max-w-[412px] rounded-card bg-page pt-3 pb-28">
          <LiveTabs pills={PILLS} />
        </div>
      </Demo>
      <Demo label="FeedTabs — SANS communauté (mine: null) : aucune punaise, les communautés dans l'ordre de leur numéro">
        <Screen className="py-3">
          <LiveTabs pills={PILLS_NO_COMMUNITY} />
        </Screen>
      </Demo>
      <Demo label="FeedTabs — liste des communautés pas lue ou en échec">
        <Screen className="py-3">
          <LiveTabs pills={feedPills(null)} />
        </Screen>
      </Demo>
      <Demo label="CHOISI (06/10) — libellé d'une communauté sans nom : A" note="Aujourd'hui le cas n'arrive pas : le graphe n'a que les ids 0 à 9, tous nommés.">
        <ul className="flex flex-col gap-1 font-body text-caption leading-copy">
          <li>A. « Autre communauté »</li>
          <li>B. « Communauté sans nom »</li>
          <li>C. « Communauté 42 » (son numéro)</li>
        </ul>
      </Demo>

      <Demo label="NewPostsToast — « N nouveaux posts », tout le bandeau est le bouton" note="Figma ToastFeed NewPosts (75:7432). Flotte par-dessus la liste, sous les pastilles ; un tap charge et remonte en haut.">
        <Screen className="flex flex-col gap-2 p-5">
          <NewPostsToast count={12} onRefresh={noop} />
          <NewPostsToast count={1} onRefresh={noop} />
        </Screen>
      </Demo>

      <Demo label="NewPostsToast compact — desktop, le panneau de l'accueil : une pilule d'une ligne sous les pastilles" note="05/11 : la carte du mobile, posée au milieu du premier post dans le panneau, était « un peu moche ». Non dessinée.">
        <Screen className="flex flex-col items-center gap-2 p-5">
          <NewPostsToast compact count={12} onRefresh={noop} />
          <NewPostsToast compact count={1} onRefresh={noop} />
        </Screen>
      </Demo>

      <Demo label="FallbackToast — « Mes abonnements » vide, le Global à la place : un texte par raison" note="Figma ToastFeed NoNewPost (75:7434) : seul no_posts est dessiné, les deux autres sont dérivés.">
        <Screen className="flex flex-col gap-2 p-5">
          <FallbackToast reason="no_posts" />
          <FallbackToast reason="no_consent" />
          <FallbackToast reason="empty" />
        </Screen>
      </Demo>
      <Demo label="CHOISI (06/10) — no_consent (des suivis, aucun ne partage ses posts) : C">
        <Screen className="flex flex-col gap-2 p-5">
          <FeedNoticeBox tone="fallback">A. Les comptes que vous suivez ne partagent pas encore leurs posts ici : voici le {bold('fil Global.')}</FeedNoticeBox>
          <FeedNoticeBox tone="fallback">B. Aucun de vos abonnements ne partage encore ses posts sur GPS.social : voici le {bold('fil Global.')}</FeedNoticeBox>
          <FeedNoticeBox tone="fallback">C. Vos abonnements n’ont pas encore accepté de partager leurs posts : voici le {bold('fil Global.')}</FeedNoticeBox>
        </Screen>
      </Demo>
      <Demo
        label="CHOISI (06/10) — empty (aucun suivi connu du service) : B"
        note="Ne doit pas affirmer que la personne ne suit personne : un suivi fait dans Relations met jusqu'à 30 min à arriver au service (F11)."
      >
        <Screen className="flex flex-col gap-2 p-5">
          <FeedNoticeBox tone="fallback">A. Nous n’avons pas encore de posts de vos abonnements : voici le {bold('fil Global.')}</FeedNoticeBox>
          <FeedNoticeBox tone="fallback">B. Vos abonnements n’apparaissent pas encore ici — ils peuvent mettre quelques minutes à arriver : voici le {bold('fil Global.')}</FeedNoticeBox>
          <FeedNoticeBox tone="fallback">C. Rien à afficher pour vos abonnements pour l’instant : voici le {bold('fil Global.')}</FeedNoticeBox>
        </Screen>
      </Demo>

      <Demo
        label="StaleToast — fil pas à jour"
        note="Figma ToastFeed LastUpdate (75:7436). Global et communautés : classement vieux de plus de 30 min ; « Mes abonnements » : dernier post vieux de plus de 12 h ; réponse de secours ; relecture en échec avec une liste gardée."
      >
        <Screen className="flex flex-col gap-2 p-5">
          <StaleToast since={NOW - 2 * HOUR} now={NOW} />
          <StaleToast since={NOW - 45 * MIN} now={NOW} />
          <StaleToast since={null} now={NOW} />
        </Screen>
      </Demo>

      <Demo
        label="FeedPostCard — image, jumeau (deux réseaux), boutons qui répondent"
        note="Figma FeedPost (75:7498). ♡ ↻ optimistes ; 💬 = compteur seul ; ☆ non rendu. Nom affiché + @pseudo (la maquette n'écrit que le pseudo). L'image de démonstration est une adresse fictive : la tuile disparaît si elle ne charge pas."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <LivePost initial={post({ twin: TWIN, media: [{ url: REMOTE_PICTURE, alt: 'Deux sprinteurs', type: 'image/jpeg' }] })} />
        </Screen>
      </Demo>
      <Demo label="FeedPostCard — âges : à l'instant, minutes, heures, hier, il y a 2 jours" note="« À l'instant » et les minutes ne sont pas dessinés.">
        <Screen className="flex flex-col gap-3 p-5">
          <FeedPostCard post={post({ uri: 'a1', createdAt: ago(20_000), replies: 0 })} now={NOW} onAction={noop} />
          <FeedPostCard post={post({ uri: 'a2', createdAt: ago(12 * MIN), replies: 0 })} now={NOW} onAction={noop} />
          <FeedPostCard post={post({ uri: 'a3', createdAt: ago(6 * HOUR) })} now={NOW} onAction={noop} />
          <FeedPostCard post={post({ uri: 'a4', createdAt: ago(30 * HOUR) })} now={NOW} onAction={noop} />
          <FeedPostCard post={post({ uri: 'a5', createdAt: ago(49 * HOUR) })} now={NOW} onAction={noop} />
        </Screen>
      </Demo>
      <Demo
        label="FeedPostCard — sans nom affiché ; Mastodon ; texte long avec liens ; déjà liké et partagé"
        note="Lien complet : cliquable, raccourci, nouvel onglet. Lien tronqué par Bluesky (« … »), mentions et mots-dièse : texte simple. Bouton plein = liké / partagé depuis l'app, sur le post ou son jumeau."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <FeedPostCard post={post({ uri: 'b1', displayName: null, handle: 'marcel.bsky.social', likes: 0, reposts: 0, replies: 0 })} now={NOW} onAction={noop} />
          <FeedPostCard
            post={post({
              uri: 'b2',
              platform: 'mastodon',
              displayName: 'Jeanne Martin ',
              handle: 'paul_denton@mastodon.social',
              text: 'Un premier paragraphe, avec un lien : https://www.mediapart.fr/journal/france/061026/un-titre-tres-long-qui-n-en-finit-pas.\n\nUn second, un lien tronqué https://www.lemonde.fr/politique/arti… une mention @alice@mamot.fr et des mots-dièse #Politique #Lycees',
              actions: { liked: true, reposted: true },
              likes: 13,
              reposts: 4,
              replies: 2,
            })}
            now={NOW}
            onAction={noop}
          />
          <FeedPostCard post={post({ uri: 'b3' })} now={NOW} onAction={noop} pending={{ like: true }} />
        </Screen>
      </Demo>
      <Demo
        label="FeedVideoCard — vidéo YouTube d'une personne morale (Y3, non dessinée)"
        note="Un tap sur la carte ouvre YouTube, nouvel onglet ; « Signaler » seul sur la dernière rangée (27/10) ; ni ♡ ↻. L'initiale (pas d'avatar), le nom, l'âge, l'icône YouTube et le @pseudo de la chaîne (28/10 ; la seconde carte : pas encore relevé, pas de pseudo). Vignette 16:9 avec le repère vidéo (ici une image de l'app). L'initiale et le nom ouvrent la carte de la personne morale (27/10). La seconde carte : personne morale pas retrouvée (l'en-tête n'ouvre rien) et sans « Signaler »."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <VideoWithThumbnail onReport={noop} onOpenAuthor={noop} />
          <VideoWithThumbnail over={{ uri: 'v1b', authorKey: null, channelHandle: null }} />
        </Screen>
      </Demo>
      <Demo
        label="FeedVideoCard — vidéo YouTube d'un membre (28/10, non dessinée)"
        note="La vidéo de la chaîne d'un membre consentant, servie à qui le suit (Bluesky, Mastodon, X, GPS.social). La même carte ; le nom et la photo de son compte Bluesky (ou Mastodon), le @pseudo de sa chaîne. L'en-tête ouvre la carte d'auteur d'un post (Suivre, Ne plus suivre). La seconde carte : sans photo (l'initiale)."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <VideoWithThumbnail
            onReport={noop}
            onOpenAuthor={noop}
            over={{
              uri: 'vm1',
              handle: 'flora.bsky.social',
              displayName: 'Flora',
              avatarUrl: '/v3/landing/galaxy-dark.png',
              author: { platform: 'bluesky', id: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' },
              authorKey: null,
              channelHandle: 'florafougeard1408',
              views: 38,
              text: 'OpenPortability : retrouver ses abonnements en trois minutes',
            }}
          />
          <VideoWithThumbnail
            onOpenAuthor={noop}
            over={{
              uri: 'vm2',
              handle: 'camille@piaille.fr',
              displayName: 'Camille',
              author: { platform: 'mastodon', id: 'camille@piaille.fr' },
              authorKey: null,
              channelHandle: null,
              views: null,
            }}
          />
        </Screen>
      </Demo>
      <Demo
        label="FeedVideoCard — titre long (trois lignes, puis coupé), sans pseudo ; vignette en échec ; ni nom ni pseudo"
        note="Vignette en échec : elle se retire, la carte garde le titre et le nom. Sans nom ni pseudo : « YouTube ». Vues inconnues et pas de « Signaler » : pas de dernière rangée ; « 1 vue » au singulier."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <VideoWithThumbnail
            over={{
              uri: 'v2',
              handle: '',
              displayName: 'Agence France-Presse',
              createdAt: ago(26 * HOUR),
              text: 'Guerre au Proche-Orient : les images exclusives de notre équipe sur place, la réaction des chancelleries européennes, et ce que disent les experts militaires de la suite des opérations dans les prochaines semaines',
            }}
          />
          <FeedVideoCard post={video({ uri: 'v3', media: [BROKEN_THUMBNAIL], createdAt: ago(40 * MIN) })} now={NOW} />
          <FeedVideoCard post={video({ uri: 'v4', handle: '', displayName: null, media: [BROKEN_THUMBNAIL], views: null })} now={NOW} />
          <FeedVideoCard post={video({ uri: 'v5', media: [BROKEN_THUMBNAIL], views: 1 })} now={NOW} onReport={noop} />
        </Screen>
      </Demo>
      <Demo
        label="Lecteur vidéo du feed (17/11 ; non dessiné)"
        note="À gauche, l’écran Feeds, et aussi la fiche d’un post, les cartes de profil, la recherche de posts (ProfilePostCard ; sous FeedVideoPlaybackProvider, playVideos) : le rond Play est un bouton, le tap lance la vidéo à la place de l’image, une seule à la fois dans toute l’app, détruite quand elle sort de l’écran ; commandes du navigateur, son allumé. La vidéo Bluesky de démo a une adresse fictive : son échec ramène l’image, et le tap ouvre alors le post. Une vidéo Mastodon sans adresse à lire garde le rond en repère. Le reste de chaque carte ouvre toujours le post (ou YouTube). À droite, les mêmes cartes dans l’admin : aucun lecteur."
      >
        <VideoPlayerDemo />
      </Demo>
      <Demo
        label="Le post et la vidéo d’une organisation (08/12, sans étiquette depuis le 17/12)"
        note="Une personne morale (le service rend son post avec son public_account_id ; une vidéo sans compte auteur membre) : plus d’étiquette « Organisation » (retirée partout, Fanny, 17/12) ; ses icônes Certifié / Vérifié restent quand elle en a. La même chose dans les posts de la recherche et du 💬."
      >
        <Screen className="flex w-[412px] flex-col gap-3 p-5">
          <FeedPostCard
            post={post({ uri: 'demo:org', handle: 'radiofrance.fr', displayName: 'Radio France', authorKey: 'x:1234568', organisation: true })}
            now={NOW}
            onAction={noop}
          />
          <FeedVideoCard post={video({ uri: 'demo:org:video' })} now={NOW} />
        </Screen>
      </Demo>
      <Demo
        label="FeedQuoteCard — le post cité (proposition C, choisie le 05/11 ; non dessinée)"
        note="Filet épais à gauche, sans boîte ; nom et pseudo ; le post cité en entier, tout son texte puis ses images (05/11 ; A encadré et B fond creusé écartés). De haut en bas : un post cité disponible, avec son image (adresse fictive : la tuile disparaît hors ligne) ; un post Mastodon cité, court, sans nom ; « Post cité non disponible » (auteur d’origine non membre, non consentant ou caché, post supprimé ou passé en CW) ; un membre qui cite avec sa propre image (son image d’abord, le post cité ensuite). Tout le bloc cité ouvre le post d’origine, nouvel onglet ; son texte n’a pas de lien cliquable. À gauche 320 px (petit téléphone), à droite 412 px (la colonne de l’app, aussi sur ordinateur)."
      >
        <div className="flex flex-wrap items-start gap-4">
          <QuoteColumn width="w-[320px]" />
          <QuoteColumn width="w-[412px]" />
        </div>
      </Demo>
      <Demo label="Feed — un post et une vidéo, l'un sous l'autre">
        <Screen className="flex flex-col gap-3 p-5">
          <FeedPostCard post={post({ uri: 'm1', createdAt: ago(2 * HOUR) })} now={NOW} onAction={noop} onOpenAuthor={noop} onReport={noop} />
          <VideoWithThumbnail over={{ uri: 'm2' }} onReport={noop} />
        </Screen>
      </Demo>
      <Demo label="Médias — boîte au format fixe : 1, 2, 3, 4 (non dessiné au-delà de 1)" note="Pas de dimensions dans `media` : image recadrée, la liste ne saute pas. Tuiles posées à la main ici (image embarquée).">
        <Screen className="flex flex-col gap-3 p-5">
          {[1, 2, 3, 4].map((count) => (
            <div key={count} className="rounded-card bg-surface-raised p-4">
              {count === 1 ? (
                // eslint-disable-next-line @next/next/no-img-element -- image de démonstration embarquée.
                <img src={PICTURE} alt="" className="aspect-[340/245] w-full rounded-tile object-cover" />
              ) : (
                <div className="grid grid-cols-2 gap-1">
                  {Array.from({ length: count }, (_, index) => (
                    // eslint-disable-next-line @next/next/no-img-element -- image de démonstration embarquée.
                    <img key={index} src={PICTURE} alt="" className={clsx('w-full rounded-tile object-cover', count === 3 && index === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-square')} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </Screen>
      </Demo>
      <Demo label="FeedPostSkeleton — chargement (non dessiné)">
        <Screen className="flex flex-col gap-3 p-5">
          <FeedPostSkeleton withMedia />
          <FeedPostSkeleton />
        </Screen>
      </Demo>

      <Demo
        label="EndFeed — Up-to-date : fin de liste (200 posts au plus)"
        note="Figma EndFeed Up-to-date (75:7390), illustration du designer (75:7391). L’invitation à la pause, le lien pour continuer juste dessous (17/11 ; non dessinée). « Revenir en haut » (16/10 ; bouton secondaire du v3, la maquette n'en dessine pas). Un seul lien (choisi le 06/10, variante C) : le Global ; depuis le Global, « Mes abonnements ». La maquette en dessine deux."
      >
        <Screen>
          <EndFeedUpToDate next={nextFeed(PERSONAL_PILL)} onOpen={noop} onBackToTop={noop} />
          <EndFeedUpToDate next={nextFeed(GLOBAL_PILL)} onOpen={noop} onBackToTop={noop} />
        </Screen>
      </Demo>
      <Demo label="EndFeed — No-Post : communauté sans post récent ; liste vide hors communauté" note="Figma EndFeed No-Post (75:7405), illustration du designer (75:7406). On reste sur la pastille, pas de repli.">
        <Screen>
          <EndFeedNoPost community onOpenGlobal={noop} />
          <EndFeedNoPost community={false} />
        </Screen>
      </Demo>
      <Demo
        label="EndFeed — « Vérifiés » allumé, aucun post d’un compte vérifié ici (08/12)"
        note="Sur toute pastille, Mes abonnements compris : jamais le Global à la place. « Voir tous les posts » éteint l’interrupteur. L’illustration du No-Post. Non dessiné."
      >
        <Screen>
          <EndFeedNoVerified onShowAll={noop} />
        </Screen>
      </Demo>
      <Demo
        label="EndFeed — erreur, sans liste à garder"
        note="Figma EndFeed erreur (75:7418) pour la mise en page ; nos codes ERR_…, « Réessayer » selon la famille, « Contacter le support » si le texte y renvoie. Sur une carte : couleurs de surface lisibles dans les deux thèmes."
      >
        <Screen className="flex flex-col gap-3 p-5">
          <EndFeedError code="ERR_FEED_SERVICE_UNAVAILABLE" onRetry={noop} />
          <EndFeedError code="ERR_FEED_SERVICE_UNAVAILABLE" retrying onRetry={noop} />
          <EndFeedError code="ERR_SRV_INTERNAL" onRetry={noop} />
          <EndFeedError code="ERR_NET_OFFLINE" onRetry={noop} />
          <EndFeedError code="ERR_FEED_FILTER_UNAVAILABLE" onRetry={noop} onShowAll={noop} />
        </Screen>
      </Demo>

      <Demo label="FeedActionSheet — en vrai (BottomSheet par-dessus l'écran)">
        <LiveActionSheet />
      </Demo>
      {AUTHOR_CARDS.map(({ label, note, item, button, showRelation, lastPost }) => (
        <Demo key={label} label={`Carte de profil depuis un post (F8) — ${label}`} note={note}>
          <Sheet>
            <ProfileSheetContent
              item={item}
              action={button ? { ...button, onClick: noop } : null}
              showRelation={showRelation}
              lastPost={lastPost ?? null}
              now={NOW}
            />
          </Sheet>
        </Demo>
      ))}

      <Demo
        label="Signaler un post (F15 C2a) — le mot « Signaler » à droite de la rangée d’actions"
        note="Non dessiné ; emplacement choisi le 09/10 (sans icône : rien qui ne soit pas dans la maquette). Le bouton ouvre la vraie sheet (BottomSheet par-dessus l’écran), l’envoi est simulé, le post signalé quitte la liste."
      >
        <LiveReport />
      </Demo>
      {REPORT_SHEETS.map(({ label, note, error, status, reason, comment }) => (
        <Demo key={label} label={`FeedReportSheet — ${label}`} note={note}>
          <Sheet error={error} dialog>
            <FeedReportSheetContent status={status} reason={reason} comment={comment} onReasonChange={noop} onCommentChange={noop} onSubmit={noop} onClose={noop} preview={REPORT_PREVIEW} />
          </Sheet>
        </Demo>
      ))}
      <Demo label="FeedReportSheet — une vidéo YouTube : « Signaler cette vidéo », puis la confirmation" note="Mêmes motifs et mêmes états qu'un post ; seuls le titre et les deux textes changent (27/10).">
        <Sheet dialog>
          <FeedReportSheetContent status={{ kind: 'form' }} reason="spam" comment="" onReasonChange={noop} onCommentChange={noop} onSubmit={noop} onClose={noop} video />
        </Sheet>
        <Sheet dialog>
          <FeedReportSheetContent status={{ kind: 'sent' }} reason="spam" comment="" onReasonChange={noop} onCommentChange={noop} onSubmit={noop} onClose={noop} video />
        </Sheet>
      </Demo>

      <Demo
        label="Bouton + de Feeds (04/11)"
        note="Non dessiné : rond, fond --color-brand, en bas à droite au-dessus de la NavTab ; il descend avec elle au défilement. Seulement avec Bluesky ou Mastodon lié."
      >
        <Screen className="relative flex h-40 flex-col justify-end py-4">
          <FeedComposeButton onClick={noop} />
        </Screen>
      </Demo>
      <Demo
        label="FeedComposeSheet — la sheet de rédaction, essayable"
        note="Famille Publier / Signaler / Contacter (10/11) : blanche en light, violet nuit en dark, sur un voile appuyé ; en tête crayon, « Nouveau post », ✕ ; les réseaux, le texte encadré, chaque image avec sa description dessous ; en pied image, Public, l’anneau des caractères, puis Publier et Annuler. « Ouvrir dans la vraie sheet » : par le bas sous 1024 px, centrée au-dessus. Rien ne part."
      >
        <LiveCompose />
      </Demo>
      <Demo
        label="FeedVideoCard — « Partager » (10/12)"
        note="Non dessiné : l’icône Export (celle de « Partager ma position »), entre le signet et « Signaler ». Elle ouvre la sheet Publier, la vidéo jointe."
      >
        <Screen className="p-3">
          <FeedVideoCard post={video({ uri: 'share-demo', media: [BROKEN_THUMBNAIL] })} now={NOW} onBookmark={noop} onShare={noop} onReport={noop} />
        </Screen>
      </Demo>
      {(
        [
          ['editing', 'le titre pré-rempli, « Partira comme », l’aperçu ; ni image ni bouton d’image'],
          ['tooLong', 'trop long pour l’instance Mastodon (450), l’adresse comptée 23'],
          ['noNetwork', 'ni Bluesky ni Mastodon lié : « Connecter … »'],
          ['done', 'publié : « Voir sur … » et « Fermer »'],
        ] as const
      ).map(([state, label]) => (
        <Demo key={state} label={`Partager la vidéo — ${label}`}>
          <ShareComposeState state={state} />
        </Demo>
      ))}
      {COMPOSE_STATES.map(({ label, error, props }) => (
        <Demo key={label} label={`FeedComposeSheet — ${label}`}>
          <ComposeFrame error={error}>
            <FeedComposeSheetContent {...COMPOSE_BASE} {...props} />
          </ComposeFrame>
        </Demo>
      ))}

      <Demo label="FeedPostCard — le 💬 devient un bouton (26/11)" note="Avec `onReplies` (l’écran Feeds) : le 💬 et son nombre déplient les réponses sous le post, même à 0.">
        <Screen className="p-3">
          <div className="flex flex-col gap-3">
            <FeedPostCard post={REPLY_POST} now={NOW} onAction={noop} onReplies={noop} onReport={noop} />
            <FeedPostCard post={{ ...REPLY_POST, replies: 0 }} now={NOW} onAction={noop} onReplies={noop} onReport={noop} />
          </div>
        </Screen>
      </Demo>
      <Demo label="FeedPostCard — l’avant-goût sous le post replié (26/11)" note="Non dessiné (cas 17) : la première réponse (celle d’un membre suivi s’il y en a), son auteur et le début du texte ; un tap déplie les réponses.">
        <Screen className="p-3">
          <div className="flex flex-col gap-3">
            <FeedPostCard
              post={{ ...REPLY_POST, replyPreview: { platform: 'bluesky', handle: 'alice.bsky.social', displayName: 'Alice', avatarUrl: null, text: 'Ça confirme ce qu’on voyait dans les données de septembre, et ça va dans le même sens que le rapport d’octobre.', member: true, followed: false } }}
              now={NOW}
              onAction={noop}
              onReplies={noop}
              onTeaser={noop}
            />
            <FeedPostCard
              post={{ ...REPLY_POST, replyPreview: { platform: 'mastodon', handle: 'chloe@mastodon.social', displayName: 'Chloé', avatarUrl: null, text: 'Très intéressant, merci 🙏', member: true, followed: true } }}
              now={NOW}
              onAction={noop}
              onReplies={noop}
              onTeaser={noop}
            />
          </div>
        </Screen>
      </Demo>
      <Demo
        label="FeedPostReplies — les réponses sous le post, essayable (26/11)"
        note="Non dessiné (esquisse « sous le post » validée le 26/11, « À voir avec David », cas 16) : le 💬 déplie et replie ; sous un filet, les 3 premières réponses (deux niveaux, le point du réseau quand le post a un jumeau), « Voir les N autres réponses », « Masquer les réponses », le champ en bas du bloc. « Répondre » sous une réponse, « Envoyer » (la réponse apparaît, rien ne part)."
      >
        <LiveReplies />
      </Demo>
      {REPLIES_STATES.map(({ label, state, linked }) => (
        <Demo key={label} label={`FeedPostReplies — ${label}`}>
          <Screen className="p-3">
            <FeedPostCard
              post={state.post}
              now={NOW}
              onAction={noop}
              onReport={noop}
              onReplies={noop}
              repliesOpen
              replies={<FeedPostRepliesView state={state} linked={linked ?? LINKED_BOTH} onConnect={noop} onReconnect={noop} onReport={noop} onCollapse={noop} now={NOW} />}
            />
          </Screen>
        </Demo>
      ))}

      {ACTION_SHEETS.map(({ label, note, state }) => (
        <Demo key={label} label={`FeedActionSheet — ${label}`} note={note}>
          <Sheet error={state.kind !== 'connect'}>
            <FeedActionSheetContent state={state} onConnect={noop} onReconnect={noop} onRetry={noop} onClose={noop} />
          </Sheet>
        </Demo>
      ))}
    </div>
  );
}
