import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { listDepthRange, pageTimeRange, trackUmamiAt, type UmamiEvent, type UmamiEventData } from '@/lib/v3/umami';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/** La dernière valeur reçue, lisible depuis un observateur ou un nettoyage sans les relancer. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/**
 * Jusqu'où on défile dans une liste (Umami, 30/10 ; Feeds `feed_<feed>_depth`, Relations
 * `relations_<onglet>_depth`) : `{...data, seen, range}` — `seen` = le rang de l'élément le plus bas
 * apparu à l'écran (1 = le premier ; les éléments portent `data-index`), `range` = sa tranche.
 * - Une mesure par liste affichée (`listKey`, null sans liste) : envoyée quand la liste change
 *   ou quand on quitte l'écran. Une liste qui s'allonge (suite chargée au défilement, `items`)
 *   reste la même mesure.
 * - Onglet caché : la profondeur atteinte part tout de suite (le mobile peut ne jamais revenir) ;
 *   au retour, un envoi de plus seulement si l'on descend plus bas — prendre le plus grand `seen`.
 * - `resume` (Feeds, F12) : la même liste retrouvée au retour d'un autre onglet — la profondeur
 *   déjà envoyée pour elle (`deepest()` au départ) ; comme pour l'onglet caché, un envoi de plus
 *   seulement si l'on descend plus bas. Sert une fois, à la première mesure de cette liste.
 */
export function useListDepth({
  listRef,
  listKey,
  items,
  event,
  data,
  resume = null,
}: {
  listRef: RefObject<HTMLElement | null>;
  listKey: string | null;
  /** Le nombre d'éléments rendus : à chaque changement, les nouveaux sont observés. */
  items: number;
  event: UmamiEvent;
  data?: UmamiEventData;
  resume?: { listKey: string; max: number } | null;
}) {
  const latest = useLatest({ event, data });
  const resumeRef = useRef(resume);
  const segment = useRef<{
    listKey: string;
    event: UmamiEvent;
    data?: UmamiEventData;
    path: string;
    max: number;
    sent: number;
  } | null>(null);
  const observer = useRef<IntersectionObserver | null>(null);

  const send = useCallback(() => {
    const at = segment.current;
    if (!at || at.max <= at.sent) return;
    at.sent = at.max;
    const seen = at.max + 1;
    trackUmamiAt(at.path, at.event, { ...at.data, seen, range: listDepthRange(seen) });
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (listKey === null || !list || typeof IntersectionObserver === 'undefined') return;
    const resumed = resumeRef.current?.listKey === listKey ? resumeRef.current.max : -1;
    resumeRef.current = null;
    segment.current = { ...latest.current, listKey, path: window.location.pathname, max: resumed, sent: resumed };
    const watcher = new IntersectionObserver(
      (entries) => {
        const at = segment.current;
        if (!at) return;
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting && Number.isInteger(index) && index > at.max) at.max = index;
        }
      },
      { root: scrollRootOf(list) },
    );
    observer.current = watcher;
    return () => {
      watcher.disconnect();
      observer.current = null;
      send();
      segment.current = null;
    };
  }, [listRef, listKey, latest, send]);

  // Les éléments rendus (au départ, puis la suite chargée) : observer un élément déjà suivi ne fait rien.
  useEffect(() => {
    const list = listRef.current;
    if (!observer.current || !list) return;
    list.querySelectorAll('[data-index]').forEach((node) => observer.current?.observe(node));
  }, [listRef, listKey, items]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') send();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', send);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', send);
    };
  }, [send]);

  /** La liste mesurée et la profondeur atteinte (à garder au départ de l'écran, Feeds F12). */
  const deepest = useCallback(() => {
    const at = segment.current;
    return at ? { listKey: at.listKey, max: Math.max(at.max, at.sent) } : null;
  }, []);

  return { deepest };
}

/**
 * Le temps passé sur un onglet ou une pastille (Umami, 30/10 ; Feeds `feed_<feed>_time`,
 * Relations `relations_<onglet>_time`) : `{...data, seconds, range}` — le temps visible, découpé à
 * chaque changement (`tabKey`) ; le total de l'écran reste `*_page_time`. Envoyé en changeant,
 * quand l'onglet du navigateur est caché (un nouveau compte commence au retour) ou en quittant
 * l'écran ; rien sous 1 s.
 */
export function useTabTime({ tabKey, event, data, enabled = true }: { tabKey: string; event: UmamiEvent; data?: UmamiEventData; enabled?: boolean }) {
  const latest = useLatest({ event, data });

  useEffect(() => {
    // DK5 : la carte du layout desktop ne mesure son temps que sur l'accueil.
    if (!enabled) return;
    const path = window.location.pathname;
    const { event: name, data: extra } = latest.current;
    let visibleSince: number | null = document.visibilityState === 'visible' ? Date.now() : null;

    const flush = () => {
      if (visibleSince === null) return;
      const seconds = Math.round((Date.now() - visibleSince) / 1000);
      visibleSince = null;
      if (seconds < 1) return;
      trackUmamiAt(path, name, { ...extra, seconds, range: pageTimeRange(seconds) });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
      else if (visibleSince === null) visibleSince = Date.now();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [tabKey, latest, enabled]);
}
