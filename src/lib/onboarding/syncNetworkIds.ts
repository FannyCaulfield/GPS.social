import type { OnboardingNetworkId } from './networks';

/** Providers des jobs de sync. */
type SyncJobsProvider = 'bluesky' | 'mastodon' | 'youtube';

type LinkedAccount = { provider: string; username?: string | null; instance?: string | null };

/** Type d'une instance Fediverse enregistrée (instances.fediverse_instances), ou null si inconnue. */
export type FediverseInstanceTypeLookup = (host: string) => Promise<string | null>;

/** « https://Pixelfed.social/ » → « pixelfed.social ». null si ce n'est ni une URL ni un hôte. */
export function instanceHost(instance: string | null | undefined): string | null {
  if (!instance) return null;
  try {
    return new URL(instance.includes('://') ? instance : `https://${instance}`).host.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Le réseau à nommer sur chaque ligne de sync de la page d'import (« Import des contacts
 * Fediverse »), d'après les comptes liés — la route de statut, elle, ne connaît que le provider.
 *
 * Deux providers portent deux réseaux :
 * - `mastodon` : Mastodon, ou Fediverse (même protocole, option C du 21/09/2026). Fediverse si
 *   l'instance du compte est enregistrée dans instances.fediverse_instances avec un type autre que
 *   `mastodon` (Pixelfed, Misskey…). Un serveur Mastodon connecté par la carte Fediverse reste
 *   « Mastodon » : c'en est un.
 * - `bluesky` : Bluesky, ou Eurosky si le handle est en `.eurosky.social`. Un handle Eurosky sur
 *   un domaine personnel reste « Bluesky » : rien d'autre en base ne distingue le PDS.
 * Le réseau qui vient d'être connecté (`current`, depuis `?network=`) l'emporte toujours.
 * Une recherche d'instance en échec ne casse rien : on retombe sur « Mastodon ».
 */
export async function resolveSyncNetworkIds(
  accounts: readonly LinkedAccount[] | undefined,
  current: { id: OnboardingNetworkId; provider: string } | null,
  lookupFediverseType: FediverseInstanceTypeLookup,
): Promise<Partial<Record<SyncJobsProvider, OnboardingNetworkId>>> {
  const ids: Partial<Record<SyncJobsProvider, OnboardingNetworkId>> = {};

  const bluesky = accounts?.find((account) => account.provider === 'bluesky');
  if (bluesky) ids.bluesky = bluesky.username?.toLowerCase().endsWith('.eurosky.social') ? 'eurosky' : 'bluesky';

  const mastodon = accounts?.find((account) => account.provider === 'mastodon');
  if (mastodon) {
    const host = instanceHost(mastodon.instance);
    let type: string | null = null;
    if (host) {
      try {
        type = await lookupFediverseType(host);
      } catch {
        type = null;
      }
    }
    ids.mastodon = type && type !== 'mastodon' ? 'fediverse' : 'mastodon';
  }

  if (accounts?.some((account) => account.provider === 'youtube')) ids.youtube = 'youtube';

  if (current && (current.provider === 'bluesky' || current.provider === 'mastodon' || current.provider === 'youtube')) {
    ids[current.provider] = current.id;
  }
  return ids;
}
