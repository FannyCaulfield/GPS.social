'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { pageTimeRange, trackUmamiAt, type PageTimeEvent } from '@/lib/v3/umami';

/**
 * Temps passé sur une page → Umami `{seconds, range}`, sous le nom de l'écran (`event` :
 * `settings_page_time`, `feed_page_time` ; 30/10) ; posé par le layout de l'écran.
 *
 * - Seul le temps où la page est visible compte : l'onglet caché (autre onglet, appli en fond,
 *   écran verrouillé) arrête le compteur et envoie le temps déjà passé ; au retour, un nouveau
 *   compte commence. Une visite peut donc donner plusieurs envois, à additionner.
 * - Envoi : en quittant la page (navigation dans l'app, fermeture, onglet caché). Moins d'une
 *   seconde : rien (redirection, double montage du mode dev).
 * - L'événement est rattaché à la page mesurée (`trackUmamiAt`), pas à celle où l'on arrive.
 * Une fermeture brutale sur mobile peut perdre le dernier envoi : les durées sont un minimum.
 */
export function PageTimeTracker({ event }: { event: PageTimeEvent }) {
  // next/navigation : le chemin avec la langue, comme le pageview d'Umami.
  const pathname = usePathname();

  useEffect(() => {
    let visibleSince: number | null = document.visibilityState === 'visible' ? Date.now() : null;

    const flush = () => {
      if (visibleSince === null) return;
      const seconds = Math.round((Date.now() - visibleSince) / 1000);
      visibleSince = null;
      if (seconds < 1) return;
      trackUmamiAt(pathname, event, { seconds, range: pageTimeRange(seconds) });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
      else if (visibleSince === null) visibleSince = Date.now();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [pathname, event]);

  return null;
}
