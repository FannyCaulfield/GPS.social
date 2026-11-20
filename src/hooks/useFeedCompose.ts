'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { apiRequest } from '@/lib/v3/apiRequest';
import { ComposeImageError, prepareComposeImage } from '@/lib/v3/composeImage';
import {
  BLUESKY_MAX_GRAPHEMES,
  FEED_COMPOSE_MAX_IMAGES,
  MASTODON_DEFAULT_MAX_CHARACTERS,
  MASTODON_DEFAULT_MAX_IMAGES,
  MASTODON_DEFAULT_URL_LENGTH,
  composeBlocker,
  initialComposeNetworks,
  safePostUrl,
  type ComposeBlocker,
  type FeedComposeLimits,
  type FeedPublishResponse,
} from '@/lib/v3/feedCompose';
import { feedActionSheetKind, readFeedActionFailure, type FeedActionSheetKind, type LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';
import type { ErrorCode } from '@/lib/client-errors';

/**
 * Écrire et publier un post depuis Feeds — l'état de la sheet de rédaction ouverte par le + de
 * `/app/feed` (04/11/2026 ; sheet blanche sur voile appuyé, 05/11, après une page).
 *
 * Un appel à `POST /api/contents/post` par réseau coché, en parallèle (comme ♡ ↻). L'un peut
 * réussir et l'autre échouer : le réseau publié est retenu (`published`) et ne repart plus,
 * « Réessayer » ne rejoue que les réseaux en échec, avec la MÊME clé d'idempotence (une réponse
 * perdue ne fait pas de doublon). Fermer une erreur revient au formulaire.
 * Le texte est gardé dans sessionStorage (30 min) à chaque frappe, tant qu'il n'est ni publié ni
 * annulé : partir se reconnecter ne le perd pas, il revient au prochain + (les images, si).
 *
 * Umami (04/11) : `feed_compose_open` (le +), `feed_compose_publish`
 * `{network, images}` par réseau qui a dit oui, `feed_compose_error` `{network, code}`,
 * `feed_compose_retry` `{network}`, `feed_compose_cancel` (« Annuler » ou fermée avant tout
 * envoi), `feed_compose_post_open` `{network}`. Jamais le texte, jamais les images.
 */

const ROUTE = '/api/contents/post';
const DRAFT_KEY = 'op.v3.feedComposeDraft';
const DRAFT_TTL_MS = 30 * 60 * 1000;

export type ComposeImageItem = {
  id: string;
  previewUrl: string;
  status: 'preparing' | 'ready' | 'error';
  blob: Blob | null;
  width: number | null;
  height: number | null;
  alt: string;
};

export type ComposeFailure = { network: FeedPlatform; code: ErrorCode; kind: FeedActionSheetKind };

export type ComposeStatus =
  | { kind: 'editing' }
  | { kind: 'sending' }
  | { kind: 'done' }
  | { kind: 'failed'; failure: ComposeFailure; failed: FeedPlatform[] };

/** Les limites tant que la route n'a pas répondu (ou si elle échoue) : celles des réseaux liés, par défaut. */
export function defaultComposeLimits(linked: LinkedFeedNetworks): FeedComposeLimits {
  return {
    bluesky: linked.bluesky ? { maxCharacters: BLUESKY_MAX_GRAPHEMES, maxImages: FEED_COMPOSE_MAX_IMAGES } : null,
    mastodon: linked.mastodon
      ? { maxCharacters: MASTODON_DEFAULT_MAX_CHARACTERS, urlLength: MASTODON_DEFAULT_URL_LENGTH, maxImages: MASTODON_DEFAULT_MAX_IMAGES }
      : null,
    sharesPosts: null,
  };
}

const newKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}-${Math.random().toString(36).slice(2, 14)}`;

function readDraft(): string {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    const draft = raw ? (JSON.parse(raw) as { text?: unknown; at?: unknown }) : null;
    if (draft && typeof draft.text === 'string' && typeof draft.at === 'number' && Date.now() - draft.at < DRAFT_TTL_MS) return draft.text;
  } catch {
    // sessionStorage indisponible ou illisible : rien à reprendre.
  }
  return '';
}

function writeDraft(text: string) {
  try {
    if (text.trim()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text, at: Date.now() }));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // tant pis : le texte sera à réécrire
  }
}

type PublishResult = { ok: true; data: FeedPublishResponse } | { ok: false; code: ErrorCode; canReconnect: boolean };

async function publishOn(network: FeedPlatform, text: string, images: readonly ComposeImageItem[], key: string): Promise<PublishResult> {
  const form = new FormData();
  form.append('network', network);
  form.append('text', text);
  form.append('key', key);
  for (const image of images) {
    if (!image.blob) continue;
    form.append('image', image.blob, 'image.jpg');
    form.append('alt', image.alt.trim());
    form.append('width', String(image.width ?? ''));
    form.append('height', String(image.height ?? ''));
  }
  let response: Response;
  try {
    response = await fetch(ROUTE, { method: 'POST', body: form });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', ROUTE);
    return { ok: false, code: 'ERR_NET_OFFLINE', canReconnect: true };
  }
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const failure = readFeedActionFailure(payload);
    rememberFailedRoute(failure.code, ROUTE);
    return { ok: false, ...failure };
  }
  const data = (payload ?? {}) as Partial<FeedPublishResponse>;
  return { ok: true, data: { network, uri: typeof data.uri === 'string' ? data.uri : '', url: safePostUrl(data.url) } };
}

export function useFeedCompose({ linked }: { linked: LinkedFeedNetworks }) {
  const [open, setOpen] = useState(false);
  const [limits, setLimits] = useState<FeedComposeLimits>(() => defaultComposeLimits(linked));
  const [text, setTextState] = useState('');
  const [networks, setNetworks] = useState<FeedPlatform[]>(() => initialComposeNetworks(linked));
  const [images, setImages] = useState<ComposeImageItem[]>([]);
  const [imageError, setImageError] = useState<'unreadable' | 'tooLarge' | null>(null);
  const [status, setStatus] = useState<ComposeStatus>({ kind: 'editing' });
  const [published, setPublished] = useState<Partial<Record<FeedPlatform, FeedPublishResponse>>>({});
  const keyRef = useRef(newKey());
  const sentRef = useRef(false);
  const imagesRef = useRef<ComposeImageItem[]>([]);
  imagesRef.current = images;

  // Les aperçus (URL d'objets) se libèrent en quittant l'écran.
  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl)), []);

  const reset = useCallback(() => {
    imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl));
    setTextState('');
    setNetworks(initialComposeNetworks(linked));
    setImages([]);
    setImageError(null);
    setStatus({ kind: 'editing' });
    setPublished({});
    keyRef.current = newKey();
    sentRef.current = false;
  }, [linked]);

  /** Le + : la sheet s'ouvre, avec le brouillon gardé ; les limites des réseaux liés se relisent. */
  const openCompose = useCallback(() => {
    trackUmami('feed_compose_open');
    reset();
    const draft = readDraft();
    if (draft) setTextState(draft);
    setOpen(true);
    void apiRequest<FeedComposeLimits>(ROUTE, { cache: 'no-store' }).then((result) => {
      if (result.ok) setLimits(result.data);
    });
  }, [reset]);

  const setText = useCallback((next: string) => {
    setTextState(next);
    writeDraft(next);
  }, []);

  /**
   * Fermer la sheet. `discard` (« Annuler ») : le brouillon part. Comptée en `feed_compose_cancel`
   * seulement avant tout envoi ; jamais pendant un envoi.
   */
  const close = useCallback(
    ({ discard }: { discard: boolean }) => {
      if (status.kind === 'sending') return;
      if (!sentRef.current) trackUmami('feed_compose_cancel');
      if (discard) writeDraft('');
      setOpen(false);
      reset();
    },
    [reset, status.kind],
  );

  const toggleNetwork = useCallback((network: FeedPlatform) => {
    setNetworks((current) => (current.includes(network) ? current.filter((entry) => entry !== network) : [...current, network]));
  }, []);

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

  /** Les réseaux qui restent à publier : cochés, et pas encore publiés pour cette rédaction. */
  const pendingNetworks = networks.filter((network) => !published[network]);
  const blocker: ComposeBlocker | null = composeBlocker(
    { text, networks: pendingNetworks, images, imagesPending: images.some((image) => image.status !== 'ready') },
    limits,
  );

  const send = useCallback(
    async (targets: FeedPlatform[]) => {
      if (targets.length === 0) return;
      sentRef.current = true;
      setStatus({ kind: 'sending' });
      const ready = imagesRef.current.filter((image) => image.status === 'ready');
      const trimmed = text.trim();
      const results = await Promise.all(targets.map(async (network) => ({ network, result: await publishOn(network, trimmed, ready, keyRef.current) })));

      const done: Partial<Record<FeedPlatform, FeedPublishResponse>> = {};
      const failures: ComposeFailure[] = [];
      for (const { network, result } of results) {
        if (result.ok) {
          done[network] = result.data;
          trackUmami('feed_compose_publish', { network, images: ready.length });
        } else {
          trackUmami('feed_compose_error', { network, code: result.code });
          failures.push({ network, code: result.code, kind: feedActionSheetKind(result.code, result.canReconnect) });
        }
      }
      setPublished((current) => ({ ...current, ...done }));
      if (failures.length === 0) {
        writeDraft('');
        setStatus({ kind: 'done' });
      } else {
        setStatus({ kind: 'failed', failure: failures[0], failed: failures.map((entry) => entry.network) });
      }
    },
    [text],
  );

  const publish = useCallback(() => {
    if (blocker || status.kind === 'sending') return;
    void send(pendingNetworks);
  }, [blocker, pendingNetworks, send, status.kind]);

  /** « Réessayer » : les seuls réseaux en échec, même clé. */
  const retry = useCallback(() => {
    if (status.kind !== 'failed') return;
    trackUmami('feed_compose_retry', { network: status.failure.network });
    void send(status.failed);
  }, [send, status]);

  /** La sheet d'erreur fermée (ou « Modifier le texte ») : retour au formulaire ; les réseaux publiés ne repartent plus. */
  const backToForm = useCallback(() => setStatus({ kind: 'editing' }), []);

  const openPost = useCallback((network: FeedPlatform) => trackUmami('feed_compose_post_open', { network }), []);

  return {
    open,
    openCompose,
    close,
    limits,
    text,
    setText,
    networks,
    toggleNetwork,
    images,
    imageError,
    addFiles,
    removeImage,
    setAlt,
    blocker,
    status,
    published,
    publish,
    retry,
    backToForm,
    openPost,
  };
}

export type FeedCompose = ReturnType<typeof useFeedCompose>;
