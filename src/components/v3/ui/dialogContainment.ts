'use client';

import { createContext, useContext } from 'react';

/**
 * Ouvrir les sheets et les modales du v3 DANS une zone de la page plutôt que par-dessus toute la
 * page : l'aperçu des textes de `/admin/textes` (`docs/etat/ETAT_admin_textes.md`) montre les vraies
 * `BottomSheet` et `ErrorModal` à côté du champ qu'on remplit. Dans la zone, le dialogue est rendu
 * dans `container` (qui doit être un bloc conteneur pour `position: fixed`, par exemple avec un
 * `transform`), sans piège à focus ni verrou du défilement (`modal={false}`), sans prendre le focus
 * à l'ouverture. Sans ce contexte (toute l'app) : rien ne change.
 */
export type DialogContainment = { container: HTMLElement };

export const DialogContainmentContext = createContext<DialogContainment | null>(null);

export function useDialogContainment(): DialogContainment | null {
  return useContext(DialogContainmentContext);
}
