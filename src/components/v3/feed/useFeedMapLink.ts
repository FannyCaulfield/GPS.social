'use client';

import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import { usePublishHomeFeedLink } from '@/components/v3/HomePanelState';
import type { FeedAuthorPositions, FeedPost } from '@/lib/types/feed';
import { feedMapLink } from '@/lib/v3/feedAuthorPositions';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * La ligne de lecture : une bande fine au milieu de la hauteur du panneau (05/11 : le post
 * lu est celui du milieu). Le post qui la croise est le post lu ; entre deux posts (l'espace
 * qui les sépare), le dernier lu le reste.
 */
const READING_BAND_MARGIN = '-50% 0px -49% 0px';
/** L'attribut posé sur la ligne du post lu (son halo rose, `globals.css`). */
export const FEED_MAP_READING_ATTRIBUTE = 'data-map-reading';

/**
 * Desktop DK4 : le feed du panneau dit à la carte l'auteur du post lu (`usePublishHomeFeedLink`).
 * Détecter, pas placer : un IntersectionObserver (la règle
 * `v3-responsive` : aucune mesure pour la mise en page), aucun état React dans le feed — le halo du
 * post lu est un attribut posé sur sa ligne, la carte seule se rend de nouveau quand le post lu
 * change. Un auteur sans place (121) : son post n'a rien de spécial.
 */
export function useFeedMapLink({
  enabled,
  listRef,
  posts,
  positions,
  fromScroll = false,
}: {
  enabled: boolean;
  listRef: RefObject<HTMLElement | null>;
  posts: readonly FeedPost[];
  positions: FeedAuthorPositions | null | undefined;
  /** `/discover` (22/12) : rien n'est lu avant le premier défilement — la carte ne part pas toute seule à l'arrivée. */
  fromScroll?: boolean;
}): void {
  const publish = usePublishHomeFeedLink();
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const readingRef = useRef<number | null>(null);
  const waitingRef = useRef(fromScroll);
  const markedRef = useRef<Element | null>(null);

  const update = useCallback(() => {
    const index = waitingRef.current ? null : readingRef.current;
    const link = feedMapLink(postsRef.current, positionsRef.current, index);
    const list = listRef.current;
    const reading = link?.reading && index !== null ? list?.querySelector(`[data-index="${index}"]`) ?? null : null;
    if (markedRef.current !== reading) {
      markedRef.current?.removeAttribute(FEED_MAP_READING_ATTRIBUTE);
      reading?.setAttribute(FEED_MAP_READING_ATTRIBUTE, '');
      markedRef.current = reading;
    }
    publish(link);
  }, [listRef, publish]);

  // Une autre liste (pastille, nouveaux posts, retrait d'un post) : les lignes sont autres.
  const signature = useMemo(() => posts.map((post) => post.uri).join('\n'), [posts]);

  useEffect(() => {
    const list = listRef.current;
    if (!enabled || !list || typeof IntersectionObserver === 'undefined') return;
    readingRef.current = null;
    waitingRef.current = fromScroll;
    const root = scrollRootOf(list);
    const onFirstScroll = () => {
      waitingRef.current = false;
      update();
    };
    if (fromScroll) root?.addEventListener('scroll', onFirstScroll, { once: true, passive: true });
    const indexOf = (target: Element) => Number((target as HTMLElement).dataset.index);
    const reading = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const index = indexOf(entry.target);
          if (!Number.isInteger(index) || !entry.isIntersecting || index === readingRef.current) continue;
          readingRef.current = index;
          changed = true;
        }
        if (changed) update();
      },
      { root, rootMargin: READING_BAND_MARGIN },
    );
    list.querySelectorAll('[data-index]').forEach((node) => {
      reading.observe(node);
    });
    return () => {
      reading.disconnect();
      root?.removeEventListener('scroll', onFirstScroll);
      markedRef.current?.removeAttribute(FEED_MAP_READING_ATTRIBUTE);
      markedRef.current = null;
      readingRef.current = null;
      publish(null);
    };
  }, [enabled, fromScroll, listRef, signature, update, publish]);

  // Les places arrivent (ou changent à la relecture) : le même post lu, ses points.
  useEffect(() => {
    if (enabled) update();
  }, [enabled, positions, update]);
}
