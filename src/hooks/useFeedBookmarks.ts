'use client';

import { useCallback, useRef, useState } from 'react';
import type { FeedPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import type { BookmarkPlatform, FeedBookmarkResponse } from '@/lib/types/feedBookmarks';
import { applyBookmark, bookmarkNotice, planBookmark, type BookmarkTarget } from '@/lib/v3/feedBookmarkScreen';
import { readFeedActionFailure, type LinkedFeedNetworks } from '@/lib/v3/feedScreen';
import type { ErrorCode } from '@/lib/client-errors';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';

/**
 * Le signet d'un post ou d'une vidéo — POST /api/contents/bookmark (26/11/2026 ; état :
 * docs/etat/ETAT_signets.md). Optimiste comme ♡ : le bouton se remplit au clic, un appel par cible
 * (`planBookmark` : le post et son jumeau quand les deux réseaux sont liés), en parallèle.
 *
 * Poser n'échoue pas pour une raison de réseau : la route le garde chez nous et dit ce qu'il en est
 * sur le réseau. La sheet (`sheet`) ne s'ouvre que pour le dire — se reconnecter pour l'envoyer
 * aussi au réseau (`reconnect`), ou le réseau n'a pas répondu (`failed`). Une vraie erreur
 * (retrait que le réseau, muet, n'a pas pu faire ; route en panne ; hors ligne) : le bouton revient
 * à son état d'avant et la sheet montre le code (`error`), « Réessayer » rejoue les seules cibles en
 * échec. Umami : `feed_bookmark_click` / `feed_unbookmark_click` `{network}` quand la route a dit
 * oui, `feed_bookmark_error` `{network, code}` sinon. Jamais l'identifiant d'un post.
 */
export type FeedBookmarkSheetState =
  | { kind: 'reconnect' | 'failed'; network: FeedPlatform; code: string | null }
  | { kind: 'error'; network: BookmarkPlatform; code: ErrorCode };

type CallResult = { ok: true; data: FeedBookmarkResponse } | { ok: false; code: ErrorCode };

const ROUTE = '/api/contents/bookmark';

async function postBookmark(target: BookmarkTarget, undo: boolean): Promise<CallResult> {
  let response: Response;
  try {
    response = await fetch(ROUTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(undo ? { platform: target.platform, uri: target.uri, undo: true } : { platform: target.platform, uri: target.uri }),
    });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', ROUTE);
    return { ok: false, code: 'ERR_NET_OFFLINE' };
  }
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const { code } = readFeedActionFailure(payload);
    rememberFailedRoute(code, ROUTE);
    return { ok: false, code };
  }
  const data = (payload ?? {}) as Partial<FeedBookmarkResponse>;
  return {
    ok: true,
    data: {
      platform: target.platform,
      uri: target.uri,
      bookmarked: typeof data.bookmarked === 'boolean' ? data.bookmarked : !undo,
      network: data.network ?? null,
      code: typeof data.code === 'string' ? data.code : null,
      canReconnect: data.canReconnect === true,
    },
  };
}

export function useFeedBookmarks({
  linked,
  updatePost,
}: {
  linked: LinkedFeedNetworks;
  updatePost: (uri: string, update: (post: FeedPost) => FeedPost) => void;
}) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  const [sheet, setSheet] = useState<FeedBookmarkSheetState | null>(null);
  const failedRef = useRef<{ postUri: string; undo: boolean; targets: BookmarkTarget[] } | null>(null);

  const run = useCallback(
    async (postUri: string, undo: boolean, targets: readonly BookmarkTarget[]) => {
      if (pendingRef.current.has(postUri) || targets.length === 0) return;
      pendingRef.current.add(postUri);
      setPending(new Set(pendingRef.current));
      failedRef.current = null;

      updatePost(postUri, (post) => targets.reduce((current, target) => applyBookmark(current, target.source, !undo), post));
      const results = await Promise.all(targets.map(async (target) => ({ target, result: await postBookmark(target, undo) })));

      pendingRef.current.delete(postUri);
      setPending(new Set(pendingRef.current));

      const done: FeedBookmarkResponse[] = [];
      const failures: { target: BookmarkTarget; code: ErrorCode }[] = [];
      for (const { target, result } of results) {
        if (result.ok) {
          updatePost(postUri, (post) => applyBookmark(post, target.source, result.data.bookmarked));
          trackUmami(undo ? 'feed_unbookmark_click' : 'feed_bookmark_click', { network: target.platform });
          done.push(result.data);
        } else {
          updatePost(postUri, (post) => applyBookmark(post, target.source, undo));
          trackUmami('feed_bookmark_error', { network: target.platform, code: result.code });
          failures.push({ target, code: result.code });
        }
      }
      if (failures.length > 0) {
        failedRef.current = { postUri, undo, targets: failures.map((failure) => failure.target) };
        setSheet({ kind: 'error', network: failures[0].target.platform, code: failures[0].code });
        return;
      }
      if (!undo) {
        const notice = bookmarkNotice(done);
        if (notice) setSheet(notice);
      }
    },
    [updatePost],
  );

  const toggle = useCallback(
    async (post: FeedPost) => {
      const plan = planBookmark(post, linked);
      await run(post.uri, plan.undo, plan.targets);
    },
    [linked, run],
  );

  /** « Réessayer » d'une erreur : le même geste, sur les seules cibles en échec. */
  const retry = useCallback(() => {
    const failed = failedRef.current;
    if (!failed) return;
    setSheet(null);
    void run(failed.postUri, failed.undo, failed.targets);
  }, [run]);

  const isPending = useCallback((uri: string) => pending.has(uri), [pending]);

  return { toggle, retry, isPending, sheet, closeSheet: () => setSheet(null) };
}
