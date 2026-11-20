'use client';

import { useEffect, useState } from 'react';
import { readAppReturn, type AppReturnTarget } from '@/lib/v3/appReturn';

/**
 * D'où vient le détour par l'onboarding ? Lu après le montage (sessionStorage) :
 * - `undefined` : pas encore lu (rendu serveur, premier rendu) — ne rien décider dessus ;
 * - `null` : pas de détour ;
 * - la cible sinon.
 * La page d'import redirige dès que les imports sont finis (30/09) : sans l'état « pas encore lu »,
 * elle pouvait partir vers l'écran Résultat avant d'avoir vu qu'il fallait revenir à l'app.
 */
export function useAppReturn(): AppReturnTarget | null | undefined {
  const [value, setValue] = useState<AppReturnTarget | null | undefined>(undefined);
  useEffect(() => {
    setValue(readAppReturn());
  }, []);
  return value;
}
