'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedNetworkPost, FeedPost } from '@/lib/types/feed';
import type { FeedAuthorPostResponse, FeedAuthorProfile, FeedAuthorProfileResponse } from '@/lib/types/feedAuthor';
import { startReadyTime } from '@/hooks/useReadyTime';
import { apiRequest } from '@/lib/v3/apiRequest';

/**
 * La carte de profil ouverte depuis un post du feed (F8) : POST /api/contents/author.
 *
 * - `open(post)` : la carte s'ouvre aussitôt sur ce que le post dit (nom, avatar, réseau) ; le
 *   profil arrive ensuite (relation, comptes, cibles à suivre). `status` : `loading` → `ready`.
 * - La preuve du post (`authorProof`, posée par GET /api/contents/feed) part avec lui : sans
 *   elle, la route rend `profile: null`.
 * - Profil introuvable (`profile: null`) ou lecture en échec : la carte reste sur le post, sans
 *   bouton — pas d'erreur affichée, rien n'est perdu.
 * - `reload()` : relit le profil de la carte ouverte (après un job de follow).
 */
export type FeedAuthorState = {
  /** Le post sur lequel on a tapé (jamais une vidéo YouTube : elle n'a pas de carte d'auteur). */
  post: FeedNetworkPost;
  profile: FeedAuthorProfile | null;
  status: 'loading' | 'ready';
};

export function useFeedAuthor() {
  const [state, setState] = useState<FeedAuthorState | null>(null);
  // La réponse d'une carte fermée ou remplacée entre-temps est ignorée.
  const current = useRef<string | null>(null);

  const read = useCallback(async (post: FeedNetworkPost) => {
    const result = await apiRequest<FeedAuthorProfileResponse>('/api/contents/author', {
      method: 'POST',
      body: JSON.stringify({ platform: post.platform, uri: post.uri, handle: post.handle, proof: post.authorProof }),
    });
    if (current.current !== post.uri) return false;
    setState({ post, profile: result.ok ? result.data.profile : null, status: 'ready' });
    return result.ok;
  }, []);

  const open = useCallback(
    (post: FeedNetworkPost) => {
      current.current = post.uri;
      setState({ post, profile: null, status: 'loading' });
      // Umami (02/12) : le temps d'attente de la carte de l'auteur, du tap à sa lecture
      // (`perf_profile_ready_*` `{source: feed}`) ; rien en échec, ni si la carte est fermée ou remplacée avant.
      const timer = startReadyTime('profile');
      void read(post).then((shown) => (shown ? timer.done({ source: 'feed' }) : timer.cancel()));
    },
    [read],
  );

  const close = useCallback(() => {
    current.current = null;
    setState(null);
  }, []);

  const reload = useCallback(() => {
    if (state) void read(state.post);
  }, [read, state]);

  return { state, open, close, reload };
}

/**
 * Le dernier post d'un contact, pour la carte de profil ouverte depuis Relations :
 * GET /api/contents/author-post. `identityId` null (carte fermée, contact sans identité) : rien.
 * En échec ou sans post : null, la carte s'affiche sans le bloc.
 */
export function useAuthorLastPost(identityId: string | null): FeedPost | null {
  const [found, setFound] = useState<{ identityId: string; post: FeedPost | null } | null>(null);

  useEffect(() => {
    if (!identityId) return;
    let cancelled = false;
    void apiRequest<FeedAuthorPostResponse>(`/api/contents/author-post?identity=${encodeURIComponent(identityId)}`, { cache: 'no-store' }).then((result) => {
      if (!cancelled) setFound({ identityId, post: result.ok ? result.data.post : null });
    });
    return () => {
      cancelled = true;
    };
  }, [identityId]);

  return identityId && found?.identityId === identityId ? found.post : null;
}
