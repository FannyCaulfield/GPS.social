'use client';

import { useEffect } from 'react';
import { isInvitationArrival, withoutInvitationParam } from '@/lib/v3/invite';
import { trackUmami } from '@/lib/v3/umami';

const WAIT_MS = 250;
const MAX_TRIES = 40;

/**
 * L'arrivée par le lien d'une invitation (10/12/2026) : la landing lit `?via=invitation`, envoie
 * `landing_via_invitation` (Umami ne voit pas le `?`, `data-exclude-search`) et retire le paramètre de
 * l'adresse (`history.replaceState` : un rechargement ou un partage ne recompte pas). Le script d'Umami
 * peut arriver après la page : l'événement l'attend 10 s au plus.
 */
export function useInvitationArrival() {
  useEffect(() => {
    if (!isInvitationArrival(window.location.search)) return;
    window.history.replaceState(window.history.state, '', withoutInvitationParam(window.location.href));
    let tries = 0;
    let timer: number | undefined;
    const send = () => {
      if (window.umami || tries >= MAX_TRIES) {
        trackUmami('landing_via_invitation');
        return;
      }
      tries += 1;
      timer = window.setTimeout(send, WAIT_MS);
    };
    send();
    return () => window.clearTimeout(timer);
  }, []);
}
