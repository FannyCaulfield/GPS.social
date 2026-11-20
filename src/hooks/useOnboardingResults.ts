'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { isApiErrorCode, type ErrorCode } from '@/lib/client-errors';
import type { OnboardingResultSource, OnboardingResultsResponse } from '@/lib/types/onboarding';
import { orderSources } from '@/lib/v3/onboardingResults';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { rememberFailedRoute } from '@/lib/v3/umami';

export type OnboardingResultsState =
  | { status: 'loading' }
  | { status: 'error'; code: ErrorCode }
  | { status: 'ready'; sources: OnboardingResultSource[] };

/**
 * GET /api/onboarding/results, lu au montage — écrans Résultat et Reconnexion automatique.
 * Plusieurs secondes pour une archive X géante (cache Redis 5 min) : l'écran affiche un état de
 * chargement. Sources dans l'ordre de networks.ts. 401 → Landing. `reload` relit la route.
 * Aucun état gardé entre deux affichages : un rechargement relit la route.
 */
export function useOnboardingResults(): { state: OnboardingResultsState; reload: () => Promise<void> } {
  const router = useRouter();
  const [state, setState] = useState<OnboardingResultsState>({ status: 'loading' });

  const reload = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const response = await fetch('/api/onboarding/results', { cache: 'no-store' });
      if (response.status === 401) {
        router.replace(V3_LANDING_PATH);
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        const raw = body?.code;
        const code = isApiErrorCode(raw) ? raw : 'ERR_SRV_INTERNAL';
        rememberFailedRoute(code, '/api/onboarding/results');
        setState({ status: 'error', code });
        return;
      }
      const data = (await response.json()) as OnboardingResultsResponse;
      setState({ status: 'ready', sources: orderSources(data.sources) });
    } catch {
      rememberFailedRoute('ERR_NET_OFFLINE', '/api/onboarding/results');
      setState({ status: 'error', code: 'ERR_NET_OFFLINE' });
    }
  }, [router]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { state, reload };
}
