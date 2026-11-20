import type { ApiErrorCode } from '@/lib/api-errors'
import { isApiErrorCode } from '@/lib/client-errors'
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks'
import { APP_RETURN_TARGETS, type AppReturnTarget } from '@/lib/v3/appReturn'
import { V3_APP_ERROR_PATH } from '@/lib/v3/routes'

/**
 * L'échec d'une connexion partie de l'app (05/11) : `/app/error`, dans le shell de l'app,
 * au lieu de l'écran d'erreur de l'onboarding (`/onboarding/upload?…&error=`). Tous les échecs —
 * pages /auth/error et /auth/signin, routes Bluesky et Fediverse — arrivent sur l'écran de
 * l'onboarding ; il renvoie ici quand le marqueur de retour (appReturn) dit que la connexion est
 * partie de l'app. Un échec revenu sans marqueur de `pendingConnection` y arrive aussi, directement,
 * quand la session est celle d'un membre (src/lib/onboarding/authReturn.ts : réseau inconnu, retour
 * aux Réglages). `from` voyage dans l'adresse : « Retour aux réglages » marche même si le marqueur
 * a expiré ou a été effacé.
 */
export type AppConnectionError = {
  code: ApiErrorCode
  network: OnboardingNetworkId | null
  from: AppReturnTarget
}

export function appConnectionErrorPath({ code, network, from }: AppConnectionError): string {
  const query = new URLSearchParams({ from, error: code })
  if (network) query.set('network', network)
  return `${V3_APP_ERROR_PATH}?${query.toString()}`
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/** Les paramètres de `/app/error`, validés : code inconnu → ERR_SRV_INTERNAL, écran inconnu → les Réglages. */
export function parseAppConnectionError(params: Record<string, string | string[] | undefined>): AppConnectionError {
  const code = first(params.error)
  const network = ONBOARDING_NETWORKS.find((candidate) => candidate.id === first(params.network))
  const from = APP_RETURN_TARGETS.find((target) => target === first(params.from))
  return {
    code: isApiErrorCode(code) ? code : 'ERR_SRV_INTERNAL',
    network: network?.id ?? null,
    from: from ?? 'settings',
  }
}
