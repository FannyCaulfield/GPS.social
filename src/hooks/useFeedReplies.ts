'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedNetworkPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { apiRequest } from '@/lib/v3/apiRequest';
import { ComposeImageError, prepareComposeImage } from '@/lib/v3/composeImage';
import {
  composeLength,
  composeMaxCharacters,
  composeMaxImages,
  FEED_COMPOSE_MAX_IMAGES,
  FEED_COMPOSE_TEXT_HARD_MAX,
  safePostUrl,
  type FeedComposeLimits,
} from '@/lib/v3/feedCompose';
import {
  localReply,
  mergeLocalReplies,
  readRepliesLocal,
  replyNetworks,
  REPLIES_AFTER_ACTION_DELAYS_MS,
  REPLIES_LIVE_POLL_MAX,
  REPLIES_LIVE_POLL_MS,
  REPLIES_PENDING_DELAY_MS,
  REPLIES_PENDING_MAX_REREADS,
  REPLIES_SORT_DEFAULT,
  sentRepliesFor,
  sortReplies,
  threadCountWithLocal,
  withDeletedReply,
  withSentReplies,
  writeRepliesLocal,
  type FeedReply,
  type FeedReplyDeleteResponse,
  type FeedRepliesResponse,
  type FeedReplyResponse,
  type RepliesSort,
} from '@/lib/v3/feedReplies';
import { feedActionSheetKind, readFeedActionFailure, type FeedActionSheetKind, type LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';
import { defaultComposeLimits, type ComposeImageItem } from './useFeedCompose';

/**
 * Les réponses d'UN post, dépliées sous lui dans sa carte du feed, et y répondre (26/11/2026 ;
 * esquisse « sous le post » validée le 26/11, « À voir avec David », cas 16 ; état :
 * `docs/etat/ETAT_feeds_commentaires.md`). Un hook par carte dépliée : chacune garde son état.
 *
 * - Lecture : `GET /api/contents/replies?uri=<post>&twin=<jumeau>` au dépliage. Le service relit le
 *   fil AU RÉSEAU sur le moment (27/11 ; 2,5 s au plus, sinon ce qu'il garde et `pending`), avec ses
 *   règles ; aussi pour un post qu'il n'a pas (non-membre, trop ancien).
 * - Répondre AU POST : un `POST /api/contents/reply` par réseau coché — ceux du post et de son jumeau
 *   que la personne a liés, cochés par défaut. Répondre À UNE RÉPONSE : le seul réseau de la
 *   réponse. En parallèle ; « Réessayer » ne rejoue que les réseaux en échec, avec la MÊME clé
 *   d'idempotence (comme Publier). La réponse s'affiche tout de suite, à sa place, avant que le
 *   réseau la rende.
 *
 * - Après une réponse envoyée ou supprimée (27/11) : la route dit au service que le fil a changé ;
 *   l'appareil garde ce qui vient d'être fait 30 min (`REPLIES_LOCAL_KEY`) — la réponse reste là, ou
 *   reste partie, même après un rechargement, tant que le réseau ne la rend pas (Mastodon d'une autre
 *   instance que celle du post) ; le fil est relu sans bruit à 2,5 et 14 s.
 * - En direct : un fil dit `pending` est relu 2,5 s plus tard (trois fois au plus) ; tant que le bloc
 *   est déplié et l'onglet visible, le fil est relu toutes les 30 s (10 min au plus, reparti à chaque
 *   geste) et au retour sur l'onglet.
 * - Supprimer une de SES réponses (27/11, décidé par Fanny) : « Supprimer » sous la réponse,
 *   confirmé à sa place (« Supprimer » / « Annuler »), `POST /api/contents/reply/delete` ; l'échec
 *   sous la réponse avec son code (« Reconnecter … » pour une session Bluesky d'avant le droit).
 *   Umami : `feed_reply_delete_click` (le réseau a dit oui), `feed_reply_delete_error`
 *   `{network, code}`, `feed_reply_delete_cancel` `{network}`.
 *
 * Umami (26/11) : `feed_replies_open` `{network}` (émis par l'écran au dépliage, et au « Réessayer »
 * de la lecture), `feed_reply_send` `{network}` (un par réseau qui a dit oui), `feed_reply_error`
 * `{network, code}` ; `feed_reply_reconnect_click` est émis par l'écran. Jamais le texte.
 */

const READ_ROUTE = '/api/contents/replies';
const SEND_ROUTE = '/api/contents/reply';
const LIKE_ROUTE = '/api/contents/like';
const DELETE_ROUTE = '/api/contents/reply/delete';

/** La suppression d'une réponse qui n'a pas abouti : sous la réponse, son code, et quoi faire. */
export type ReplyDeleteFailure = { uri: string; network: FeedPlatform; code: ErrorCode; kind: FeedActionSheetKind };

/** Le ♡ d'une réponse qui n'est pas parti : sous la réponse, son code, et quoi faire. */
export type ReplyLikeFailure = { uri: string; network: FeedPlatform; code: ErrorCode; kind: FeedActionSheetKind; undo: boolean };

/** Ce à quoi on répond : le post, ou une réponse. */
export type ReplyTarget = { kind: 'post' } | { kind: 'reply'; reply: FeedReply };

export type ReplyFailure = { network: FeedPlatform; code: ErrorCode; kind: FeedActionSheetKind };

export type RepliesLoad = { kind: 'loading' } | { kind: 'ready'; data: FeedRepliesResponse } | { kind: 'error'; code: ErrorCode };

export type ReplySendStatus =
  | { kind: 'editing' }
  | { kind: 'sending' }
  | { kind: 'failed'; failure: ReplyFailure; failed: FeedPlatform[] };

const newKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}-${Math.random().toString(36).slice(2, 14)}`;

/** Les clés de post du fil, par réseau : le post et son jumeau. */
export function postThreadUris(post: FeedNetworkPost): Array<{ platform: FeedPlatform; uri: string; url: string }> {
  const out = [{ platform: post.platform, uri: post.uri, url: post.url }];
  if (post.twin && post.twin.platform !== post.platform) out.push({ platform: post.twin.platform, uri: post.twin.uri, url: post.twin.url });
  return out;
}

type SendResult = { ok: true; data: FeedReplyResponse } | { ok: false; code: ErrorCode; canReconnect: boolean };

async function sendReply(
  body: { network: FeedPlatform; text: string; key: string; uri: string; root: string },
  images: readonly ComposeImageItem[],
): Promise<SendResult> {
  const form = new FormData();
  for (const [key, value] of Object.entries(body)) form.append(key, value);
  for (const image of images) {
    if (!image.blob) continue;
    form.append('image', image.blob, 'image.jpg');
    form.append('alt', image.alt.trim());
    form.append('width', String(image.width ?? ''));
    form.append('height', String(image.height ?? ''));
  }
  let response: Response;
  try {
    response = await fetch(SEND_ROUTE, { method: 'POST', body: form });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', SEND_ROUTE);
    return { ok: false, code: 'ERR_NET_OFFLINE', canReconnect: true };
  }
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const failure = readFeedActionFailure(payload);
    rememberFailedRoute(failure.code, SEND_ROUTE);
    return { ok: false, ...failure };
  }
  const data = (payload ?? {}) as Partial<FeedReplyResponse>;
  return { ok: true, data: { network: body.network, uri: typeof data.uri === 'string' ? data.uri : '', url: safePostUrl(data.url) } };
}

/** Les réseaux cochés par défaut pour une cible : ceux du fil liés (au post), le seul de la réponse. */
function defaultNetworks(post: FeedNetworkPost, target: ReplyTarget, linked: LinkedFeedNetworks): FeedPlatform[] {
  if (target.kind === 'reply') return linked[target.reply.platform] ? [target.reply.platform] : [];
  return replyNetworks(postThreadUris(post), linked).map((entry) => entry.platform);
}

export function useFeedPostReplies({
  post,
  linked,
  onCountChange,
}: {
  post: FeedNetworkPost;
  linked: LinkedFeedNetworks;
  /**
   * Le 💬 de la carte tenu à jour (27/11) : le nombre exact relu (le fil du post, sur son réseau), ou
   * ±1 dès qu'une réponse directe au post est envoyée ou supprimée sur son réseau.
   */
  onCountChange?: (update: (count: number) => number) => void;
}) {
  const countRef = useRef(onCountChange);
  countRef.current = onCountChange;
  const [load, setLoad] = useState<RepliesLoad>({ kind: 'loading' });
  const twinUri = post.twin && post.twin.platform !== post.platform ? post.twin.uri : null;
  // Ce que la personne vient de faire, gardé sur l'appareil (27/11) : relu au dépliage.
  const [local, setLocal] = useState<FeedReply[]>(() => (typeof window === 'undefined' ? [] : sentRepliesFor(readRepliesLocal(), [post.uri, ...(twinUri ? [twinUri] : [])])));
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set(typeof window === 'undefined' ? [] : readRepliesLocal().deleted.map((entry) => entry.uri)));
  const [deleteAsk, setDeleteAsk] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteFailure, setDeleteFailure] = useState<ReplyDeleteFailure | null>(null);
  // Les réponses supprimées depuis cette carte (le nombre du réseau ne le sait pas encore).
  const [deletedHere, setDeletedHere] = useState(0);
  const rereads = useRef<number[]>([]);
  // Pour le 💬 : ce que la personne vient de faire, lu par la lecture en cours.
  const localRef = useRef(local);
  localRef.current = local;
  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
  // Les relectures en direct : celles d'un fil `pending` à la suite, celles du bloc déplié, la dernière lecture.
  const pendingRereads = useRef(0);
  const pendingTimer = useRef<number | null>(null);
  const polls = useRef(0);
  const lastRead = useRef(0);
  // Une lecture visible (dépliage, « Réessayer ») en cours : aucune relecture discrète ne la double.
  const visibleReads = useRef(0);
  const mounted = useRef(true);
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<ReplyTarget>({ kind: 'post' });
  const [text, setText] = useState('');
  const [networks, setNetworks] = useState<FeedPlatform[]>(() => defaultNetworks(post, { kind: 'post' }, linked));
  const [status, setStatus] = useState<ReplySendStatus>({ kind: 'editing' });
  const [limits, setLimits] = useState<FeedComposeLimits>(() => defaultComposeLimits(linked));
  const [sentOn, setSentOn] = useState<FeedPlatform[]>([]);
  const [sort, setSortState] = useState<RepliesSort>(REPLIES_SORT_DEFAULT);
  // ♡ sur une réponse : l'état posé ici (avant la relecture), le nombre ±1, les gestes en cours, l'échec.
  const [likedHere, setLikedHere] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [likePending, setLikePending] = useState<ReadonlySet<string>>(() => new Set());
  const [likeFailure, setLikeFailure] = useState<ReplyLikeFailure | null>(null);
  const [images, setImages] = useState<ComposeImageItem[]>([]);
  const [imageError, setImageError] = useState<'unreadable' | 'tooLarge' | null>(null);
  const imagesRef = useRef<ComposeImageItem[]>([]);
  imagesRef.current = images;
  const keyRef = useRef(newKey());
  const readSeq = useRef(0);

  /** `quiet` : une relecture après coup, sans repasser par le chargement ni montrer un échec. */
  const read = useCallback(async (quiet = false) => {
    if (!mounted.current || (quiet && visibleReads.current > 0)) return;
    const seq = ++readSeq.current;
    // Au départ de la lecture : une lecture de plus d'1 s (le réseau) ne fait plus sauter la relecture
    // des 30 s suivante (elle passait à 60 s).
    lastRead.current = Date.now();
    if (!quiet) {
      visibleReads.current += 1;
      setLoad({ kind: 'loading' });
    }
    const params = new URLSearchParams({ uri: post.uri });
    if (twinUri) params.set('twin', twinUri);
    const result = await apiRequest<FeedRepliesResponse>(`${READ_ROUTE}?${params.toString()}`, { cache: 'no-store' });
    if (!quiet) visibleReads.current -= 1;
    if (seq !== readSeq.current || !mounted.current) return;
    if (result.ok) {
      const thread = result.data.threads.find((entry) => entry.uri === post.uri);
      // Pas tant que le fil attend d'être relu : son nombre serait celui d'avant le geste.
      if (thread && !thread.pending && typeof thread.replies === 'number' && thread.replies >= 0) {
        const count = threadCountWithLocal(thread.replies, post.platform, result.data.replies, localRef.current, deletedRef.current);
        countRef.current?.(() => count);
      }
      // Un fil dont la lecture au réseau court encore : relu peu après, sans bruit.
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
      if (!result.data.threads.some((entry) => entry.pending)) {
        pendingRereads.current = 0;
      } else if (pendingRereads.current < REPLIES_PENDING_MAX_REREADS) {
        // 2,5 s, 5 s, 10 s : la dernière passe les 10 s pendant lesquelles le service ne relit pas un fil.
        const delay = REPLIES_PENDING_DELAY_MS * 2 ** pendingRereads.current;
        pendingRereads.current += 1;
        pendingTimer.current = window.setTimeout(() => {
          pendingTimer.current = null;
          void readRef.current(true);
        }, delay);
      }
    }
    if (quiet && !result.ok) return;
    setLoad(result.ok ? { kind: 'ready', data: result.data } : { kind: 'error', code: result.code });
  }, [post.platform, post.uri, twinUri]);
  const readRef = useRef(read);
  readRef.current = read;

  /** Les relectures discrètes après une réponse envoyée ou supprimée (le temps que le réseau la rende). */
  const scheduleRereads = useCallback(() => {
    if (!mounted.current) return;
    rereads.current.forEach((timer) => window.clearTimeout(timer));
    polls.current = 0;
    pendingRereads.current = 0;
    rereads.current = REPLIES_AFTER_ACTION_DELAYS_MS.map((delay) => window.setTimeout(() => void read(true), delay));
  }, [read]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      rereads.current.forEach((timer) => window.clearTimeout(timer));
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
    };
  }, []);

  // En direct tant que le bloc est déplié : relu toutes les 30 s, onglet visible seulement, et au
  // retour sur l'onglet si la dernière lecture date ; 10 min au plus sans geste.
  useEffect(() => {
    const due = () => document.visibilityState === 'visible' && polls.current < REPLIES_LIVE_POLL_MAX && Date.now() - lastRead.current >= REPLIES_LIVE_POLL_MS - 1_000;
    const tick = () => {
      if (!due()) return;
      polls.current += 1;
      void read(true);
    };
    const timer = window.setInterval(tick, REPLIES_LIVE_POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [read]);

  // Au dépliage (le composant se monte quand la carte se déplie) : les réponses, et les limites de
  // longueur des réseaux liés (celles de Publier).
  useEffect(() => {
    void read();
    void apiRequest<FeedComposeLimits>('/api/contents/post', { cache: 'no-store' }).then((result) => {
      if (result.ok) setLimits(result.data);
    });
    return () => {
      readSeq.current += 1;
    };
  }, [read]);

  const retryLoad = useCallback(() => {
    trackUmami('feed_replies_open', { network: post.platform });
    void read();
  }, [post.platform, read]);

  const resetComposer = useCallback(
    (next: ReplyTarget) => {
      setTarget(next);
      setStatus({ kind: 'editing' });
      setSentOn([]);
      keyRef.current = newKey();
      setNetworks(defaultNetworks(post, next, linked));
    },
    [linked, post],
  );

  /** « Répondre » sous une réponse (ou ✕ de « En réponse à … » : `null`, retour au post). */
  const replyTo = useCallback(
    (reply: FeedReply | null) => {
      if (status.kind === 'sending') return;
      resetComposer(reply ? { kind: 'reply', reply } : { kind: 'post' });
    },
    [resetComposer, status.kind],
  );

  const toggleNetwork = useCallback(
    (network: FeedPlatform) => {
      if (target.kind === 'reply' || status.kind === 'sending') return;
      setNetworks((current) => (current.includes(network) ? current.filter((entry) => entry !== network) : [...current, network]));
    },
    [status.kind, target.kind],
  );

  /** Les réseaux qui restent à envoyer pour cette rédaction (un réseau qui a dit oui ne repart pas). */
  const pending = networks.filter((network) => !sentOn.includes(network));
  const trimmed = text.trim();
  const tooLong = pending.some((network) => composeLength(network, trimmed, limits) > composeMaxCharacters(network, limits));
  const tooManyImages = pending.some((network) => images.length > composeMaxImages(network, limits));
  const imagesReady = images.every((image) => image.status === 'ready' && image.alt.trim().length > 0);
  const canSend =
    trimmed.length > 0 && trimmed.length <= FEED_COMPOSE_TEXT_HARD_MAX && pending.length > 0 && !tooLong && !tooManyImages && imagesReady;

  // Les aperçus (URL d'objets) se libèrent en repliant.
  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl)), []);

  const clearImages = useCallback(() => {
    imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl));
    setImages([]);
    setImageError(null);
  }, []);

  /** 🖼 : les images choisies, réduites et réencodées dans le navigateur (comme Publier). */
  const addFiles = useCallback((files: FileList | readonly File[]) => {
    setImageError(null);
    const room = FEED_COMPOSE_MAX_IMAGES - imagesRef.current.length;
    for (const file of Array.from(files).slice(0, Math.max(0, room))) {
      const id = newKey();
      const previewUrl = URL.createObjectURL(file);
      setImages((current) => [...current, { id, previewUrl, status: 'preparing', blob: null, width: null, height: null, alt: '' }]);
      void prepareComposeImage(file).then(
        (prepared) => {
          setImages((current) =>
            current.map((image) => (image.id === id ? { ...image, status: 'ready', blob: prepared.blob, width: prepared.width, height: prepared.height } : image)),
          );
        },
        (error: unknown) => {
          URL.revokeObjectURL(previewUrl);
          setImages((current) => current.filter((image) => image.id !== id));
          setImageError(error instanceof ComposeImageError ? error.reason : 'unreadable');
        },
      );
    }
  }, []);

  const removeImage = useCallback((id: string) => {
    setImages((current) => {
      const removed = current.find((image) => image.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((image) => image.id !== id);
    });
  }, []);

  const setAlt = useCallback((id: string, alt: string) => {
    setImages((current) => current.map((image) => (image.id === id ? { ...image, alt } : image)));
  }, []);

  /** Les pastilles de tri. */
  const setSort = useCallback(
    (next: RepliesSort) => {
      if (next === sort) return;
      trackUmami(next === 'liked' ? 'feed_replies_sort_liked_click' : 'feed_replies_sort_recent_click');
      setSortState(next);
    },
    [sort],
  );

  /** ♡ sous une réponse : sur son réseau, avec le compte de la personne (la route des ♡ d'un post). */
  const like = useCallback(
    async (reply: FeedReply, retrying = false) => {
      if (likePending.has(reply.uri)) return;
      const liked = likedHere.get(reply.uri) ?? reply.liked;
      const undo = retrying && likeFailure?.uri === reply.uri ? likeFailure.undo : liked;
      setLikeFailure(null);
      setLikePending((current) => new Set(current).add(reply.uri));
      const result = await apiRequest<{ liked: boolean }>(LIKE_ROUTE, {
        method: 'POST',
        body: JSON.stringify({ platform: reply.platform, uri: reply.uri, ...(undo ? { undo: true } : {}) }),
      });
      setLikePending((current) => {
        const next = new Set(current);
        next.delete(reply.uri);
        return next;
      });
      if (result.ok) {
        trackUmami(undo ? 'feed_reply_unlike_click' : 'feed_reply_like_click', { network: reply.platform });
        setLikedHere((current) => new Map(current).set(reply.uri, !undo));
      } else {
        trackUmami('feed_reply_like_error', { network: reply.platform, code: result.code });
        setLikeFailure({ uri: reply.uri, network: reply.platform, code: result.code, kind: feedActionSheetKind(result.code, true), undo });
      }
    },
    [likeFailure, likePending, likedHere],
  );

  const send = useCallback(
    async (targets: FeedPlatform[]) => {
      if (targets.length === 0) return;
      const thread = postThreadUris(post);
      setStatus({ kind: 'sending' });
      const results = await Promise.all(
        targets.map(async (network) => {
          const root = thread.find((entry) => entry.platform === network)?.uri;
          const uri = target.kind === 'reply' ? target.reply.uri : root;
          if (!root || !uri) return { network, result: { ok: false, code: 'ERR_SRV_VALIDATION', canReconnect: false } as SendResult };
          return { network, result: await sendReply({ network, text: trimmed, key: keyRef.current, uri, root }, imagesRef.current) };
        }),
      );
      const done: FeedReply[] = [];
      const failures: ReplyFailure[] = [];
      const parent =
        target.kind === 'reply'
          ? { uri: target.reply.uri, depth: target.reply.depth, parentUri: target.reply.parentUri }
          : { uri: post.uri, depth: 0 as const };
      for (const { network, result } of results) {
        if (result.ok) {
          trackUmami('feed_reply_send', { network, images: imagesRef.current.length });
          const shown = localReply(result.data, parent, { handle: null, displayName: null, avatarUrl: null }, trimmed);
          if (shown) done.push(shown);
        } else {
          trackUmami('feed_reply_error', { network, code: result.code });
          failures.push({ network, code: result.code, kind: feedActionSheetKind(result.code, result.canReconnect) });
        }
      }
      if (done.length) {
        setLocal((current) => [...current, ...done]);
        writeRepliesLocal(withSentReplies(readRepliesLocal(), post.uri, done));
        const direct = done.filter((reply) => reply.platform === post.platform && reply.depth === 1).length;
        if (direct > 0 && target.kind === 'post') countRef.current?.((count) => count + direct);
        scheduleRereads();
        // La réponse envoyée se voit, même au-delà des 3 premières.
        setExpanded(true);
      }
      const ok = results.filter((entry) => entry.result.ok).map((entry) => entry.network);
      if (failures.length === 0) {
        setText('');
        clearImages();
        resetComposer({ kind: 'post' });
      } else {
        setSentOn((current) => [...current, ...ok]);
        setStatus({ kind: 'failed', failure: failures[0], failed: failures.map((entry) => entry.network) });
      }
    },
    [clearImages, post, resetComposer, scheduleRereads, target, trimmed],
  );

  /** « Supprimer » sous une de ses réponses : la confirmation, à sa place. */
  const askDelete = useCallback((reply: FeedReply) => {
    setDeleteFailure(null);
    setDeleteAsk(reply.uri);
  }, []);
  const cancelDelete = useCallback((reply: FeedReply) => {
    trackUmami('feed_reply_delete_cancel', { network: reply.platform });
    setDeleteAsk(null);
  }, []);

  /** Supprimer sur le réseau, puis cacher ici (et sur l'appareil, en attendant le service). */
  const confirmDelete = useCallback(
    async (reply: FeedReply) => {
      if (deletePending.has(reply.uri)) return;
      const root = postThreadUris(post).find((entry) => entry.platform === reply.platform)?.uri;
      if (!root) return;
      setDeleteFailure(null);
      setDeletePending((current) => new Set(current).add(reply.uri));
      const result = await apiRequest<FeedReplyDeleteResponse>(DELETE_ROUTE, {
        method: 'POST',
        body: JSON.stringify({ network: reply.platform, uri: reply.uri, root }),
      });
      setDeletePending((current) => {
        const next = new Set(current);
        next.delete(reply.uri);
        return next;
      });
      if (result.ok) {
        trackUmami('feed_reply_delete_click', { network: reply.platform });
        setDeleteAsk(null);
        setDeleted((current) => new Set(current).add(reply.uri));
        setDeletedHere((count) => count + 1);
        if (reply.platform === post.platform && reply.depth === 1 && !reply.parentUri) countRef.current?.((count) => Math.max(0, count - 1));
        setLocal((current) => current.filter((entry) => entry.uri !== reply.uri));
        writeRepliesLocal(withDeletedReply(readRepliesLocal(), reply.uri));
        scheduleRereads();
      } else {
        trackUmami('feed_reply_delete_error', { network: reply.platform, code: result.code });
        setDeleteFailure({ uri: reply.uri, network: reply.platform, code: result.code, kind: feedActionSheetKind(result.code, true) });
      }
    },
    [deletePending, post, scheduleRereads],
  );

  const submit = useCallback(() => {
    if (!canSend || status.kind === 'sending') return;
    void send(pending);
  }, [canSend, pending, send, status.kind]);

  /** « Réessayer » : les seuls réseaux en échec, même clé. */
  const retry = useCallback(() => {
    if (status.kind !== 'failed') return;
    void send(status.failed);
  }, [send, status]);

  /** L'erreur fermée : retour au champ, le texte gardé ; les réseaux qui ont dit oui ne repartent plus. */
  const dismissFailure = useCallback(() => setStatus({ kind: 'editing' }), []);

  const replies: FeedReply[] =
    load.kind === 'ready'
      ? sortReplies(mergeLocalReplies(load.data.replies, local), sort).map((reply) => {
          const here = likedHere.get(reply.uri);
          if (here === undefined || here === reply.liked) return reply;
          // Le nombre du réseau ne connaît pas encore ce geste : ±1, jamais sous 0.
          const likes = reply.likes === null ? null : Math.max(0, reply.likes + (here ? 1 : -1));
          return { ...reply, liked: here, likes };
        })
      : [];

  return {
    post,
    load,
    retryLoad,
    replies,
    expanded,
    expand: () => setExpanded(true),
    target,
    replyTo,
    text,
    setText,
    networks,
    toggleNetwork,
    limits,
    canSend,
    tooLong,
    status,
    submit,
    retry,
    dismissFailure,
    sentOn,
    sort,
    setSort,
    like,
    likePending,
    likeFailure,
    dismissLikeFailure: () => setLikeFailure(null),
    images,
    imageError,
    addFiles,
    removeImage,
    setAlt,
    deleted,
    deletedHere,
    deleteAsk,
    deletePending,
    deleteFailure,
    askDelete,
    cancelDelete,
    confirmDelete,
    dismissDeleteFailure: () => setDeleteFailure(null),
  };
}

export type FeedPostRepliesState = ReturnType<typeof useFeedPostReplies>;
