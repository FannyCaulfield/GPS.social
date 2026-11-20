'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { AccountCardLinked, AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard';
import { DEFAULT_PROFILE_LINK_VIEWER, profileLinkViewer, type ProfileLinkViewer } from '@/lib/v3/profileLinks';

/**
 * Les comptes de la personne qui regarde, pour toutes les cartes de profil de l'app (03/11) :
 * le layout de `/app` les lit dans la session (`accountCardTargets`) et les pose ici.
 * - `links` : où mènent les pseudos Bluesky et Mastodon d'une carte (son app Bluesky ou Eurosky, son
 *   instance Mastodon : `profileLinks.ts`) ;
 * - `linked`, `reconnect` : les réseaux liés et de quoi les reconnecter, pour la fiche de communauté
 *   ouverte depuis une carte de profil (ses comptes influents ont leur carte et leur « Suivre »).
 * Sans provider (vitrines de `/dev/components`) : rien de lié, liens vers bsky.app et l'instance de
 * la personne affichée.
 */
export type ViewerAccounts = {
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  links: ProfileLinkViewer;
};

const NO_VIEWER: ViewerAccounts = { linked: { bluesky: false, mastodon: false }, reconnect: {}, links: DEFAULT_PROFILE_LINK_VIEWER };

const ViewerAccountsContext = createContext<ViewerAccounts>(NO_VIEWER);

export function ViewerAccountsProvider({
  linked,
  reconnect,
  children,
}: {
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  children: ReactNode;
}) {
  // Un nouveau rendu du layout rend de nouveaux objets : la valeur suit leur contenu.
  const key = JSON.stringify([linked, reconnect]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(() => ({ linked, reconnect, links: profileLinkViewer(reconnect) }), [key]);
  return <ViewerAccountsContext.Provider value={value}>{children}</ViewerAccountsContext.Provider>;
}

export function useViewerAccounts(): ViewerAccounts {
  return useContext(ViewerAccountsContext);
}
