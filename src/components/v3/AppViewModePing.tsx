'use client';

import { useEffect } from 'react';
import { DESKTOP_MEDIA_QUERY } from '@/lib/v3/desktop';
import { trackUmami } from '@/lib/v3/umami';

/**
 * `app_view_desktop` / `app_view_mobile` (05/11, DK1) : l'app vue avec sa mise en page
 * desktop (à partir de 1024px) ou mobile. Posé par le layout de `/app`.
 *
 * Choix de la session, 05/11 : **une fois par visite et par mise en page** (onglet ouvert :
 * sessionStorage, comme `visit_country`) — une fenêtre qui passe le seuil pendant la visite
 * (redimensionnée, tablette tournée) envoie l'autre, une fois. Lu par `matchMedia` dans l'effet,
 * pas par `useIsDesktop` : celui-ci vaut faux à l'hydratation, ce qui compterait une vue mobile à
 * chaque arrivée sur ordinateur. Attend que le script Umami soit chargé ; sans lui (bloqué, hors
 * ligne), rien ne part et l'essai recommence à la visite suivante.
 */
const SENT_PREFIX = 'op.appView.';
const WAIT_MS = 500;
const MAX_TRIES = 20;

export function AppViewModePing() {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(DESKTOP_MEDIA_QUERY);
    let timer: number | null = null;

    const send = () => {
      const mode = query.matches ? 'desktop' : 'mobile';
      try {
        if (window.sessionStorage.getItem(`${SENT_PREFIX}${mode}`)) return;
      } catch {
        return;
      }
      if (timer !== null) window.clearInterval(timer);
      let tries = 0;
      timer = window.setInterval(() => {
        tries += 1;
        if (window.umami) {
          if (timer !== null) window.clearInterval(timer);
          timer = null;
          trackUmami(mode === 'desktop' ? 'app_view_desktop' : 'app_view_mobile');
          try {
            window.sessionStorage.setItem(`${SENT_PREFIX}${mode}`, '1');
          } catch {
            // Stockage refusé : un envoi de plus à la prochaine page, sans gravité.
          }
        } else if (tries >= MAX_TRIES && timer !== null) {
          window.clearInterval(timer);
          timer = null;
        }
      }, WAIT_MS);
    };

    send();
    query.addEventListener('change', send);
    return () => {
      query.removeEventListener('change', send);
      if (timer !== null) window.clearInterval(timer);
    };
  }, []);
  return null;
}
