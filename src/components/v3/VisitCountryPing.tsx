'use client';

import { useEffect } from 'react';
import { trackUmami } from '@/lib/v3/umami';

/**
 * `visit_country`, une fois par visite (onglet ouvert : sessionStorage) — 02/11. Le pays
 * n'est pas connu ici : le relais de l'app (`/api/op/api/send`) le calcule d'après l'adresse du
 * visiteur et l'ajoute à l'événement, parce qu'Umami Cloud, joint par notre serveur, met tout le
 * monde en France. Dans Umami : Events → `visit_country` → la donnée `country`.
 * Attend que le script Umami soit chargé (il l'est après l'affichage) ; sans lui (bloqué, hors
 * ligne), rien ne part et l'essai recommence à la visite suivante.
 */
const SENT_KEY = 'op.visitCountry';
const WAIT_MS = 500;
const MAX_TRIES = 20;

export function VisitCountryPing() {
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(SENT_KEY)) return;
    } catch {
      return;
    }
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (window.umami) {
        window.clearInterval(timer);
        trackUmami('visit_country');
        try {
          window.sessionStorage.setItem(SENT_KEY, '1');
        } catch {
          // Stockage refusé : un envoi de plus à la prochaine page, sans gravité.
        }
      } else if (tries >= MAX_TRIES) {
        window.clearInterval(timer);
      }
    }, WAIT_MS);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}
