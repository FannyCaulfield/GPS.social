'use client';

import { useEffect, useState } from 'react';
import { MAP_EXPERT_CHANGE_EVENT, MAP_EXPERT_STORAGE_KEY, readMapExpert } from '@/lib/v3/mapExpert';

/**
 * Le mode expert de la carte, lu sur l'appareil après le montage (`null` jusque-là : pas de rendu serveur
 * qui dirait autre chose que l'écran) ; suit l'interrupteur des Réglages (même onglet : l'événement ;
 * un autre onglet : `storage`).
 */
export function useMapExpert(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () => setOn(readMapExpert());
    const onStorage = (event: StorageEvent) => {
      if (event.key === MAP_EXPERT_STORAGE_KEY) read();
    };
    read();
    window.addEventListener(MAP_EXPERT_CHANGE_EVENT, read);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(MAP_EXPERT_CHANGE_EVENT, read);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return on;
}
