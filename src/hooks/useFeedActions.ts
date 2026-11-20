'use client';

import { useCallback, useRef, useState } from 'react';
import type { FeedActionSheetState } from '@/components/v3/feed/FeedActionSheet';
import type { FeedNetworkPost, FeedPost } from '@/lib/types/feed';
import type { FeedAction, FeedLikeResponse, FeedRepostResponse } from '@/lib/types/feedActions';
import {
  applyFeedAction,
  feedActionSheetKind,
  planFeedAction,
  readFeedActionFailure,
  type FeedActionFailure,
  type FeedActionTarget,
  type LinkedFeedNetworks,
} from '@/lib/v3/feedScreen';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';

/**
 * Liker (♡) et partager (↻) un post — POST /api/contents/like|repost (contrat :
 * NOTE_feeds_F10_2026-10-06.md). Optimiste : le bouton et le compteur changent au clic (+1 / −1),
 * reviennent en arrière si la route échoue, et l'échec ouvre la sheet (`sheet`). La route agit
 * sur ce qu'elle reçoit : c'est ici qu'on choisit les cibles (`planFeedAction`) — le post ET son
 * jumeau quand les deux réseaux sont liés (07/10), un appel par réseau, en parallèle.
 * Un seul des deux échoue : le bouton reste plein (l'autre a réussi), la sheet parle du réseau en
 * échec, « Réessayer » ne rejoue que lui. Aucun réseau lié : aucun appel, « Connecter … ».
 *
 * Un même bouton ne part pas deux fois (`pending`, par post et par action) ; ♡ et ↻ d'un même
 * post peuvent partir ensemble. `fetch` direct et non `apiRequest` : la sheet a besoin du
 * contexte de l'erreur (`canReconnect`).
 * Umami (liste validée le 06/10) : `feed_like_click` / `feed_repost_click` `{network}` au succès,
 * `feed_unlike_click` / `feed_unrepost_click` pour un retrait (30/10 ; avant : `undo`),
 * `feed_action_error` `{network, code}` à l'échec. Jamais l'identifiant d'un post.
 */
type ActionResult = { ok: true; value: boolean } | ({ ok: false } & FeedActionFailure);

async function postFeedAction(action: FeedAction, body: { platform: string; uri: string; undo: boolean }): Promise<ActionResult> {
  let response: Response;
  try {
    response = await fetch(`/api/contents/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body.undo ? body : { platform: body.platform, uri: body.uri }),
    });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', `/api/contents/${action}`);
    return { ok: false, code: 'ERR_NET_OFFLINE', canReconnect: true };
  }
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const failure = readFeedActionFailure(payload);
    rememberFailedRoute(failure.code, `/api/contents/${action}`);
    return { ok: false, ...failure };
  }
  const data = (payload ?? {}) as Partial<FeedLikeResponse & FeedRepostResponse>;
  const value = action === 'like' ? data.liked : data.reposted;
  // Corps illisible sur un 200 : l'action est faite, on garde la valeur attendue.
  return { ok: true, value: typeof value === 'boolean' ? value : !body.undo };
}

const pendingKey = (uri: string, action: FeedAction) => `${action}:${uri}`;

export function useFeedActions({
  linked,
  updatePost,
}: {
  /** Réseaux liés, d'après la session. */
  linked: LinkedFeedNetworks;
  updatePost: (uri: string, update: (post: FeedPost) => FeedPost) => void;
}) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  const [sheet, setSheet] = useState<FeedActionSheetState | null>(null);
  /** Ce qui a échoué au dernier essai, pour « Réessayer » : les cibles en échec seulement. */
  const failedRef = useRef<{ postUri: string; action: FeedAction; undo: boolean; targets: FeedActionTarget[] } | null>(null);

  /** Un appel par cible, en parallèle ; chaque cible a son optimisme et son retour en arrière. */
  const run = useCallback(
    async (postUri: string, action: FeedAction, undo: boolean, targets: readonly FeedActionTarget[]) => {
      const key = pendingKey(postUri, action);
      if (pendingRef.current.has(key) || targets.length === 0) return;
      pendingRef.current.add(key);
      setPending(new Set(pendingRef.current));
      failedRef.current = null;

      const expected = !undo;
      // Une vidéo (Y3) n'a pas d'action : `act` ne la reçoit jamais, et elle resterait telle quelle.
      const onNetworkPost = (update: (post: FeedNetworkPost) => FeedNetworkPost) => (current: FeedPost) =>
        current.platform === 'youtube' ? current : update(current);
      updatePost(postUri, onNetworkPost((current) => targets.reduce((post, target) => applyFeedAction(post, action, target.source, expected), current)));

      const results = await Promise.all(
        targets.map(async (target) => ({ target, result: await postFeedAction(action, { platform: target.platform, uri: target.uri, undo }) })),
      );

      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));

      const failures: { target: FeedActionTarget; failure: FeedActionFailure }[] = [];
      for (const { target, result } of results) {
        if (result.ok) {
          // L'état confirmé par le réseau (identique à l'état attendu, sauf surprise).
          updatePost(postUri, onNetworkPost((current) => applyFeedAction(current, action, target.source, result.value)));
          const event = action === 'like' ? (undo ? 'feed_unlike_click' : 'feed_like_click') : undo ? 'feed_unrepost_click' : 'feed_repost_click';
          trackUmami(event, { network: target.platform });
        } else {
          // Retour en arrière de cette cible seulement : l'état d'avant le clic.
          updatePost(postUri, onNetworkPost((current) => applyFeedAction(current, action, target.source, undo)));
          trackUmami('feed_action_error', { network: target.platform, code: result.code });
          failures.push({ target, failure: { code: result.code, canReconnect: result.canReconnect } });
        }
      }
      if (failures.length === 0) return;
      // Une sheet à la fois : le premier réseau en échec. Le bouton reste plein si l'autre a réussi.
      const first = failures[0];
      failedRef.current = { postUri, action, undo, targets: failures.map((entry) => entry.target) };
      setSheet({ action, network: first.target.platform, kind: feedActionSheetKind(first.failure.code, first.failure.canReconnect), code: first.failure.code });
    },
    [updatePost],
  );

  const act = useCallback(
    async (post: FeedNetworkPost, action: FeedAction) => {
      const plan = planFeedAction(post, action, linked);
      if (plan.connect) {
        setSheet({ action, network: plan.connect, kind: 'connect', code: null });
        return;
      }
      await run(post.uri, action, plan.undo, plan.targets);
    },
    [linked, run],
  );

  /** « Réessayer » de la sheet : la même action, sur les seules cibles qui ont échoué. */
  const retry = useCallback(() => {
    const failed = failedRef.current;
    if (!failed) return;
    setSheet(null);
    void run(failed.postUri, failed.action, failed.undo, failed.targets);
  }, [run]);

  const isPending = useCallback((uri: string, action: FeedAction) => pending.has(pendingKey(uri, action)), [pending]);

  return { act, retry, isPending, sheet, closeSheet: () => setSheet(null) };
}
