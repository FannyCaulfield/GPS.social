'use client';

import { useEffect, useRef, useState } from 'react';
import { followJobSheetShown } from '@/lib/v3/followJobSheet';

/**
 * La sheet d'un job (suivi, retrait) ouverte dès que la demande part, sans attendre `open` (28/12) : l'écran le
 * pose à la réponse (job créé ou erreur), et elle reste. Rien à faire d'après la base : l'écran ne pose rien,
 * elle se ferme. Fermée pendant l'envoi : elle ne revient pas à la réponse (l'écran l'apprend alors par
 * `onOpenChange`), sauf sur une erreur ou un job déjà fini.
 */
export function useJobSheetAtLaunch({
  open,
  onOpenChange,
  launching,
  active,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** La demande est partie, sans réponse encore. */
  launching: boolean;
  /** Le job tourne ou est en pause. */
  active: boolean;
}) {
  const [closedAtLaunch, setClosedAtLaunch] = useState(false);
  const change = useRef(onOpenChange);
  useEffect(() => {
    change.current = onOpenChange;
  }, [onOpenChange]);
  useEffect(() => {
    if (launching || !closedAtLaunch) return;
    if (open && active) change.current(false);
    setClosedAtLaunch(false);
  }, [launching, closedAtLaunch, open, active]);
  const closeAtLaunch = () => setClosedAtLaunch(true);

  return {
    open: followJobSheetShown({ open, launching, closedAtLaunch, active }),
    onOpenChange: (next: boolean) => (launching && !next ? closeAtLaunch() : onOpenChange(next)),
    /** Le bouton « Fermer » : celui de l'écran, sauf pendant l'envoi. */
    onClose: (close: () => void) => (launching ? closeAtLaunch : close),
  };
}
