'use client';

import { useEffect } from 'react';
import { useTimeZone } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { TIME_ZONE_COOKIE, validTimeZone } from '@/lib/v3/timeZone';

/**
 * Dépose le fuseau du navigateur dans le cookie que lit `src/i18n/request.ts` (`src/lib/v3/timeZone.ts`).
 * Si la page a été rendue dans un autre fuseau (première visite hors de France), elle est relue une fois
 * pour que les heures affichées soient celles de la personne ; une fois par session au plus (un cookie
 * refusé ne fait pas tourner la page en boucle).
 */
const REFRESHED_KEY = 'op.timeZoneRefreshed';
const ONE_YEAR_SECONDS = 365 * 24 * 3600;

export function TimeZoneCookie() {
  const rendered = useTimeZone();
  const router = useRouter();

  useEffect(() => {
    let browser: string | null = null;
    try {
      browser = validTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
      return;
    }
    if (!browser) return;

    const current = document.cookie.split('; ').find((c) => c.startsWith(`${TIME_ZONE_COOKIE}=`))?.slice(TIME_ZONE_COOKIE.length + 1);
    if (current !== browser) {
      const secure = window.location.protocol === 'https:' ? '; secure' : '';
      document.cookie = `${TIME_ZONE_COOKIE}=${browser}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax${secure}`;
    }

    if (browser === rendered) return;
    try {
      if (window.sessionStorage.getItem(REFRESHED_KEY)) return;
      window.sessionStorage.setItem(REFRESHED_KEY, '1');
    } catch {
      return;
    }
    router.refresh();
  }, [rendered, router]);

  return null;
}
