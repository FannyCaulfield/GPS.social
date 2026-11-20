import { ONBOARDING_NETWORKS } from '@/lib/onboarding/networks';
import type { OnboardingResultProvider, OnboardingResultSource } from '@/lib/types/onboarding';

/**
 * Ce que dit une ligne de l'écran Résultat (SourceResultRow), d'après une source de
 * GET /api/onboarding/results :
 * - `failed`  : le dernier job a échoué ou demande une reconnexion — ligne d'erreur ;
 * - `empty`   : réussi, mais aucun contact — « aucun contact trouvé sur {réseau} » ;
 * - `hidden`  : des contacts, mais 0 % à l'arrondi (aucun déjà là, ou 1 sur 1 000) — pas de
 *   ligne (décidé le 22/09) ;
 * - `matched` : le pourcentage en grand.
 */
export type SourceResultKind = 'failed' | 'empty' | 'hidden' | 'matched';

export function sourceResultKind(source: Pick<OnboardingResultSource, 'status' | 'contacts' | 'matched'>): SourceResultKind {
  if (source.status === 'failed' || source.status === 'needs_reauth') return 'failed';
  if (!(source.contacts > 0)) return 'empty';
  return sourceResultPercent(source.matched, source.contacts) > 0 ? 'matched' : 'hidden';
}

/**
 * round(matched / contacts × 100), borné à 0–100. Jamais NaN : 0 sans contact. Un matched
 * supérieur aux contacts (ne doit pas arriver) plafonne à 100.
 */
export function sourceResultPercent(matched: number, contacts: number): number {
  if (!Number.isFinite(matched) || !Number.isFinite(contacts) || contacts <= 0 || matched <= 0) return 0;
  return Math.round((Math.min(matched, contacts) / contacts) * 100);
}

const NETWORK_ORDER: readonly string[] = ONBOARDING_NETWORKS.map((network) => network.id);

/** Rang d'une source dans l'ordre de networks.ts (l'ordre de l'écran 2). Inconnue : en dernier. */
function rank(provider: OnboardingResultProvider): number {
  const index = NETWORK_ORDER.indexOf(provider);
  return index === -1 ? NETWORK_ORDER.length : index;
}

/** Les sources dans l'ordre de networks.ts — tri stable, la réponse n'est pas modifiée. */
export function orderSources<T extends Pick<OnboardingResultSource, 'provider'>>(sources: readonly T[]): T[] {
  return [...sources].sort((a, b) => rank(a.provider) - rank(b.provider));
}

/**
 * Écran « Reconnexion automatique ? » : combien de contacts de l'archive X ont été retrouvés sur
 * Bluesky ou Mastodon (`matched` de la source `twitter`, si elle a réussi). La reconnexion
 * automatique va de X vers Bluesky / Mastodon et de là seulement (décidé le 22/09) : les autres
 * sources ne comptent pas — la question n'est pas tranchée pour elles. 0 : rien à proposer.
 */
export function xArchiveReconnectCount(sources: readonly Pick<OnboardingResultSource, 'provider' | 'status' | 'matched'>[]): number {
  const x = sources.find((source) => source.provider === 'twitter');
  if (!x || (x.status !== 'success' && x.status !== 'partial')) return 0;
  return Number.isFinite(x.matched) && x.matched > 0 ? x.matched : 0;
}
