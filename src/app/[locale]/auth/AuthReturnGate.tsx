'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from '@/i18n/navigation';
import { authReturnTarget, type AuthReturnPage } from '@/lib/onboarding/authReturn';
import { takePendingConnection } from '@/lib/onboarding/pendingConnection';

/**
 * L'aiguillage de `/auth/error` et `/auth/signin` : lit le marqueur de `pendingConnection`
 * (sessionStorage, côté navigateur seulement), décide avec `authReturnTarget` et renvoie vers
 * l'écran v3. Rien n'est affiché. La décision ne se prend qu'une fois (le marqueur est consommé ;
 * en dev, StrictMode rejoue l'effet).
 */
export function AuthReturnGate({
  page,
  authError,
  user,
}: {
  page: AuthReturnPage;
  authError: string | null;
  user: { has_onboarded: boolean } | null;
}) {
  const router = useRouter();
  const decided = useRef(false);

  useEffect(() => {
    if (decided.current) return;
    decided.current = true;
    router.replace(authReturnTarget({ page, authError, pendingNetwork: takePendingConnection(), user }));
  }, [page, authError, user, router]);

  return null;
}
