import type { StaticImageData } from 'next/image';
// Importées et non désignées par URL : voir la note sur les logos dans BottomCard.
import blueskyIcon from '@/../public/v3/networks/bluesky.svg';
import euroskyIcon from '@/../public/v3/networks/eurosky.svg';
import fediverseIcon from '@/../public/v3/networks/fediverse.svg';
import mastodonIcon from '@/../public/v3/networks/mastodon.svg';
import twitterIcon from '@/../public/v3/networks/twitter.svg';
import youtubeIcon from '@/../public/v3/networks/youtube.svg';

/**
 * Réseaux proposés par l'écran 2 de l'onboarding v3 (choix du réseau). SEULE source de la liste :
 * l'écran ne nomme aucun réseau dans son JSX, il parcourt ce tableau. L'ordre du tableau est
 * l'ordre d'affichage — ici celui de la maquette (Figma kJkLML7HU3it5iJ2aT2yQP, 1:3866 / 1:10100).
 *
 * - `provider` : le fournisseur d'identité, tel qu'il figure dans `session.user.social_accounts`.
 *   « Déjà lié » se calcule sur lui et non sur `id` : Bluesky et Eurosky partagent `bluesky`, un
 *   compte lié grise donc les deux cartes.
 * - `flow` : ce que fait le clic. `instance` / `handle` ouvrent le BottomCard de la plateforme
 *   (saisie d'une instance ou d'un identifiant) ; `direct` part tout de suite (`startConnection`).
 * - `outcome` : ce que la connexion rapporte — `sync` (réseau récupéré par l'API) ou `archive`
 *   (l'utilisateur devra importer une archive).
 * - `enabled: false` : la carte n'est pas rendue du tout.
 * - `linkOnly: true` : le réseau s'ajoute à un compte existant, il ne sert ni à s'inscrire ni à se
 *   connecter (YouTube, LinkedIn — décidé le 21/09/2026). La carte n'est rendue que session ouverte ;
 *   src/app/auth.config.ts refuse de toute façon la connexion sans session.
 */

export type NetworkIcon =
  /** Export Figma, aux dimensions de sa boîte dans la maquette. */
  | { kind: 'image'; src: StaticImageData; width: number; height: number }
  /** LinkedIn : la maquette compose le logo en texte, pas en image (comme la tuile de BottomCard). */
  | { kind: 'text'; text: string; width: number };

type NetworkBase = {
  provider: 'mastodon' | 'fediverse' | 'bluesky' | 'youtube' | 'twitter' | 'linkedin';
  /** Clé du libellé, relative au namespace `networkSelect`. */
  labelKey: `networks.${string}`;
  icon: NetworkIcon;
  outcome: 'sync' | 'archive';
  enabled: boolean;
  linkOnly?: boolean;
};

export type OnboardingNetwork = NetworkBase &
  (
    | { id: 'mastodon' | 'fediverse'; flow: 'instance' }
    | { id: 'bluesky' | 'eurosky'; flow: 'handle' }
    | { id: 'youtube' | 'twitter' | 'linkedin'; flow: 'direct' }
  );

export type OnboardingNetworkId = OnboardingNetwork['id'];
export type OnboardingProvider = OnboardingNetwork['provider'];

export const ONBOARDING_NETWORKS: readonly OnboardingNetwork[] = [
  {
    id: 'mastodon',
    provider: 'mastodon',
    labelKey: 'networks.mastodon',
    icon: { kind: 'image', src: mastodonIcon, width: 48.54, height: 54 },
    flow: 'instance',
    outcome: 'sync',
    enabled: true,
  },
  {
    id: 'bluesky',
    provider: 'bluesky',
    labelKey: 'networks.bluesky',
    icon: { kind: 'image', src: blueskyIcon, width: 62, height: 54 },
    flow: 'handle',
    outcome: 'sync',
    enabled: true,
  },
  {
    id: 'eurosky',
    provider: 'bluesky',
    labelKey: 'networks.eurosky',
    icon: { kind: 'image', src: euroskyIcon, width: 51, height: 54 },
    flow: 'handle',
    outcome: 'sync',
    enabled: true,
  },
  {
    id: 'fediverse',
    // Même protocole que Mastodon (API compatible) : le callback Fediverse enregistre le compte en
    // `mastodon` (social_accounts et accounts) et le worker le synchronise comme tel. Décidé le
    // 21/09/2026 (option C) : un seul compte de la famille Mastodon par personne — comme Bluesky et
    // Eurosky, un compte lié grise les deux cartes. Un compte Mastodon ET un compte Fediverse
    // demanderaient un vrai provider `fediverse` : worker (sync d'un compte précis) + migration
    // (CHECK de jobs.network_sync_jobs, index unique).
    provider: 'mastodon',
    labelKey: 'networks.fediverse',
    icon: { kind: 'image', src: fediverseIcon, width: 54, height: 54 },
    flow: 'instance',
    outcome: 'sync',
    enabled: true,
  },
  {
    id: 'linkedin',
    provider: 'linkedin',
    labelKey: 'networks.linkedin',
    icon: { kind: 'text', text: 'in', width: 55 },
    flow: 'direct',
    outcome: 'archive',
    enabled: true,
    linkOnly: true,
  },
  {
    id: 'youtube',
    provider: 'youtube',
    labelKey: 'networks.youtube',
    icon: { kind: 'image', src: youtubeIcon, width: 57, height: 41 },
    flow: 'direct',
    outcome: 'sync',
    enabled: true,
    linkOnly: true,
  },
  {
    id: 'twitter',
    provider: 'twitter',
    labelKey: 'networks.twitter',
    icon: { kind: 'image', src: twitterIcon, width: 49, height: 54 },
    flow: 'direct',
    outcome: 'archive',
    enabled: true,
  },
];

/** Cartes à rendre : actives, et les réseaux en liaison seule uniquement session ouverte. */
export function getVisibleNetworks(signedIn: boolean): readonly OnboardingNetwork[] {
  return ONBOARDING_NETWORKS.filter((network) => network.enabled && (signedIn || !network.linkOnly));
}

/** Fournisseurs déjà liés, lus dans la session — aucun appel serveur. */
export function getLinkedProviders(
  user: { social_accounts?: ReadonlyArray<{ provider: string }> } | null | undefined,
): ReadonlySet<string> {
  return new Set(user?.social_accounts?.map((account) => account.provider) ?? []);
}

/**
 * Réseaux qu'on peut encore lier, session ouverte : les cartes visibles dont le provider n'est pas
 * déjà lié. Bluesky et Eurosky partagent `bluesky` : l'un lié, les deux sortent. Sert à la
 * description de « Ajouter un autre réseau » (« Connectez LinkedIn, YouTube ou X »).
 */
export function getUnlinkedNetworks(
  user: { social_accounts?: ReadonlyArray<{ provider: string }> } | null | undefined,
): readonly OnboardingNetwork[] {
  const linked = getLinkedProviders(user);
  return getVisibleNetworks(true).filter((network) => !linked.has(network.provider));
}
