'use client';

import { signOut } from 'next-auth/react';
import { useLocale } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { clearCacheOnLogout } from '@/lib/utils/clearUserCache';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';

/**
 * « Me déconnecter » des Réglages : le cache de la personne vidé, la session fermée, retour au
 * Landing. Le même geste depuis la ligne de « Mon compte » et, sur desktop, depuis le menu de
 * gauche (DK8, 06/11) ; Umami : `settings_logout_click`, une fois.
 */
export function useSettingsLogout(userId: string | undefined) {
  const locale = useLocale();
  const [loggingOut, setLoggingOut] = useState(false);
  const pendingRef = useRef(false);
  const logout = useCallback(async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    trackUmami('settings_logout_click');
    setLoggingOut(true);
    await clearCacheOnLogout(userId);
    await signOut({ callbackUrl: `/${locale}${V3_LANDING_PATH}` });
  }, [locale, userId]);
  return { loggingOut, logout };
}
