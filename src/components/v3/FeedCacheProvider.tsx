'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { usePathname } from '@/i18n/navigation';
import { applyPendingFeedScroll, createFeedCache, feedCacheFor, type FeedCache } from '@/lib/v3/feedCache';

/**
 * La mémoire de Feeds pour la durée de la visite de l'app (F12, `src/lib/v3/feedCache.ts`) : posée
 * par le layout de `/app`, qui reste monté d'un onglet à l'autre ; en mémoire seulement, perdue au
 * rechargement et à la déconnexion (la page entière repart). `viewerId` : la personne de la session ;
 * une autre personne → une mémoire neuve.
 *
 * Position de défilement au retour sur Feeds : l'écran la remet dès son montage, mais Next.js, juste
 * après (effet du segment qui change, au-dessus de l'écran), peut ramener le haut de la page en vue.
 * Ce provider est au-dessus : son effet passe après, dans le même rendu, et remet la position avant
 * que rien ne soit peint (`applyPendingFeedScroll`). L'écran a un secours si le rendu est découpé.
 */
const FeedCacheContext = createContext<FeedCache | null>(null);

export function FeedCacheProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  const [stored, setStored] = useState(() => createFeedCache(viewerId));
  const cache = feedCacheFor(stored, viewerId);
  if (cache !== stored) setStored(cache);
  // Rendu à chaque navigation : son effet suit celui de Next.js qui fait défiler.
  usePathname();
  useLayoutEffect(() => {
    applyPendingFeedScroll(cache);
  });
  return <FeedCacheContext.Provider value={cache}>{children}</FeedCacheContext.Provider>;
}

/** La mémoire de Feeds ; hors du layout de `/app` (vitrines), une mémoire propre au composant. */
export function useFeedCache(): FeedCache {
  const context = useContext(FeedCacheContext);
  const [local] = useState(() => createFeedCache(null));
  return context ?? local;
}
