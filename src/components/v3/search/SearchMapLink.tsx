'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { sameSearchMapLink, type SearchMapLink } from '@/lib/v3/searchMap';

/**
 * **Le lien Recherche → carte** (desktop, DK7 ; esquisse D9 `146:9488`) : la Recherche du panneau
 * dit à la carte du layout ce qu'elle allume (`SearchMapLink` : balises, ligne survolée, bulles
 * allumées, anneaux) ; la carte lui renvoie un clic sur une balise (`pressMark`), qui ouvre la carte
 * de profil du compte dans le panneau. Posé par `DesktopAppProviders`, comme le lien feed → carte de
 * DK4 : à part de l'état de l'accueil, la Recherche n'a que le setter (stable).
 */
type SearchMapLinkState = {
  link: SearchMapLink | null;
  /** Un clic sur la balise d'un compte trouvé (sa clé `i:` / `x:`). */
  pressMark: (key: string) => void;
};

type SearchMapLinkPublisher = {
  publish: (link: SearchMapLink | null) => void;
  /** La Recherche dit quoi faire d'un clic sur une balise ; null : rien (écran quitté). */
  onMarkPress: (handler: ((key: string) => void) | null) => void;
};

const SearchMapLinkContext = createContext<SearchMapLinkState>({ link: null, pressMark: () => undefined });
const SearchMapLinkPublisherContext = createContext<SearchMapLinkPublisher>({ publish: () => undefined, onMarkPress: () => undefined });

export function SearchMapLinkProvider({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<SearchMapLink | null>(null);
  const handlerRef = useRef<((key: string) => void) | null>(null);
  const publish = useCallback((next: SearchMapLink | null) => {
    setLink((previous) => (sameSearchMapLink(previous, next) ? previous : next));
  }, []);
  const onMarkPress = useCallback((handler: ((key: string) => void) | null) => {
    handlerRef.current = handler;
  }, []);
  const pressMark = useCallback((key: string) => handlerRef.current?.(key), []);
  const publisher = useMemo(() => ({ publish, onMarkPress }), [publish, onMarkPress]);
  const state = useMemo(() => ({ link, pressMark }), [link, pressMark]);
  return (
    <SearchMapLinkPublisherContext.Provider value={publisher}>
      <SearchMapLinkContext.Provider value={state}>{children}</SearchMapLinkContext.Provider>
    </SearchMapLinkPublisherContext.Provider>
  );
}

/** Pour la carte : ce que la Recherche allume (null : rien), et le clic sur une balise. */
export function useSearchMapLink(): SearchMapLinkState {
  return useContext(SearchMapLinkContext);
}

/** Pour la Recherche : dire à la carte ce qu'elle allume, et quoi faire d'un clic sur une balise. */
export function usePublishSearchMapLink(): SearchMapLinkPublisher {
  return useContext(SearchMapLinkPublisherContext);
}
