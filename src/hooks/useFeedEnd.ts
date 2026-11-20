import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { trackUmami, trackUmamiAt, type FeedEndExit, type FeedTab } from '@/lib/v3/umami';

type FeedEndData = { feed: FeedTab; community?: number };

/**
 * Le bout d'un feed (Umami, 30/10) : `feed_end_<feed>_reached` (`personal`, `global`,
 * `community` avec son numéro) quand le bloc de fin de liste apparaît à l'écran, une fois par liste
 * (`listKey`) ; puis UN `feed_end_exit` `{via}`, la façon
 * d'en sortir :
 * - `next`, `back_to_top`, `tab`, `new_posts` : passés par `exit(via)` depuis les clics de l'écran,
 *   avant que la liste ne change ;
 * - `scroll_up` : le bloc sort de l'écran par le bas (la personne remonte d'elle-même) ;
 * - `leave` : l'écran quitté (autre onglet de l'app, onglet du navigateur caché, fermeture).
 * La sortie est rattachée à la page du feed (`trackUmamiAt`), même quand l'URL est déjà la suivante.
 *
 * Retour d'un autre onglet sur une liste gardée (F12) : ce n'est pas une nouvelle liste.
 * `resumeReached` = la liste dont le bout a déjà été compté avant le départ (`reachedKey()`, gardé
 * par la mémoire de Feeds) : la retrouver au bout ne le recompte pas.
 */
export function useFeedEnd(
  endRef: RefObject<HTMLElement | null>,
  listKey: string,
  data: FeedEndData,
  posts: number,
  resumeReached: string | null = null,
) {
  // Le bout atteint, en attente de sa sortie : ce qu'on joindra à `feed_end_exit`, et la page.
  const pending = useRef<{ data: FeedEndData; path: string } | null>(null);
  const reachedKey = useRef<string | null>(resumeReached);
  const latest = useRef({ data, posts });
  useEffect(() => {
    latest.current = { data, posts };
  });

  const exit = useCallback((via: FeedEndExit) => {
    const at = pending.current;
    if (!at) return;
    pending.current = null;
    trackUmamiAt(at.path, 'feed_end_exit', { ...at.data, via });
  }, []);

  useEffect(() => {
    const node = endRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting) {
        if (reachedKey.current === listKey) return;
        reachedKey.current = listKey;
        const { data: reached, posts: count } = latest.current;
        pending.current = { data: reached, path: window.location.pathname };
        const { feed, ...community } = reached;
        trackUmami(`feed_end_${feed}_reached`, { ...community, posts: count });
      } else if (entry.boundingClientRect.top > 0) {
        exit('scroll_up');
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [endRef, listKey, exit]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') exit('leave');
    };
    const onPageHide = () => exit('leave');
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      exit('leave');
    };
  }, [exit]);

  /** La liste dont le bout a été compté (à garder au départ de l'écran). */
  const reached = useCallback(() => reachedKey.current, []);

  return { exit, reached };
}
