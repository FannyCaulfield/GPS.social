import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks';
import type { OnboardingResultSource } from '@/lib/types/onboarding';

/**
 * Overlay d'arrivée sur /app depuis l'onboarding (PositionLoadingOverlay) — règles, sans React.
 * Un seul écran, deux temps (décidé le 22/09) :
 * 1. `calculating` — « Calcul de votre position en cours… » (1:5500 / 1:10188). Au moins MIN_MS,
 *    pour qu'on ait le temps de le lire ; puis on passe à la suite quand la carte est prête ET que
 *    la route Résultat a répondu (ou échoué). Au plus MAX_MS : on passe à la suite quoi qu'il arrive
 *    (`timedOut`, warning en log).
 * 2. `found` — barre pleine, étapes cochées, et la sheet « Parfait ! nous avons localisé votre
 *    position » (1:7618) monte sous la scène. Reste jusqu'au clic sur « Découvrir ma position ».
 */
export const POSITION_OVERLAY_MIN_MS = 5_000;
export const POSITION_OVERLAY_MAX_MS = 15_000;

export type PositionOverlayStep = 'calculating' | 'found';

export function positionOverlayStep({
  mapReady,
  resultsSettled,
  elapsedMs,
}: {
  mapReady: boolean;
  /** GET /api/onboarding/results a répondu, en succès ou en erreur. */
  resultsSettled: boolean;
  elapsedMs: number;
}): { step: PositionOverlayStep; timedOut: boolean } {
  if (elapsedMs >= POSITION_OVERLAY_MIN_MS && mapReady && resultsSettled) return { step: 'found', timedOut: false };
  if (elapsedMs >= POSITION_OVERLAY_MAX_MS) return { step: 'found', timedOut: true };
  return { step: 'calculating', timedOut: false };
}

export type ChecklistState = 'pending' | 'active' | 'done';

/** Part de la durée minimale après laquelle « Analyse des communautés » cède la place à « Cartographie ». */
const ANALYSIS_SHARE = 0.6;

/**
 * Avancement affiché, au temps : barre à 95 % au bout de MIN_MS, 100 % et tout coché seulement
 * quand le calcul est fini (`done`, étape `found`). Les deux étapes de la maquette se suivent :
 * l'analyse, puis la cartographie. Rien ne recule.
 */
export function calculatingProgress(
  elapsedMs: number,
  done = false,
): {
  percent: number;
  analysing: ChecklistState;
  mapping: ChecklistState;
} {
  if (done) return { percent: 100, analysing: 'done', mapping: 'done' };
  const share = Math.min(1, Math.max(0, elapsedMs / POSITION_OVERLAY_MIN_MS));
  const analysisDone = share >= ANALYSIS_SHARE;
  return {
    percent: Math.round(share * 95),
    analysing: analysisDone ? 'done' : 'active',
    mapping: analysisDone ? 'active' : 'pending',
  };
}

/**
 * « Connexions trouvées : N » = somme des `matched` de
 * GET /api/onboarding/results, toutes sources (une source en échec compte 0). null tant que la route
 * n'a pas répondu, ou en erreur : la ligne est alors masquée.
 */
export function totalMatched(sources: readonly Pick<OnboardingResultSource, 'matched'>[] | null): number | null {
  if (!sources) return null;
  return sources.reduce((sum, source) => sum + Math.max(0, source.matched || 0), 0);
}

/**
 * « Vous avez N relations directes » = somme des `contacts` (abonnés + abonnements dédoublonnés) de
 * GET /api/onboarding/results — et non des `matched` : ceux-là sont les contacts retrouvés sur un
 * autre réseau, déjà dits par « Connexions trouvées ». null si la route n'a pas répondu ou a échoué.
 */
export function totalContacts(sources: readonly Pick<OnboardingResultSource, 'contacts'>[] | null): number | null {
  if (!sources) return null;
  return sources.reduce((sum, source) => sum + Math.max(0, source.contacts || 0), 0);
}

type LinkedAccount = { provider: string; username?: string | null };

/**
 * Badges autour de l'avatar : un par réseau lié dans la session, dans l'ordre de networks.ts.
 * Bluesky ou Eurosky d'après le handle (`.eurosky.social`, même règle que resolveSyncNetworkIds) ;
 * un compte `mastodon` reste « Mastodon » (distinguer le Fediverse demanderait une lecture en base,
 * pas justifiée pour un badge).
 */
export function linkedBadgeNetworks(accounts: readonly LinkedAccount[] | null | undefined): OnboardingNetworkId[] {
  const ids = new Set<OnboardingNetworkId>();
  for (const account of accounts ?? []) {
    switch (account.provider) {
      case 'bluesky':
        ids.add(account.username?.toLowerCase().endsWith('.eurosky.social') ? 'eurosky' : 'bluesky');
        break;
      case 'mastodon':
      case 'twitter':
      case 'youtube':
      case 'linkedin':
        ids.add(account.provider);
        break;
    }
  }
  return ONBOARDING_NETWORKS.map((network) => network.id).filter((id) => ids.has(id));
}
