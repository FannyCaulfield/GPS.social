'use client';

import { useLocale } from 'next-intl';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { communityLookup, type CommunityCatalog, type CommunityLookup } from '@/lib/v3/communities';

/**
 * Les communautés de la version en cours du graphe (C6) pour tous les écrans de l'app : le layout
 * de `/app` lit le catalogue côté serveur (`communityCatalogService`, Redis) et le pose ici ; un
 * écran lit `useCommunities()` — nom dans la langue de l'écran, teinte, classes. Aucune requête
 * côté navigateur.
 *
 * La valeur ne change qu'avec la version du catalogue et la langue : la carte, qui ne dépend que du
 * numéro de version, n'est pas rechargée quand le layout est rendu à nouveau.
 */
const CommunitiesContext = createContext<CommunityLookup>(communityLookup(null, 'fr'));

export function CommunitiesProvider({ catalog, children }: { catalog: CommunityCatalog | null; children: ReactNode }) {
  const locale = useLocale();
  // Dépend de la version, pas de l'objet : un nouveau rendu du layout rend un nouvel objet.
  const version = catalog?.version ?? null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(() => communityLookup(catalog, locale), [version, locale]);
  return <CommunitiesContext.Provider value={value}>{children}</CommunitiesContext.Provider>;
}

export function useCommunities(): CommunityLookup {
  return useContext(CommunitiesContext);
}
