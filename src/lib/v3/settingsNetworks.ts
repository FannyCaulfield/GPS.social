import { ONBOARDING_NETWORKS, type OnboardingNetworkId, type OnboardingProvider } from '@/lib/onboarding/networks';
import { instanceHost } from '@/lib/onboarding/syncNetworkIds';

/**
 * Lignes « Mes réseaux » des Réglages v3 (Figma 36:8558 / 36:11754).
 *
 * - Ordre de la maquette : X, Bluesky, Mastodon, LinkedIn, YouTube — Eurosky après Bluesky,
 *   Fediverse après Mastodon (même provider). Instagram, dessiné, n'existe pas dans networks.ts :
 *   pas de ligne.
 * - Un compte lié s'affiche sous SON réseau (décidé le 22/09) : un handle `.eurosky.social` →
 *   Eurosky, une instance Fediverse (Pixelfed, Misskey…) → Fediverse (resolveSyncNetworkIds).
 * - Un seul compte par provider (Bluesky / Eurosky, Mastodon / Fediverse) : quand l'un est lié,
 *   l'autre ligne n'est pas rendue — elle n'aurait aucune action possible.
 */
export const SETTINGS_NETWORK_ORDER: readonly OnboardingNetworkId[] = [
  'twitter',
  'bluesky',
  'eurosky',
  'mastodon',
  'fediverse',
  'linkedin',
  'youtube',
];

const PROVIDER_OF: Record<OnboardingNetworkId, OnboardingProvider> = {
  twitter: 'twitter',
  bluesky: 'bluesky',
  eurosky: 'bluesky',
  mastodon: 'mastodon',
  fediverse: 'mastodon',
  linkedin: 'linkedin',
  youtube: 'youtube',
};

export type SettingsNetworkRow = {
  id: OnboardingNetworkId;
  /** Provider à délier (POST /api/auth/unlink). */
  provider: 'twitter' | 'bluesky' | 'mastodon' | 'linkedin' | 'youtube';
  linked: boolean;
};

/**
 * @param linkedIds réseau de chaque compte lié, déjà résolu (Eurosky / Fediverse compris).
 */
export function settingsNetworkRows(linkedIds: readonly OnboardingNetworkId[]): SettingsNetworkRow[] {
  const linked = new Set(linkedIds);
  const linkedProviders = new Set(linkedIds.map((id) => PROVIDER_OF[id]));
  return SETTINGS_NETWORK_ORDER.flatMap((id): SettingsNetworkRow[] => {
    const provider = PROVIDER_OF[id] as SettingsNetworkRow['provider'];
    if (linked.has(id)) return [{ id, provider, linked: true }];
    if (linkedProviders.has(provider)) return [];
    return [{ id, provider, linked: false }];
  });
}

/**
 * Le compte lié, tel qu'on l'affiche sous le nom du réseau (décidé le 22/09 : le ✕ seul ne disait
 * pas QUEL compte était connecté). `@pseudo` pour X et Bluesky / Eurosky, `@pseudo@instance` pour
 * Mastodon / Fediverse, le nom tel quel pour YouTube et LinkedIn. null si la session n'a pas de nom.
 */
export function accountHandle(account: { provider: string; username?: string | null; instance?: string | null }): string | null {
  const username = account.username?.trim().replace(/^@/, '');
  if (!username) return null;
  switch (account.provider) {
    case 'twitter':
    case 'bluesky':
      return `@${username}`;
    case 'mastodon': {
      const host = instanceHost(account.instance);
      return host && !username.includes('@') ? `@${username}@${host}` : `@${username}`;
    }
    default:
      return username;
  }
}

/**
 * « + Connecter » d'un réseau sans saisie (X, LinkedIn, YouTube) : directement chez le fournisseur,
 * sans passer par le choix du réseau (05/11). Bluesky, Eurosky, Mastodon, Fediverse demandent
 * un identifiant ou une instance : le choix du réseau et sa sheet, comme avant.
 */
export function settingsConnectsDirectly(id: OnboardingNetworkId): boolean {
  return ONBOARDING_NETWORKS.some((network) => network.id === id && network.flow === 'direct')
}
