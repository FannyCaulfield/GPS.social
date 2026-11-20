'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MyNetworkItem } from '@/lib/types/myNetwork';
import type { RelationsMapTab } from '@/lib/v3/relationsMap';

/**
 * Desktop, DK5 (esquisse D8 `146:8573`) : ce que partagent la carte du layout de `/app` et l'écran
 * Relations posé dans le panneau.
 *
 * - **La modale « Vos relations dans <nom> »** (`modal`) : ouverte par un clic sur une bulle (la
 *   carte) ou sur une pastille de « Communautés de vos followers » (l'écran) ; la pastille de sa
 *   communauté reste allumée tant qu'elle est ouverte ; ses points s'allument sur la carte.
 *   `anchor` : où l'on a cliqué sur la carte (pixels du canevas), pour la poser à côté ; null (une
 *   pastille) : la carte glisse vers la bulle et la modale se pose à côté du centre de la partie
 *   visible.
 * - **« Voir les N dans le panneau → »** (`filterRequest`) : l'écran passe sur « Vous suit », filtré
 *   sur la communauté ou la sous-communauté (090, 122), puis efface la demande.
 * - **Une ligne de la modale** ouvre la carte de profil de l'écran (`openProfile`, posé par l'écran) :
 *   la même que ses lignes, dans le panneau, avec « ← Mes relations ».
 *
 * - **L'onglet ouvert** (`tab`, 06/11 et 09/11) : la carte allume ses personnes (Suivi : mes
 *   abonnements ; Vous suit : mes abonnés ; Lien mutuel : les deux ; À suivre : les personnes à suivre),
 *   leurs noms au survol.
 *
 * Mobile : personne n'ouvre la modale (l'écran ne s'en sert qu'au-dessus du seuil).
 */
export type RelationsMapTarget = { community: number; sub: string | null };
export type RelationsMapModal = RelationsMapTarget & { anchor: [number, number] | null };

type RelationsMapState = {
  /** L'onglet de Relations ouvert, ce que la carte allume ; null : l'écran n'est pas monté (ou mobile). */
  tab: RelationsMapTab | null;
  setTab: (tab: RelationsMapTab | null) => void;
  modal: RelationsMapModal | null;
  openModal: (modal: RelationsMapModal) => void;
  closeModal: () => void;
  filterRequest: (RelationsMapTarget & { token: number }) | null;
  requestFilter: (target: RelationsMapTarget) => void;
  clearFilterRequest: () => void;
  /** La carte de profil d'une ligne de la modale ; null tant que l'écran Relations n'est pas monté. */
  openProfile: (item: MyNetworkItem) => void;
  setProfileOpener: (open: ((item: MyNetworkItem) => void) | null) => void;
};

const RelationsMapContext = createContext<RelationsMapState>({
  tab: null,
  setTab: () => undefined,
  modal: null,
  openModal: () => undefined,
  closeModal: () => undefined,
  filterRequest: null,
  requestFilter: () => undefined,
  clearFilterRequest: () => undefined,
  openProfile: () => undefined,
  setProfileOpener: () => undefined,
});

export function RelationsMapProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<RelationsMapTab | null>(null);
  const [modal, setModal] = useState<RelationsMapModal | null>(null);
  const [filterRequest, setFilterRequest] = useState<(RelationsMapTarget & { token: number }) | null>(null);
  const tokenRef = useRef(0);
  const openerRef = useRef<((item: MyNetworkItem) => void) | null>(null);
  const openModal = useCallback((next: RelationsMapModal) => setModal(next), []);
  const closeModal = useCallback(() => setModal(null), []);
  const requestFilter = useCallback((target: RelationsMapTarget) => {
    tokenRef.current += 1;
    setFilterRequest({ ...target, token: tokenRef.current });
  }, []);
  const clearFilterRequest = useCallback(() => setFilterRequest(null), []);
  const openProfile = useCallback((item: MyNetworkItem) => openerRef.current?.(item), []);
  const setProfileOpener = useCallback((open: ((item: MyNetworkItem) => void) | null) => {
    openerRef.current = open;
  }, []);
  const value = useMemo(
    () => ({ tab, setTab, modal, openModal, closeModal, filterRequest, requestFilter, clearFilterRequest, openProfile, setProfileOpener }),
    [tab, modal, openModal, closeModal, filterRequest, requestFilter, clearFilterRequest, openProfile, setProfileOpener],
  );
  return <RelationsMapContext.Provider value={value}>{children}</RelationsMapContext.Provider>;
}

export function useRelationsMap(): RelationsMapState {
  return useContext(RelationsMapContext);
}
